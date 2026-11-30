import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'

import { weldJoints } from '@/db/schema'
import {
  buildLnkWorkflowRequestDocumentSummary,
  buildLnkWorkflowRequestSummaryQuery,
  buildLnkWorkflowRowsWhere,
  LNK_WORKFLOW_ROW_SELECT,
} from '@/server/lnk-workflow-context'
import { normalizeLnkWorkflowRowsRequest } from '@/server/weld-contracts'

describe('LNK modal workflow queries', () => {
  it.each(['preHeatTreatmentRequestRegistry', 'preHeatTreatmentResultRegistry'] as const)(
    'bounds %s even when a client omits the limit or requests the whole database', (scope) => {
      expect(normalizeLnkWorkflowRowsRequest({ scope })).toMatchObject({ limit: 51, offset: 0 })
      expect(normalizeLnkWorkflowRowsRequest({ scope, limit: 200_000, offset: 150 })).toMatchObject({ limit: 51, offset: 150 })
      expect(normalizeLnkWorkflowRowsRequest({ scope, limit: -1, offset: -5 })).toMatchObject({ limit: 51, offset: 0 })
    },
  )

  it('searches before-TO documents rather than only the primary-stage columns', () => {
    const query = new PgDialect().sqlToQuery(buildLnkWorkflowRowsWhere({
      scope: 'preHeatTreatmentResultRegistry', search: 'Ёлка 100%', methodKeys: ['rkRequest'], resultFilter: 'ремонт',
    }))
    expect(query.sql).toContain('"pre_heat_treatment_controls"."conclusion_name"')
    expect(query.params).toContain('РК')
    expect(query.params).toContain('ремонт')
    // Literal search, not a user-provided LIKE wildcard.
    expect(query.params).toContain('%елка 100\\%%')
  })

  it('uses a compact row projection with every workflow-critical field', () => {
    const keys = Object.keys(LNK_WORKFLOW_ROW_SELECT)

    expect(keys).toEqual(expect.arrayContaining([
      'id',
      'rowVersion',
      'layeredControlAssigned',
      'projectTitle',
      'line',
      'joint',
      'd1',
      'd2',
      'vikRequest',
      'vikResult',
      'vikConclusion',
      'lnkDefectDescription',
    ]))
    expect(keys).not.toEqual(expect.arrayContaining([
      'materialFullName1',
      'materialCertificateNumber1',
      'weldingElectrodes',
      'weldingElectrodesCertificateNumber',
      'lnkNote',
      'createdAt',
    ]))
    // The journal retired its financial columns. The workflow still reads the same 62 fields.
    expect(keys.length).toBeLessThanOrEqual(62)
  })

  it('aggregates the workflow summary in SQL instead of returning source weld rows', () => {
    const query = new PgDialect().sqlToQuery(buildLnkWorkflowRequestSummaryQuery())

    expect(query.sql).toContain('union all')
    expect(query.sql).toContain('count(distinct row_id)')
    expect(query.sql).toContain('group by name, request_date')
    expect(query.sql).not.toContain('completed_positions')
    expect(query.sql).not.toContain('vik_result')
    expect(query.sql).not.toContain('vik_conclusion')
    expect(query.sql).not.toContain('material_full_name_1')
    expect(query.sql).not.toContain('welding_electrodes_certificate_number')
  })

  it('resolves a saved primary request before the option limit and omits ambiguous ids', () => {
    const query = new PgDialect().sqlToQuery(buildLnkWorkflowRequestSummaryQuery(sql`true`, { documentId: 461, limit: 1 }))
    expect(query.params).toContain(461)
    expect(query.sql.indexOf('where d.id =')).toBeLessThan(query.sql.indexOf('limit'))
    expect(query.sql).toContain('case when count(*) = 1 then min(d.id) end')
    expect(() => buildLnkWorkflowRequestSummaryQuery(sql`true`, { documentId: -1 })).toThrow()
  })

  it('builds request options and names from one row per document', () => {
    const summary = buildLnkWorkflowRequestDocumentSummary([
      {
        documentId: 412,
        name: 'Заявка Б',
        date: '2026-09-02',
        hasPrimary: true,
        rowCount: '2',
        positionCount: 3,
        methodCodes: ['РК', 'ВИК'],
        searchText: 'линия 1 f1 f2',
      },
      {
        name: 'Заявка А',
        date: '2026-09-01',
        hasPrimary: false,
        rowCount: 0,
        positionCount: 0,
        methodCodes: null,
        searchText: null,
      },
    ])

    expect(summary.requestNames).toEqual(['Заявка А', 'Заявка Б'])
    expect(summary.requestOptions).toEqual([expect.objectContaining({
      name: 'Заявка Б',
      documentId: 412,
      rowCount: 2,
      positionCount: 3,
      methodCodes: ['ВИК', 'РК'],
      searchText: 'линия 1 f1 f2',
      disabledReason: null,
    })])
  })

  it('normalizes row ids so equivalent registry requests share one cache key', () => {
    expect(normalizeLnkWorkflowRowsRequest({
      scope: 'resultRegistry',
      rowIds: [8, 3, 8],
    })).toEqual({ scope: 'resultRegistry', rowIds: [3, 8] })
    expect(() => normalizeLnkWorkflowRowsRequest({
      scope: 'resultRegistry',
      rowIds: [0],
    })).toThrow('некорректный список')
    expect(() => normalizeLnkWorkflowRowsRequest({
      scope: 'resultRegistry',
      rowIds: '7' as never,
    })).toThrow('некорректный список')
  })

  it('limits request composers to server-side request candidates', () => {
    const query = compileWhere({ scope: 'requestCandidates' })

    expect(query.sql).toContain('"weld_joints"."vik_request"')
    expect(query.sql).toContain('not exists')
    expect(query.sql).toContain('"duplicate_controls"')
    expect(query.sql).toContain('"pre_heat_treatment_controls"')
  })

  it('narrows candidate rows by the selected method and request before applying the limit', () => {
    const requestQuery = compileWhere({
      scope: 'requestCandidates',
      methodKeys: ['rkRequest'],
    })
    expect(requestQuery.sql).toContain('"weld_joints"."has_rk"')
    expect(requestQuery.sql).toContain('"weld_joints"."rk_request"')

    const resultQuery = compileWhere({
      scope: 'resultCandidates',
      methodKeys: ['rkRequest'],
      requestName: 'РК-17',
      requestDate: '2026-09-22',
    })
    expect(resultQuery.sql).toContain('"weld_joints"."rk_result"')
    expect(resultQuery.params).toEqual(expect.arrayContaining(['РК-17', '2026-09-22']))
  })

  it('narrows before-heat-treatment candidates by relation method and request', () => {
    const query = compileWhere({
      scope: 'preHeatTreatmentResultCandidates',
      methodKeys: ['uzkRequest'],
      requestName: 'УЗК-ДО-17',
      requestDate: '2026-09-22',
    })

    expect(query.sql).toContain('"pre_heat_treatment_controls"')
    expect(query.params).toEqual(expect.arrayContaining(['УЗК', 'УЗК-ДО-17', '2026-09-22']))
  })

  it.each(['requestCandidates', 'resultCandidates'] as const)(
    'keeps blocked %s rows searchable in strict mode so the UI can explain the missing stage',
    (scope) => {
      const strict = compileWhere({ scope, methodKeys: ['vikRequest'], allowPrimaryBeforePreviousStagesComplete: false })
      const permissive = compileWhere({ scope, methodKeys: ['vikRequest'], allowPrimaryBeforePreviousStagesComplete: true })
      expect(strict).toEqual(permissive)
    },
  )

  it('limits the request manager to one selected request identity', () => {
    const query = compileWhere({
      scope: 'requestRegistry',
      requestName: 'Заявка 17',
      requestDate: '2026-09-22',
    })

    expect(query.sql).toContain('"weld_joints"."vik_request"')
    expect(query.sql).toContain('"weld_joints"."vik_request_date"')
    expect(query.params).toEqual(expect.arrayContaining(['Заявка 17', '2026-09-22']))
  })

  it('limits result registries to final results and selected ids', () => {
    const query = compileWhere({ scope: 'resultRegistry', rowIds: [11, 7] })

    expect(query.sql).toContain('"weld_joints"."id" = any(')
    expect(query.sql).toContain('lower(btrim(coalesce("weld_joints"."vik_result"')
    expect(query.params).toContainEqual([7, 11])
    expect(query.params).toEqual(expect.arrayContaining(['годен', 'ремонт', 'вырез']))
  })

  it('uses relation existence checks for before-heat-treatment registries', () => {
    const requestQuery = compileWhere({ scope: 'preHeatTreatmentRequestRegistry' })
    const resultQuery = compileWhere({ scope: 'preHeatTreatmentResultRegistry' })

    expect(requestQuery.sql).toContain('exists (select')
    expect(requestQuery.sql).toContain('"pre_heat_treatment_controls"."request_name"')
    expect(resultQuery.sql).toContain('"pre_heat_treatment_controls"."result"')
  })

  it('loads an explicitly edited field row without applying a registry predicate', () => {
    const query = compileWhere({ scope: 'fieldRows', rowIds: [13] })

    expect(query.sql).toContain('"weld_joints"."id" = any(')
    expect(query.params).toContainEqual([13])
    expect(query.sql).not.toContain('"pre_heat_treatment_controls"."result"')
  })
})

function compileWhere(request: Parameters<typeof buildLnkWorkflowRowsWhere>[0]) {
  return new PgDialect().sqlToQuery(sql`
    select 1 from ${weldJoints} where ${buildLnkWorkflowRowsWhere(request)}
  `)
}
