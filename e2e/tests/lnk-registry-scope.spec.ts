import { expect, test } from '@playwright/test'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import type { DocumentHistoryGridRequest } from '../../src/lib/document-history-grid'
import { buildWeldColumnValueFilter as choices } from '../../src/lib/weld-column-choice-filter'
import { buildIndexedSystemDocumentFilterOptionsSql, buildIndexedSystemDocumentHistoryGridSql } from '../../src/server/system-document-index'
import { E2E_DATABASE_NAME, withE2eDatabase } from '../database'

test('LNK tab matches historical method codes, stage precedence, pages, badges and output', async () => {
  await withE2eDatabase(async db => {
    expect((await db.query('select current_database() as name')).rows[0].name).toBe(E2E_DATABASE_NAME)
    // Session-local relations also let old and current queries read the same
    // xmin versions. Closing this connection drops the isolated fixtures.
    await db.query('create temporary table generated_documents (like public.generated_documents including defaults)')
    await db.query('create temporary table generated_document_weld_joints (like public.generated_document_weld_joints)')
    const metadata = [
      { methodCodes: ['ВИК'] },
      { methodCodes: [' рК ', 'ВИК', 'ВИК'], sourceKind: 'beforeHeatTreatment' },
      { methodCodes: ['ТВМТ'] },
      { methodCodes: ['УЗК', 'ТВМТ'] },
      { methodCodes: ['РК'], sourceKind: 'pstoRepeat', sourcePositions: [{ sequence: 2 }] },
      { methodCodes: ['пвк'], sourceKind: 'beforeHeatTreatment' },
      { methodCodes: ['ВИК'], sourceKind: 'pstoCycle', cycleSequences: [1, 2] },
      { methodCodes: [], methodCode: 'ВИК' },
      { methodCodes: ['ТВМТ'], sourceKind: 'beforeHeatTreatment' },
      { methodCodes: [' ВИК ', 'вик', null] },
      { methodCodes: ['РК'], sourceKind: 'legacy' },
      {},
    ]
    for (const [index, source] of metadata.entries()) {
      // A historically inconsistent storage type must not decide its method.
      await db.query(`insert into generated_documents (id,type,title,file_name,mime_type,period_from,row_count,source_metadata)
        values ($1,$2,$3,'LNK.xlsx','xlsx',$4,$5,$6)`, [index + 1, index % 2 ? 'system:tvmtConclusion' : 'system:lnkConclusionVik',
        'ЛНК-' + index, index % 3 ? '2026-10-09' : null, 2, JSON.stringify(source)])
    }
    async function execute(query: SQL) {
      const compiled = new PgDialect().sqlToQuery(query)
      return (await db.query(compiled.sql, compiled.params)).rows
    }
    const methods = ['ВИК', 'РК', 'УЗК', 'ПВК']
    const filters = (stages: string[], values = methods) => ({ stage: choices(stages), method: choices(values) })
    const read = (columnFilters: Record<string, string>, changes: Partial<DocumentHistoryGridRequest> & { workflowArea?: 'lnk' | 'psto' } = {}, output = false) => execute(
      buildIndexedSystemDocumentHistoryGridSql({ type: 'lnkConclusion', columnFilters, startRow: 0, endRow: 100,
        rowGroupCols: [], groupKeys: [], sortModel: [], ...changes }, output))
    const stages = ['До ТО', 'Основной']
    const ordinary = filters(stages)
    // Lowercase stage choices use the original general metadata predicate and
    // compare equal under its established case-insensitive matching rule.
    const generic = filters(stages.map(stage => stage.toLowerCase()))
    const [first] = await read(ordinary)
    expect(first.rows.map((row: { documentId: number }) => row.documentId).sort((a: number, b: number) => a - b)).toEqual([1, 2, 4, 6, 10, 11])
    for (const changes of [
      {}, { startRow: 2, endRow: 5 }, { endRow: 1, idsOnly: true },
      { rowGroupCols: ['stage'] }, { rowGroupCols: ['stage'], groupKeys: [JSON.stringify(['value', 'Основной'])] },
      { sortModel: [{ colId: 'title', sort: 'asc' as const }], selectedIds: ['system-document:11', 'system-document:7'] },
      { cells: { columns: ['method', 'stage', 'rowCount'], summary: true } },
    ]) expect(await read(ordinary, changes)).toEqual(await read(generic, changes))
    for (const [workflowArea, ids] of [['lnk', [1, 11]], ['psto', [2, 4, 6, 10]]] as const) {
      const [scoped] = await read(ordinary, { workflowArea })
      expect(scoped).toEqual((await read(generic, { workflowArea }))[0])
      expect(scoped.rows.map((row: { documentId: number }) => row.documentId).sort((a: number, b: number) => a - b)).toEqual(ids)
    }
    expect(await read(ordinary, { endRow: 1 }, true)).toEqual(await read(generic, { endRow: 1 }, true))
    expect(await read(ordinary, { endRow: 1 }, true)).toHaveLength(6)
    for (const stage of stages) for (const method of methods) {
      expect(await read(filters([stage], [method]))).toEqual(await read(filters([stage.toLowerCase()], [method])))
    }
    const badges = (columnFilters: Record<string, string>, search = '') => execute(buildIndexedSystemDocumentFilterOptionsSql(
      { type: 'lnkConclusion', fieldKey: 'method', search, columnFilters }))
    for (const search of ['', 'вик', 'рк']) expect(await badges(ordinary, search)).toEqual(await badges(generic, search))
    expect((await badges(ordinary)).find(option => option.value === 'ВИК')?.count).toBe(3)
    await db.query("update generated_documents set specialists_revision=specialists_revision+1 where id=1")
    const [updated] = await read(ordinary)
    expect(updated.revision).not.toBe(first.revision)
    expect(updated).toEqual((await read(generic))[0])
  })
})
