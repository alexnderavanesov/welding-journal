import { expect, test } from '@playwright/test'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { DocumentHistoryGridRequest } from '../../src/lib/document-history-grid'
import { buildWeldColumnValueFilter as choices } from '../../src/lib/weld-column-choice-filter'
import { buildIndexedSystemDocumentFilterOptionsSql, buildIndexedSystemDocumentHistoryGridSql } from '../../src/server/system-document-index'
import { withE2eDatabase } from '../database'

test('system registry location choices retain mixed, legacy and empty locations and the complete document', async () => {
  await withE2eDatabase(async db => {
    await db.query('create temporary table generated_documents (like public.generated_documents including defaults)')
    await db.query('create temporary table generated_document_weld_joints (like public.generated_document_weld_joints)')
    const records = [
      { projects: [' A '], subtitleCodes: ['С1'], lines: [' ЛН-1 '] },
      { projects: ['B', 'a'], subtitleCodes: ['С1', 'С2'], lines: ['ЛН-2', 'лН-1', 'ЛН-2'] },
      { projects: ['B'], subtitleCodes: ['С2'], lines: [] },
      { projects: ['A'], subtitleCodes: ['С2'] },
      { projects: [], subtitleCodes: ['С2'], lines: [null] },
      { projects: ['C'], subtitleCodes: ['С3'], lines: ['   ', 'ЛН-3'] },
      { projects: ['C'], lines: 'legacy scalar' },
    ]
    for (const [index, locations] of records.entries()) {
      await db.query(`insert into generated_documents (id,type,title,file_name,mime_type,row_count,source_metadata)
        values ($1, 'system:lnkConclusionVik', $2, 'fixture.xlsx', 'xlsx', 1, $3)`,
      [index + 1, 'location-fixture-' + index, JSON.stringify({ ...locations, methodCodes: ['ВИК'] })])
    }
    const dialect = new PgDialect()
    async function execute(query: SQL) {
      const { sql, params } = dialect.sqlToQuery(query)
      return (await db.query(sql, params)).rows
    }
    const common = { type: 'lnkConclusion' as const, startRow: 0, endRow: 10, rowGroupCols: [], groupKeys: [], sortModel: [] }
    const ordinary = { method: choices(['ВИК']), stage: choices(['Основной']) }
    const read = (locations: Record<string, string>, changes: Partial<DocumentHistoryGridRequest> & { workflowArea?: 'lnk' | 'psto' } = {}, output = false) =>
      execute(buildIndexedSystemDocumentHistoryGridSql({ ...common, columnFilters: { ...ordinary, ...locations }, ...changes }, output))
    const cases: Array<[Record<string, string>, number[]]> = [
      [{ line: choices(['ЛН-1']) }, [1, 2]],
      [{ line: choices(['лн-1', 'лн-2']) }, [1, 2]],
      [{ line: choices(['']) }, [3, 4, 6, 7]],
      [{ line: choices(['']), project: choices(['A']) }, [4]],
      [{ line: choices(['ЛН-2']), project: choices(['А']) }, []],
      [{ project: choices(['A']), subtitle: choices(['с2']), line: choices(['ЛН-1']) }, [2]],
    ]
    for (const [filters, ids] of cases) {
      const [result] = await read(filters, { idsOnly: true })
      expect(result.ids).toEqual(ids)
      expect(result.total).toBe(ids.length)
    }
    const line = { line: choices(['ЛН-1']) }
    const reference = { search: 'location-fixture' }
    for (const changes of [
      {}, { startRow: 1, endRow: 2 }, { rowGroupCols: ['project'] },
      { rowGroupCols: ['line'], groupKeys: [JSON.stringify(['multiple'])] },
      { sortModel: [{ colId: 'line', sort: 'asc' as const }], selectedIds: ['system-document:2', 'system-document:4'] },
      { cells: { columns: ['project', 'line', 'rowCount'], summary: true } },
    ]) expect(await read(line, changes)).toEqual(await read(line, { ...changes, ...reference }))
    const output = await read(line, { endRow: 1 }, true)
    expect(output).toEqual(await read(line, { ...reference, endRow: 1 }, true))
    expect(output).toHaveLength(2)
    expect(output.find(row => row.documentId === 2)?.filter_line).toEqual(records[1].lines)
    for (const fieldKey of ['line', 'subtitle', 'project', 'method', 'stage'] as const) {
      const options = { type: common.type, fieldKey, search: '', columnFilters: { ...ordinary, ...line, project: choices(['a']) } }
      expect(await execute(buildIndexedSystemDocumentFilterOptionsSql(options)))
        .toEqual(await execute(buildIndexedSystemDocumentFilterOptionsSql({ ...options, gridSearch: reference.search })))
    }
    const [before] = await read(line, { endRow: 1 })
    await db.query(`update generated_documents set source_metadata=jsonb_set(source_metadata::jsonb, '{lines}', '["ЛН-4"]')::text where id=1`)
    const [after] = await read(line, { endRow: 1 })
    expect(after.total).toBe(1)
    expect(after.revision).not.toBe(before.revision)

    // Old JSON can spell digits using escapes or a number using an exponent.
    // The digits can also occur in an unrelated metadata field.
    for (const [index, source] of [
      String.raw`{"methodCodes":["ВИК"],"lines":[" Л-\u0031\u0032\u0033 "]}`,
      '{"methodCodes":["ВИК"],"lines":["Чужая"],"subtitleCodes":["К-123"]}',
      '{"methodCodes":["ВИК"],"lines":[1.23e4]}',
      '{"methodCodes":["ВИК"],"lines":["Л-123","Л-124"]}',
    ].entries()) {
      await db.query(`insert into generated_documents(id,type,title,file_name,mime_type,row_count,source_metadata)
        values ($1,'system:lnkConclusionVik',$2,'fixture.xlsx','xlsx',1,$3)`, [8 + index, 'location-fixture-extra-' + index, source])
    }
    for (const [value, ids] of [['л-123', [8, 11]], ['12300', [10]]] as const) {
      const filters = { line: choices([value]) }
      const result = await read(filters, { idsOnly: true })
      expect(result[0].ids).toEqual(ids)
      expect(result).toEqual(await read(filters, { idsOnly: true, ...reference }))
    }
    // A mixed historical record may reference the same line in a different
    // workflow's storage type. Both the ID scan and page must keep its scope.
    await db.query(`insert into generated_documents(id,type,title,file_name,mime_type,row_count,source_metadata)
      values (12,'system:tvmtConclusion','location-fixture-other','fixture.xlsx','xlsx',1,'{"methodCodes":["ВИК"],"lines":["Л-123"]}')`)
    for (const [workflowArea, ids] of [['lnk', [8, 11]], ['psto', [12]]] as const) {
      const filters = { line: choices(['л-123']) }
      const [result] = await read(filters, { workflowArea, idsOnly: true })
      expect(result.ids).toEqual(ids)
      expect(await read(filters, { workflowArea })).toEqual(await read(filters, { workflowArea, ...reference }))
    }
  })
})
