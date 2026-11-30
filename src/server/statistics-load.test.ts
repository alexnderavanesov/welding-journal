import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { WeldRow } from '@/lib/dispatcher-types'
import { appSettings, duplicateControls, linePrograms, preHeatTreatmentControls, pstoRepeatCycles, welderStamps, weldJoints, weldJointProgramStates } from '@/db/schema'
import { computeStatisticsServerResult } from './statistics'
import { PROJECT_SETTING_KEYS } from '@/lib/project-settings-remote'

const state = vi.hoisted(() => ({ rows: [] as WeldRow[], tables: [] as unknown[],
  predicates: [] as { table: unknown; text: string; params: unknown[] }[],
  select: vi.fn(), selectDistinct: vi.fn(), transaction: vi.fn() }))
vi.mock('@/db', () => ({ requireDb: () => ({ transaction: state.transaction }) }))

function from(table: unknown, distinct = false) {
  state.tables.push(table)
  const rows = distinct ? [] : table === weldJoints ? state.rows : table === weldJointProgramStates
    ? state.rows.map(row => ({ weldJointId: row.id, kind: 'primary', physicalRootId: row.id,
      sourceRowId: null, coilParentId: null, coilSide: null, replacedByCoil: row.id === 1 }))
    : table === appSettings ? [{ key: PROJECT_SETTING_KEYS.other, value: JSON.stringify({ wdiCalculationMode: 'formula' }) }] : []
  let selected = rows
  const query = {
    where: (clause?: SQL) => {
      if (clause) {
        const { sql, params } = new PgDialect().sqlToQuery(clause)
        state.predicates.push({ table, text: sql, params })
        if (table === weldJoints && sql.includes('::integer[]')) {
          const ids = new Set(params.find(Array.isArray))
          selected = state.rows.filter(row => ids.has(row.id))
        }
      }
      return query
    },
    orderBy: () => query, innerJoin: () => query, leftJoin: () => query,
    limit: (count: number) => Promise.resolve(selected.slice(0, count)),
    then: (resolve: (rows: typeof selected) => unknown) => Promise.resolve(selected).then(resolve),
  }
  return query
}

beforeEach(() => {
  vi.clearAllMocks(); state.tables = []; state.predicates = []
  state.select.mockImplementation(() => ({ from: (table: unknown) => from(table) }))
  state.selectDistinct.mockImplementation(() => ({ from: (table: unknown) => from(table, true) }))
  state.transaction.mockImplementation(callback => callback({ select: state.select, selectDistinct: state.selectDistinct }))
})

describe('physical statistics bounded loading', () => {
  it('computes current WDI for welding dynamics when general statistics show joint counts', async () => {
    state.rows = [{ id: 2, joint: 'S2', line: 'L', weldDate: '2026-09-01', connectionType: 'С17', d1: '50.8', wdi: '999' }]
    const result = await computeStatisticsServerResult({ tab: 'general', unit: 'joints' })
    expect(result.summary.welded).toBe(1)
    expect(result.weldingDynamics.buckets.reduce((total, bucket) => total + bucket.wdi, 0)).toBe(2)
  })

  it.each([1, 1000, 200000])('loads %i rows and saved cut facts without reading unused subtitle choices', async count => {
    state.rows = Array.from({ length: count }, (_, index) => ({ id: index + 1, joint: `S${index + 1}`, line: 'L',
      weldDate: '2026-09-01', connectionType: 'С17', d1: '50.8', wdi: '999', weldControlPercent: '10' })) as WeldRow[]
    const result = await computeStatisticsServerResult({ tab: 'lineSummary', unit: 'wdi' })
    expect(result.lineSummary.total).toBe((count - 1) * 2)
    expect(result.lineSummary.completed).toBe((count - 1) * 2)
    expect(state.selectDistinct).toHaveBeenCalledExactlyOnceWith({ value: weldJoints.projectTitle })
    expect(state.tables).toHaveLength(5)
    expect(state.transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
      isolationLevel: 'repeatable read', accessMode: 'read only',
    })
    expect(state.tables.filter(table => table === weldJointProgramStates)).toHaveLength(1)
    expect(state.tables.every(table => [weldJoints, appSettings, weldJointProgramStates, linePrograms].includes(table as never))).toBe(true)
  })
  it.each(['general', 'lnk', 'psto', 'welders'] as const)('preserves control-history loading for %s, attaching topology only when used', async tab => {
    state.rows = [{ id: 1, joint: 'S1', line: 'L', weldDate: '2026-09-01' } as WeldRow]
    await computeStatisticsServerResult({ tab, unit: 'joints' })
    expect(state.select.mock.calls.some(([fields]) => fields?.revisionActuality === weldJoints.revisionActuality)).toBe(true)
    expect(state.tables).toHaveLength(tab === 'general' || tab === 'welders' ? 8 : 7)
    expect(state.tables.filter(table => table === weldJointProgramStates)).toHaveLength(tab === 'general' ? 1 : 0)
  })
  it.each(['welders', 'supports'] as const)('reads only identity fields from the stamp registry for %s', async tab => {
    state.rows = []
    state.select.mockImplementation(fields => ({ from: (table: unknown) => {
      if (table === welderStamps) expect(Object.keys(fields).sort()).toEqual(['internalStamp', 'naksStamp', 'welderName'])
      return from(table)
    } }))
    await computeStatisticsServerResult({ tab })
    expect(state.tables.filter(table => table === welderStamps)).toHaveLength(1)
  })
  it.each([1, 1000, 200000])('loads support welder totals for %i operations in nine fixed reads', async count => {
    state.rows = Array.from({ length: count }, (_, i) => ({ id: i + 1, joint: `ОП${i + 1}`, line: 'L',
      connectionType: 'Т1', weldDate: '2026-10-01', weldLength: '100.123456789', stamp1KFact: `T${i % 1000}` })) as WeldRow[]
    const result = await computeStatisticsServerResult({ tab: 'supports' })
    expect(state.tables).toHaveLength(9)
    expect(result.supportSummary?.welders).toHaveLength(Math.min(count, 1000))
    expect(result.supportSummary?.welders?.reduce((total, row) => total + row.total, 0)).toBe(count)
  }, 20_000)
  it('restricts welder history reads by weld date and leaves the project and subtitle choices available', async () => {
    const from = '2026-09-01', to = '2026-09-30'
    state.rows = []
    await computeStatisticsServerResult({ tab: 'welders', from, to })
    const datedReads = state.predicates.filter(where => where.text.includes('"weld_joints"."weld_date"'))
    expect(datedReads).toHaveLength(4) // welds, duplicate controls, pre-heat controls, repeat cycles
    for (const read of datedReads) expect(read.params).toEqual(expect.arrayContaining([from, to]))
    expect(state.selectDistinct).toHaveBeenCalledTimes(2)
  })

  it('aggregates 200000 joints into 1000 welders without per-welder reads or losing their joint links', async () => {
    state.rows = Array.from({ length: 200000 }, (_, index) => ({
      id: index + 1, joint: `F${index + 1}`, line: `L${index % 1000}`, weldDate: '2026-09-01',
      stamp1KFact: `G${index % 1000}`, stamp1ZFact: `G${index % 1000}`,
    })) as WeldRow[]
    const result = await computeStatisticsServerResult({ tab: 'welders', unit: 'joints' })
    const batches = state.predicates.filter(where => where.table === weldJoints && where.text.includes('::integer[]'))
    const batchIds = batches.map(read => read.params.find(Array.isArray) as number[])
    expect(batches).toHaveLength(Math.ceil(200000 / 4096))
    expect(batchIds.flat()).toEqual(state.rows.map(row => row.id))
    expect(state.tables).toHaveLength(6 + batches.length * 4)
    for (const table of [duplicateControls, preHeatTreatmentControls, pstoRepeatCycles]) {
      const histories = state.predicates.filter(read => read.table === table)
      expect(histories).toHaveLength(batches.length)
      expect(histories.every(read => read.text.includes('"weld_joint_id" = any('))).toBe(true)
    }
    expect(result.welderSummary.rows).toHaveLength(1000)
    // Repeating the same factual participant still assigns exactly one joint.
    expect(result.welderSummary.rows.reduce((sum, row) => sum + row.total, 0)).toBeCloseTo(200000, 6)
    expect(result.welderSummary.rows.reduce((sum, row) => sum + row.rowIds.length, 0)).toBe(200000)
  }, 20_000)
})
