import { beforeEach, describe, expect, it, vi } from 'vitest'
import { appSettings, generatedDocuments, generatedDocumentWeldJoints, preHeatTreatmentControls, pstoRepeatCycles, weldJoints } from '@/db/schema'
import type { WeldRow } from '@/lib/dispatcher-types'
import { MANUAL_GENERATED_DOCUMENT_TYPES } from '@/lib/generated-document-types'
import { loadRemoteGeneratedDocumentRows } from './generated-documents'
import { previewDocumentGeneration } from './document-generation-selection'

const state = vi.hoisted(() => ({ rows: [] as WeldRow[], type: 'weldingJournal', cycleId: 0, tables: [] as unknown[], transaction: vi.fn() }))
// No pool-level select: a relation accidentally escaping the transaction fails.
vi.mock('./access-context', () => ({ requireIdentity: async () => ({ role: 'owner' }) }))
vi.mock('@/db', () => ({ requireDb: () => ({ transaction: state.transaction }) }))
vi.mock('@/server/security-functions', () => ({ assertSecurityScope: async () => {} }))

function select(projection?: Record<string, unknown>, distinct = false) {
  return { from(table: unknown) {
    state.tables.push(table)
    const rows = distinct || table === appSettings ? []
      : table === weldJoints ? projection?.pstoRequest ? state.rows.slice(0, 3) : state.rows
      : projection?.weldJointIds ? [{ documentId: 88, type: 'weldingJournal', title: 'JSR', weldJointIds: state.rows.map(row => row.id) }]
      : table === generatedDocumentWeldJoints && projection?.weld ? state.rows.map(weld => ({ weld, type: state.type }))
      : table === preHeatTreatmentControls ? [{ id: 1, weldJointId: state.cycleId, method: 'ВИК', result: 'годен' }]
      : table === pstoRepeatCycles ? [{ id: 2, weldJointId: state.cycleId, sequence: 2, pstoRequest: 'REPEAT' }]
      : []
    const query = Object.assign(Promise.resolve(rows), { where: () => query, orderBy: () => query,
      innerJoin: () => query, groupBy: () => query, limit: () => query })
    return query
  } }
}

beforeEach(() => {
  vi.clearAllMocks()
  state.tables = []
  state.type = 'weldingJournal'
  state.transaction.mockImplementation(callback => callback({ select, selectDistinct: (projection: Record<string, unknown>) => select(projection, true) }))
})

describe('manual document sources use one bounded database snapshot', () => {
  it.each(MANUAL_GENERATED_DOCUMENT_TYPES)('orders %s like the preview, including same-name joints', async type => {
    state.type = type
    state.rows = [
      { id: 4, weldDate: '2026-09-02', line: 'L2', joint: 'F1' },
      { id: 5, weldDate: '2026-09-01', line: 'L10', joint: 'F1' },
      { id: 3, weldDate: '2026-09-01', line: 'L2', joint: 'F10' },
      { id: 2, weldDate: '2026-09-01', line: 'L2', joint: 'F2' },
      { id: 1, weldDate: '2026-09-01', line: 'L2', joint: 'F2' },
    ]
    expect((await loadRemoteGeneratedDocumentRows(88)).map(row => row.id)).toEqual([1, 2, 3, 5, 4])
  })

  for (const entry of ['history', 'generation'] as const) it.each([1, 1000, 200000])(`${entry}: %i rows retain their cycle history and document links`, async count => {
    state.cycleId = entry === 'history' ? count : Math.min(count, 3)
    state.rows = Array.from({ length: count }, (_, index) => ({ id: index + 1, joint: `F${index + 1}`,
      line: 'L', weldDate: '2026-09-01', pstoRequest: 'PRIMARY' })) as WeldRow[]
    const generation = entry === 'generation' ? await previewDocumentGeneration({ type: 'checklist', documentLabel: 'Чек-лист' }) : null
    if (generation) expect(generation.totalRows).toBe(count)
    const rows = generation?.rows ?? await loadRemoteGeneratedDocumentRows(88)
    expect(rows).toHaveLength(generation ? Math.min(count, 3) : count)
    expect(rows.at(-1)).toMatchObject({ id: state.cycleId, pstoRequest: 'PRIMARY', jsrDocument: 'JSR',
      pstoRepeatCycles: [expect.objectContaining({ sequence: 2, pstoRequest: 'REPEAT' })] })
    expect(rows[0].jsrDocument).toBe('JSR')
    expect(state.rows.at(-1)).not.toHaveProperty('pstoRepeatCycles')
    if (entry === 'history') expect(state.tables).not.toContain(generatedDocuments)
    expect(state.tables).toHaveLength(entry === 'history' ? 5 : 7)
    expect(state.tables.filter(table => table === pstoRepeatCycles)).toHaveLength(1)
    expect(state.transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      isolationLevel: 'repeatable read', accessMode: 'read only',
    })
  })
})
