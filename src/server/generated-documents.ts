import { auditSql, auditInsertedSql } from './audit-functions'
import { DOCUMENT_JOINTS_REVISION, documentJointCompositionColumn, documentJointCompositionSearch, needsDocumentJointCompositionFilter, withDocumentJointCompositionFilter } from './document-joint-composition'
import { createServerFn, createServerOnlyFn } from '@tanstack/react-start'
import { and, asc, count, eq, gt, inArray, max, min, sql, type SQL } from 'drizzle-orm'

import { requireDb } from '@/db'
import { appSettings, generatedDocuments, generatedDocumentWeldJoints, weldJoints } from '@/db/schema'
import type { WeldRow } from '@/lib/dispatcher-types'
import { buildGeneratedDocumentBatchAssignmentPlans } from '@/lib/generated-document-assignment'
import { resolveGeneratedDocumentNamePattern } from '@/lib/generated-document-naming'
import {
  GENERATED_DOCUMENT_TYPES,
  LAYERED_CONTROL_DOCUMENT_TYPES,
  getGeneratedDocumentProfile,
  isGeneratedDocumentType,
  isLayeredControlDocumentType,
  isManualGeneratedDocumentType,
  MANUAL_GENERATED_DOCUMENT_TYPES,
  type GeneratedDocumentType,
} from '@/lib/generated-document-types'
import { DEFAULT_OTHER_SETTINGS, normalizeOtherSettings, type OtherSettings } from '@/lib/other-settings'
import { PROJECT_SETTING_KEYS } from '@/lib/project-settings-remote'
import type { WeldInput } from '@/lib/weld-fields'
import type { WeldRowVersionTarget } from '@/lib/weld-row-version'
import { calculateWdi, isSystemWdiMode, withSystemWdi } from '@/lib/wdi'
import { compareWeldingJournalRows } from '@/lib/welding-journal-generation'
import { attachGeneratedDocumentFields } from '@/server/generated-document-row-fields'
import { attachPreHeatTreatmentControlRelations, attachPstoRepeatCycleRelations } from '@/server/heat-treatment-control-relations'
import {
  buildDocumentHistoryFilterOptionsSqlQuery,
  buildDocumentHistorySqlQuery,
  DOCUMENT_HISTORY_FILTER_OPTION_LIMIT,
  normalizeSqlDocumentHistoryFilterOptions,
  normalizeSqlDocumentHistoryResult,
  type SqlDocumentHistoryFilterOptionsResult,
} from '@/server/document-history-sql'
import { buildCurrentWdiSqlExpression } from '@/server/current-wdi-sql'
import { assertSecurityScope } from '@/server/security-functions'
import { getNextTimestampVersion } from '@/server/timestamp-version'
import { getLayeredControlStageLabel } from '@/lib/layered-control-documents'
import {
  lockGeneratedDocumentNumberCounter,
  lockGeneratedDocumentNumberSequence,
  readGeneratedDocumentNextNumber,
  writeGeneratedDocumentNextNumber,
  type GeneratedDocumentNumberSequence,
  type GeneratedDocumentsTransaction,
} from '@/server/generated-document-number-sequence'
import {
  assertExpectedInteractiveWeldVersions,
} from '@/server/weld-row-version'
import { buildNumberArrayMatch } from '@/server/weld-request-utils'
import { WELD_ROW_VERSION_SELECT } from './weld-server-shared'
import { DOCUMENT_VERSION_SELECT } from './document-version'
import { DOCUMENT_HISTORY_GRID_BLOCK_LIMIT, isDocumentHistoryId, type DocumentHistoryGridRequest, type DocumentHistoryGridResult } from '@/lib/document-history-grid'
import { generatedDocumentGridValue } from '@/lib/document-history-values'
import { buildDocumentHistoryGridSql, documentHistoryTextSort, normalizeDocumentHistoryGridRequest, normalizeDocumentHistoryGridResult, withDocumentHistoryGridSearch, withDocumentSelectionAvailability } from './document-history-grid'

export type { GeneratedDocumentType } from '@/lib/generated-document-types'

export type RemoteGeneratedDocument = {
  jointComposition?: string
  documentVersion?: string
  specialists?: import('@/lib/document-specialists').DocumentSpecialists | null
  specialistsRevision?: number
  id: number
  type: GeneratedDocumentType
  title: string
  fileName: string
  mimeType: string
  createdAt: string
  updatedAt: string
  periodFrom?: string
  periodTo?: string
  rowCount: number
  wdiTotal?: number
  documentNumber?: number
  stage?: string
  projects: string[]
  subtitleCodes: string[]
  lines: string[]
}

export type RemoteDocumentHistoryFilterOption = {
  value: string
  label: string
  count: number
}

export type RemoteGeneratedDocumentHistoryRequest = {
  type?: GeneratedDocumentType
  types?: GeneratedDocumentType[]
  documentId?: number
  limit?: number
  columnFilters?: Record<string, string>
}

export type RemoteGeneratedDocumentHistoryResult = {
  documents: RemoteGeneratedDocument[]
  total: number
  filterOptions: Record<string, RemoteDocumentHistoryFilterOption[]>
}

export type RemoteGeneratedDocumentHistoryFilterOptionsRequest = {
  type?: GeneratedDocumentType
  types?: GeneratedDocumentType[]
  documentId?: number
  fieldKey: string
  search?: string
  gridSearch?: string
  columnFilters?: Record<string, string>
}

export type RemoteGeneratedDocumentHistoryGridRequest = Omit<RemoteGeneratedDocumentHistoryRequest, 'limit'> & DocumentHistoryGridRequest

export const listRemoteGeneratedDocumentHistoryGrid = createServerFn({ method: 'POST' })
  .validator(normalizeGeneratedDocumentHistoryGridRequest)
  .handler(async ({ data }): Promise<DocumentHistoryGridResult<RemoteGeneratedDocument>> => {
    await assertSecurityScope('entry')
    return loadRemoteGeneratedDocumentHistoryGrid(data)
  })

export type SaveGeneratedDocumentInput = {
  type: GeneratedDocumentType
  title: string
  fileName: string
  mimeType: string
  weldJointIds: number[]
  expectedVersions: WeldRowVersionTarget[]
  periodFrom?: string
  periodTo?: string
  rowCount?: number
  wdiTotal?: number
}

export const listRemoteGeneratedDocumentHistoryFilterOptions = createServerFn({ method: 'POST' })
  .validator(normalizeGeneratedDocumentHistoryFilterOptionsRequest)
  .handler(async ({ data }): Promise<SqlDocumentHistoryFilterOptionsResult> => {
    await assertSecurityScope('entry')
    return loadRemoteGeneratedDocumentHistoryFilterOptions(data)
  })

export const GENERATED_DOCUMENT_HISTORY_FILTER_KEYS = [
  'specialistFirst',
  'specialistSecond',
  'title',
  'stage',
  'project',
  'subtitle',
  'line',
  'period',
  'rowCount',
  'wdi',
  'updatedAt',
] as const

const LAYERED_DOCUMENT_HISTORY_FILTER_KEYS = [...GENERATED_DOCUMENT_HISTORY_FILTER_KEYS, 'jointComposition'] as const

function generatedDocumentHistoryFilterKeys(types: readonly GeneratedDocumentType[]) {
  return types.some(isLayeredControlDocumentType) ? LAYERED_DOCUMENT_HISTORY_FILTER_KEYS : GENERATED_DOCUMENT_HISTORY_FILTER_KEYS
}

export type GeneratedDocumentHistoryFilterKey = typeof LAYERED_DOCUMENT_HISTORY_FILTER_KEYS[number]

export function isGeneratedDocumentHistoryFilterKey(value: unknown): value is GeneratedDocumentHistoryFilterKey {
  return LAYERED_DOCUMENT_HISTORY_FILTER_KEYS.includes(value as GeneratedDocumentHistoryFilterKey)
}

function isStandardGeneratedHistory(types: readonly GeneratedDocumentType[]) {
  return types.every(type => type === 'weldingJournal' || type === 'checklist' || type === 'zni')
}

const beforeLineJournalPublication = sql`not exists(select 1 from app_settings where key = 'maintenance:line-welding-journals:updated-at')`

// Dates, counts and formatted WDI contain only digits, punctuation and the
// letters of the non-finite numeric values. For other text a manual registry
// can match only the document itself or a project/subtitle/line of a member.
function buildGeneratedHistorySearchScope(types: readonly GeneratedDocumentType[], query?: string, documentId?: number) {
  const text = (query ?? '').trim().slice(0, 200).toLocaleLowerCase('ru-RU')
  if (!text || documentId || !isStandardGeneratedHistory(types)) return
  const formattedCharacters = '0123456789., :#+-naninfinity'
  if ([...text].every(character => formattedCharacters.includes(character))) return
  const contains = (value: SQL) => sql`position(${text} in lower(${value})) > 0`
  // Probe at most a block plus one. A large matching line/project or many
  // matching titles use the full aggregate; no business result is truncated.
  const limit = DOCUMENT_HISTORY_GRID_BLOCK_LIMIT
  const storageTypes = sql.param(types)
  const legacySearch = types.length === 1 && types[0] === 'weldingJournal'
    ? beforeLineJournalPublication : sql`true`
  return sql`with history_search_joints as materialized (
    select j.id from weld_joints j where ${legacySearch} and (${contains(sql`j.project_title`)} or
      ${contains(sql`j.subtitle_code`)} or ${contains(sql`j.line`)}) limit ${limit + 1}
  ), history_search_documents as materialized (
    select d.id from generated_documents d where d.type = any(${storageTypes}::text[]) and (
      ${contains(sql`d.title`)} or ${contains(sql`d.specialists -> 'first' ->> 'name'`)} or
      ${contains(sql`d.specialists -> 'second' ->> 'name'`)} or d.id in (
        select m.document_id from history_search_joints j join generated_document_weld_joints m on m.weld_joint_id = j.id
      )) limit ${limit + 1}
  ), history_search_scope as materialized (
    select case when not exists (select 1 from generated_documents d where d.type = any(${storageTypes}::text[]) offset ${limit} limit 1) then false
      when exists (select 1 from history_search_joints offset ${limit} limit 1) then false
      else not exists (select 1 from history_search_documents offset ${limit} limit 1) end as narrow
  )`

}

// Most documents have one project, subtitle and line. Read a single value
// directly; keep individual substring checks across every multi-value field.
const generatedTextSearch = Object.fromEntries(GENERATED_DOCUMENT_HISTORY_FILTER_KEYS.map(key => {
  const column = sql.identifier('filter_' + key)
  const isArray = key === 'project' || key === 'subtitle' || key === 'line'
  return [key, (query: string) => {
    const first = sql`position(${query} in lower((${column})[1])) > 0`
    return isArray ? sql`case when cardinality(${column}) = 1 then ${first}
      else exists (select 1 from unnest(${column}) as v(value) where position(${query} in lower(v.value)) > 0) end` : first
  }] as const
}))

export async function loadRemoteGeneratedDocumentHistoryFilterOptions(
  data: ReturnType<typeof normalizeGeneratedDocumentHistoryFilterOptionsRequest>,
): Promise<SqlDocumentHistoryFilterOptionsResult> {
  const db = requireDb()
  const otherSettings = await loadGeneratedDocumentOtherSettings(db)
  const filterKeys = generatedDocumentHistoryFilterKeys(data.types)
  const candidateScope = buildGeneratedHistorySearchScope(data.types, data.gridSearch, data.documentId)
  const baseQuery = withDocumentHistoryGridSearch(withDocumentJointCompositionFilter(
    buildRemoteGeneratedDocumentHistoryBaseQuery(data, otherSettings, candidateScope), 'id',
    data.types.some(isLayeredControlDocumentType) && needsDocumentJointCompositionFilter({ ...data, search: data.gridSearch })), data.gridSearch, filterKeys,
    { ...(isStandardGeneratedHistory(data.types) && generatedTextSearch), jointComposition: query => documentJointCompositionSearch(query, 'id', 'search_documents') })
  const result = await db.execute(buildDocumentHistoryFilterOptionsSqlQuery({
    baseQuery,
    columnFilters: data.columnFilters,
    filterKeys: [...filterKeys],
    key: data.fieldKey,
    search: data.search,
    limit: DOCUMENT_HISTORY_FILTER_OPTION_LIMIT,
  }))
  return normalizeSqlDocumentHistoryFilterOptions(
    result.rows,
    DOCUMENT_HISTORY_FILTER_OPTION_LIMIT,
  )
}

export function normalizeGeneratedDocumentHistoryGridRequest(data: RemoteGeneratedDocumentHistoryGridRequest | undefined) {
  const { limit: _limit, ...history } = normalizeGeneratedDocumentHistoryRequest(data)
  return { ...history, ...normalizeDocumentHistoryGridRequest(data, generatedDocumentHistoryFilterKeys(history.types), 'generated') }
}

export async function loadRemoteGeneratedDocumentHistoryGrid(
  data: ReturnType<typeof normalizeGeneratedDocumentHistoryGridRequest>,
): Promise<DocumentHistoryGridResult<RemoteGeneratedDocument>> {
  const db = requireDb()
  const otherSettings = await loadGeneratedDocumentOtherSettings(db)
  const query = buildGeneratedDocumentHistoryGridSql(data, otherSettings)
  const visible = data.types.includes('weldingJournal') ? sql`(d.type <> 'weldingJournal' or (d.journal_line is not null and d.row_count > 0)
    or (d.journal_project is null and ${beforeLineJournalPublication}))` : undefined
  const result = await db.execute(withDocumentSelectionAvailability(query, data, data.types, 'generated', visible))
  return normalizeDocumentHistoryGridResult(result.rows[0], data, 'generated', toRemoteGeneratedDocumentHistoryRow,
    (key, row) => generatedDocumentGridValue(key, row, isLayeredControlDocumentType(row.type)))
}

function buildGeneratedDocumentHistoryGridSql(data: ReturnType<typeof normalizeGeneratedDocumentHistoryGridRequest>, otherSettings: OtherSettings, output = false) {
  const filterKeys = generatedDocumentHistoryFilterKeys(data.types)
  const sortExpressions = Object.fromEntries(filterKeys.map(key => [key, documentHistoryTextSort(key)]))
  Object.assign(sortExpressions, {
    rowCount: sql`"rowCount"`, wdi: sql`"wdiTotal"`, updatedAt: sql`"updatedAt"`,
    period: sql`"periodFrom"`,
  })
  const candidateScope = data.selectionOnly ? undefined : buildGeneratedHistorySearchScope(data.types, data.search, data.documentId)
  return buildDocumentHistoryGridSql({
    baseQuery: withDocumentJointCompositionFilter(buildRemoteGeneratedDocumentHistoryBaseQuery(data, otherSettings, candidateScope), 'id',
      data.types.some(isLayeredControlDocumentType) && needsDocumentJointCompositionFilter(data)),
    columnFilters: data.columnFilters, filterKeys,
    searchExpressions: { ...(isStandardGeneratedHistory(data.types) && generatedTextSearch), jointComposition: query => documentJointCompositionSearch(query, 'id', 'document_history') },
    output, request: data, idKind: 'generated', sortExpressions,
    displayColumns: (data.types?.some(isLayeredControlDocumentType) && !data.cells || data.cells?.columns.includes('jointComposition'))
      ? alias => documentJointCompositionColumn(alias, 'id') : undefined,
    revisionSalt: data.types?.some(isLayeredControlDocumentType) ? DOCUMENT_JOINTS_REVISION : undefined,
    // Cover every original derived value, including related welds. filter_*
    // arrays are deterministic copies/formatting of these values; serializing
    // them again (and every JSON object key) doubles work for the full registry.
    // This is still a full-set revision, never a page-only or timestamp token.
    revisionValue: sql`jsonb_build_array(${sql.join(GENERATED_DOCUMENT_HISTORY_REVISION_FIELDS.map(key => sql.identifier(key)), sql`, `)})::text`,
    defaultOrder: sql`"updatedAt" desc, "id" desc`,
    // Ordinary registries show a period separator even without dates; layered
    // registries show one date and leave the cell empty when none is available.
    populatedExpressions: { jointComposition: sql`nullif("jointComposition", '')`, period: sql`case when "type" = any(${sql.param([...LAYERED_CONTROL_DOCUMENT_TYPES])}::text[])
      then coalesce("periodFrom", "periodTo")::text else '-' end` },
  })
}

export const GENERATED_DOCUMENT_HISTORY_REVISION_FIELDS = [
  'id', 'type', 'title', 'fileName', 'mimeType', 'periodFrom', 'periodTo', 'rowCount', 'wdiTotal',
  'documentNumber', 'createdAt', 'specialists', 'specialistsRevision', 'documentVersion', 'updatedAt',
  'projects', 'subtitleCodes', 'lines',
] as const

export async function prepareGeneratedDocumentHistoryOutput(db: Pick<ReturnType<typeof requireDb>, 'select'>, data: ReturnType<typeof normalizeGeneratedDocumentHistoryGridRequest>) {
  return { query: buildGeneratedDocumentHistoryGridSql(data, await loadGeneratedDocumentOtherSettings(db), true),
    cells: (keys: string[], raw: Record<string, unknown>) => { const row = toRemoteGeneratedDocumentHistoryRow(raw); return keys.map(key => generatedDocumentGridValue(key, row, isLayeredControlDocumentType(row.type))) } }
}

export async function loadRemoteGeneratedDocumentHistory(
  data: ReturnType<typeof normalizeGeneratedDocumentHistoryRequest>,
): Promise<RemoteGeneratedDocumentHistoryResult> {
  const db = requireDb()
  const otherSettings = await loadGeneratedDocumentOtherSettings(db)
  const filterKeys = generatedDocumentHistoryFilterKeys(data.types)
  const baseQuery = withDocumentJointCompositionFilter(buildRemoteGeneratedDocumentHistoryBaseQuery(data, otherSettings), 'id',
    data.types.some(isLayeredControlDocumentType) && needsDocumentJointCompositionFilter(data))
  const result = await db.execute(buildDocumentHistorySqlQuery({
    baseQuery,
    columnFilters: data.columnFilters,
    filterKeys: [...filterKeys],
    optionKeys: [],
    limit: data.limit,
    orderBy: sql`"updatedAt" desc, "id" desc`,
  }))
  return normalizeSqlDocumentHistoryResult(
    result.rows[0],
    [...filterKeys],
    toRemoteGeneratedDocumentHistoryRow,
  )
}

function buildRemoteGeneratedDocumentHistoryBaseQuery(
  data: Pick<ReturnType<typeof normalizeGeneratedDocumentHistoryRequest>, 'documentId' | 'types'>,
  otherSettings: OtherSettings,
  candidateScope?: SQL,
) {
  const all = buildGeneratedHistoryRows(data, otherSettings)
  if (!candidateScope) return all
  // The unfiltered branch keeps its bulk join plan. An ID array on the other
  // branch lets PostgreSQL use membership indexes for a short candidate list.
  // Both branches, their selection and the final search share one snapshot.
  const ids = sql`${generatedDocuments.id} = any(array(select id from history_search_documents))`
  const selected = buildGeneratedHistoryRows(data, otherSettings, ids)
  return sql`${candidateScope}
    select * from (${all}) broad where not (select narrow from history_search_scope)
    union all
    select * from (${selected}) selected
    where (select narrow from history_search_scope)`
}

function buildGeneratedHistoryRows(
  data: Pick<ReturnType<typeof normalizeGeneratedDocumentHistoryRequest>, 'documentId' | 'types'>,
  otherSettings: OtherSettings,
  searchFilter?: SQL,
) {
  const currentWdi = buildCurrentWdiSqlExpression(otherSettings, {
    connectionType: weldJoints.connectionType,
    d1: weldJoints.d1,
    d2: weldJoints.d2,
    t1: weldJoints.t1,
    t2: weldJoints.t2,
    wdi: weldJoints.wdi,
  })
  const legacy = sql`select
        ${generatedDocuments.id} as "id",
        ${generatedDocuments.type} as "type",
        ${generatedDocuments.title} as "title",
        ${generatedDocuments.fileName} as "fileName",
        ${generatedDocuments.mimeType} as "mimeType",
        min(${weldJoints.weldDate}) as "periodFrom",
        max(${weldJoints.weldDate}) as "periodTo",
        count(${generatedDocumentWeldJoints.weldJointId})::integer as "rowCount",
        coalesce(sum(${currentWdi}), 0)::numeric as "wdiTotal",
        ${generatedDocuments.documentNumber} as "documentNumber",
        ${generatedDocuments.createdAt} as "createdAt",
        ${generatedDocuments.specialists} as "specialists",
        ${generatedDocuments.specialistsRevision} as "specialistsRevision",
        min(${DOCUMENT_VERSION_SELECT}) as "documentVersion",
        ${generatedDocuments.updatedAt} as "updatedAt",
        coalesce(
          array_agg(distinct ${weldJoints.projectTitle} order by ${weldJoints.projectTitle})
            filter (where nullif(btrim(${weldJoints.projectTitle}), '') is not null),
          array[]::text[]
        ) as "projects",
        coalesce(
          array_agg(distinct ${weldJoints.subtitleCode} order by ${weldJoints.subtitleCode})
            filter (where nullif(btrim(${weldJoints.subtitleCode}), '') is not null),
          array[]::text[]
        ) as "subtitleCodes",
        coalesce(
          array_agg(distinct ${weldJoints.line} order by ${weldJoints.line})
            filter (where nullif(btrim(${weldJoints.line}), '') is not null),
          array[]::text[]
        ) as "lines"
      from ${generatedDocuments}
      left join ${generatedDocumentWeldJoints}
        on ${generatedDocumentWeldJoints.documentId} = ${generatedDocuments.id}
      left join ${weldJoints}
        on ${weldJoints.id} = ${generatedDocumentWeldJoints.weldJointId}
      where ${and(inArray(generatedDocuments.type, data.types),
        sql`${generatedDocuments.journalProject} is null`,
        !data.documentId && data.types.includes('weldingJournal') ? sql`(${generatedDocuments.type} <> 'weldingJournal' or ${beforeLineJournalPublication})` : undefined,
        data.documentId ? eq(generatedDocuments.id, data.documentId) : undefined, searchFilter)}
      group by ${generatedDocuments.id}
  `
  return sql`
    select
      "document_aggregate".*,
      array["document_aggregate"."title"]::text[] as "filter_title",
      array[
        case
          when "document_aggregate"."type" in ('layeredVikEdges', 'layeredPvkEdges') then 'Кромки'
          when "document_aggregate"."type" in ('layeredVikLayers', 'layeredPvkLayers') then 'Слои'
          else ''
        end
      ]::text[] as "filter_stage",
      case
        when cardinality("document_aggregate"."projects") = 0 then array['']::text[]
        else "document_aggregate"."projects"
      end as "filter_project",
      case
        when cardinality("document_aggregate"."subtitleCodes") = 0 then array['']::text[]
        else "document_aggregate"."subtitleCodes"
      end as "filter_subtitle",
      case
        when cardinality("document_aggregate"."lines") = 0 then array['']::text[]
        else "document_aggregate"."lines"
      end as "filter_line",
      array[
        case
          when "document_aggregate"."periodFrom" is null and "document_aggregate"."periodTo" is null then ''
          else concat(
            coalesce(to_char("document_aggregate"."periodFrom", 'DD.MM.YYYY'), ''),
            ' - ',
            coalesce(to_char("document_aggregate"."periodTo", 'DD.MM.YYYY'), '')
          )
        end
      ]::text[] as "filter_period",
      array["document_aggregate"."rowCount"::text]::text[] as "filter_rowCount",
      array[
        replace(
          rtrim(
            rtrim(to_char("document_aggregate"."wdiTotal", 'FM999999999990.00'), '0'),
            '.'
          ),
          '.',
          ','
        )
      ]::text[] as "filter_wdi",
      array[
        to_char(
          "document_aggregate"."updatedAt" at time zone 'Europe/Moscow',
          'DD.MM.YYYY, HH24:MI'
        )
      ]::text[] as "filter_updatedAt",
      array[coalesce("document_aggregate"."specialists" -> 'first' ->> 'name', '')]::text[] as "filter_specialistFirst",
      array[coalesce("document_aggregate"."specialists" -> 'second' ->> 'name', '')]::text[] as "filter_specialistSecond"
    from (
      ${legacy}
      ${data.types.includes('weldingJournal') ? sql`union all
        select id, type, title, file_name, mime_type, period_from, period_to, row_count, wdi_total, document_number,
          created_at, specialists, specialists_revision, xmin::text, updated_at,
          array_remove(array[nullif(journal_project,'')],null), array_remove(array[nullif(journal_subtitle,'')],null), array_remove(array[journal_line],null)
        from generated_documents where ${data.documentId ? sql`journal_project is not null and id = ${data.documentId}`
          : sql`journal_line is not null and row_count > 0`}` : sql` `}
    ) as "document_aggregate"
  `
}

export function normalizeGeneratedDocumentHistoryRequest(
  data: RemoteGeneratedDocumentHistoryRequest | undefined,
) {
  const types = normalizeGeneratedDocumentHistoryTypes(data)
  const documentId = normalizeDocumentHistoryDocumentId(data?.documentId)
  return {
    type: types[0],
    types,
    ...(documentId ? { documentId } : {}),
    limit: normalizeDocumentHistoryLimit(data?.limit),
    columnFilters: normalizeDocumentHistoryColumnFilters(data?.columnFilters),
  }
}

export function normalizeGeneratedDocumentHistoryFilterOptionsRequest(
  data: RemoteGeneratedDocumentHistoryFilterOptionsRequest | undefined,
) {
  const types = normalizeGeneratedDocumentHistoryTypes(data)
  if (!isGeneratedDocumentHistoryFilterKey(data?.fieldKey) || !generatedDocumentHistoryFilterKeys(types).some(key => key === data.fieldKey)) {
    throw new Error('Неизвестный столбец фильтра истории документов.')
  }
  const documentId = normalizeDocumentHistoryDocumentId(data?.documentId)
  return {
    type: types[0],
    types,
    ...(documentId ? { documentId } : {}),
    fieldKey: data.fieldKey,
    search: String(data?.search ?? '').trim().slice(0, 200),
    ...(data?.gridSearch === undefined ? {} : { gridSearch: String(data.gridSearch).trim().slice(0, 200) }),
    columnFilters: normalizeDocumentHistoryColumnFilters(data?.columnFilters),
  }
}

function normalizeGeneratedDocumentHistoryTypes(
  data: RemoteGeneratedDocumentHistoryRequest | RemoteGeneratedDocumentHistoryFilterOptionsRequest | undefined,
): GeneratedDocumentType[] {
  const values = Array.isArray(data?.types) ? data.types : [data?.type]
  const types = [...new Set(values.filter(isGeneratedDocumentType))]
  return types.length > 0 ? types : ['weldingJournal']
}

export function normalizeDocumentHistoryLimit(value: unknown) {
  const numeric = Math.floor(Number(value))
  if (!Number.isFinite(numeric)) return 100
  return Math.max(1, numeric)
}

export function normalizeDocumentHistoryDocumentId(value: unknown) {
  const numeric = Number(value)
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return undefined
  return numeric
}

export function normalizeDocumentHistoryColumnFilters(value: unknown) {
  if (!value || typeof value !== 'object') return {}
  const normalized: Record<string, string> = {}
  for (const [key, rawFilter] of Object.entries(value)) {
    const filter = String(rawFilter ?? '').trim()
    if (filter) normalized[key] = filter
  }
  return normalized
}

export const getRemoteGeneratedDocument = createServerFn({ method: 'GET' })
  .validator((data: { id: number }) => ({ id: requirePositiveId(data?.id, 'документа') }))
  .handler(async ({ data }): Promise<RemoteGeneratedDocument | null> => {
    await assertSecurityScope('entry')
    return loadRemoteGeneratedDocument(data.id)
  })

export async function loadRemoteGeneratedDocument(id: number): Promise<RemoteGeneratedDocument | null> {
  const documentId = normalizeDocumentHistoryDocumentId(id)
  if (!documentId) throw new Error('Не передан ID документа.')
  // A saved document keeps its identity, not a frozen copy of its welds.
  // Use the same scoped aggregate as history, without loading every weld for WDI.
  const result = await loadRemoteGeneratedDocumentHistory(normalizeGeneratedDocumentHistoryRequest({
    documentId,
    types: [...GENERATED_DOCUMENT_TYPES],
    limit: 1,
  }))
  return result.documents[0] ?? null
}

export const saveRemoteGeneratedDocuments = createServerFn({ method: 'POST' })
  .validator(normalizeSaveGeneratedDocumentBatch)
  .handler(async ({ data }): Promise<RemoteGeneratedDocument[]> => {
    await assertSecurityScope('documentGeneration')
    const db = requireDb()
    return db.transaction(async (tx) => {
      assertManualGeneration(data[0].type)
      const numberSequence = await lockGeneratedDocumentNumberSequence(tx, data[0].type)
      const otherSettings = await loadGeneratedDocumentOtherSettings(tx)
      const savedDocuments = await saveGeneratedDocumentBatchInTransaction(
        tx,
        data,
        numberSequence,
        otherSettings,
      )
      await numberSequence.persist()
      return savedDocuments
    })
  })

export const saveDocumentGenerationSelection = createServerFn({ method: 'POST' })
  .validator((data: { selection: import('./weld-contracts').DocumentGenerationSelection; revision: string; manualTitle: string }) => data)
  .handler(async ({ data }) => {
    await assertSecurityScope('documentGeneration')
    assertManualGeneration(data.selection.type)
    const { readDocumentGenerationSelection, generationConflict } = await import('./document-generation-selection')
    const { buildWeldingJournalSaveInputs, normalizeWeldingJournalDocumentTitle } = await import('@/lib/welding-journal-generation')
    const { makeUniqueDocumentNames } = await import('@/lib/welding-journal-document-splitting')
    const save = () => requireDb().transaction(async tx => {
      const { plan, result, settings } = await readDocumentGenerationSelection(tx, data.selection, false)
      if (!result.totalRows || result.revision !== data.revision) throw generationConflict()
      const manualTitle = normalizeWeldingJournalDocumentTitle(data.manualTitle)
      if (manualTitle) plan.titles = makeUniqueDocumentNames(plan.groups.map(() => manualTitle))
      const sequence = await lockGeneratedDocumentNumberSequence(tx, plan.type)
      const records = await saveGeneratedDocumentBatchInTransaction(tx, buildWeldingJournalSaveInputs(plan), sequence, settings)
      await sequence.persist()
      return { count: records.length, firstTitle: records[0].title }
    }, { isolationLevel: 'repeatable read' })
    // Disjoint selections can both be valid while competing for the same
    // numbering counter. PostgreSQL 40001 guarantees the transaction rolled back.
    for (let attempt = 0; ; attempt++) {
      try {
        return await save()
      } catch (error) {
        const cause = error as { cause?: { code?: string }; code?: string }
        if ((cause?.cause?.code ?? cause?.code) !== '40001') throw error
        if (attempt >= 1) throw generationConflict()
      }
    }
  })

export const getRemoteGeneratedDocumentSequence = createServerFn({ method: 'GET' })
  .validator((data: { type: GeneratedDocumentType }) => ({ type: requireGeneratedDocumentType(data?.type) }))
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    const db = requireDb()
    return {
      type: data.type,
      nextNumber: await readGeneratedDocumentNextNumber(db, data.type),
    }
  })

export const resetRemoteGeneratedDocumentSequence = createServerFn({ method: 'POST' })
  .validator((data: { type: GeneratedDocumentType }) => ({ type: requireGeneratedDocumentType(data?.type) }))
  .handler(async ({ data }) => {
    await assertSecurityScope('settings')
    const db = requireDb()
    const nextNumber = await db.transaction(async (tx) => {
      await lockGeneratedDocumentNumberCounter(tx, data.type)
      await writeGeneratedDocumentNextNumber(tx, data.type, 1)
      return data.type === 'weldingJournal' ? readGeneratedDocumentNextNumber(tx, data.type) : 1
    })
    return { type: data.type, nextNumber }
  })

type ExistingGeneratedDocumentAssignment = {
  documentId: number
  weldJointId: number
  documentNumber: number | null
  documentUpdatedAt: Date
}

type GeneratedDocumentBatchRecord = {
  inputIndex: number
  type: GeneratedDocumentType
  title: string
  fileName: string
  mimeType: string
  periodFrom: string | null
  periodTo: string | null
  rowCount: number
  wdiTotal: number
  documentNumber: number
  targetDocumentId: number | null
  updatedAt: Date
}

async function saveGeneratedDocumentBatchInTransaction(
  tx: GeneratedDocumentsTransaction,
  data: readonly SaveGeneratedDocumentInput[],
  numberSequence: GeneratedDocumentNumberSequence,
  otherSettings: OtherSettings,
): Promise<RemoteGeneratedDocument[]> {
  const selectedIds = [...new Set(data.flatMap((input) => input.weldJointIds))]
  const currentRows = await tx.select({
    id: weldJoints.id, line: weldJoints.line, joint: weldJoints.joint, rowVersion: WELD_ROW_VERSION_SELECT,
    wdi: weldJoints.wdi, connectionType: weldJoints.connectionType,
    d1: weldJoints.d1, d2: weldJoints.d2, t1: weldJoints.t1, t2: weldJoints.t2,
  }).from(weldJoints).where(buildNumberArrayMatch(weldJoints.id, selectedIds)).orderBy(asc(weldJoints.id)).for('update')
  assertExpectedInteractiveWeldVersions(selectedIds, data.flatMap(input => input.expectedVersions), currentRows)
  const currentRowsById = new Map(currentRows.map((row) => [row.id, row]))
  const existingAssignments: ExistingGeneratedDocumentAssignment[] = await tx
    .select({
      documentId: generatedDocumentWeldJoints.documentId,
      weldJointId: generatedDocumentWeldJoints.weldJointId,
      documentNumber: generatedDocuments.documentNumber,
      documentUpdatedAt: generatedDocuments.updatedAt,
    })
    .from(generatedDocumentWeldJoints)
    .innerJoin(generatedDocuments, eq(generatedDocuments.id, generatedDocumentWeldJoints.documentId))
    .where(
      and(
        buildNumberArrayMatch(generatedDocumentWeldJoints.weldJointId, selectedIds),
        eq(generatedDocuments.type, data[0].type),
      ),
    )
  const existingDocumentIds = [...new Set(existingAssignments.map((assignment) => assignment.documentId))]
  const documentAssignmentCounts = new Map<number, number>()
  if (existingDocumentIds.length > 0) {
    const documentCounts = await tx
      .select({
        documentId: generatedDocumentWeldJoints.documentId,
        total: count(),
      })
      .from(generatedDocumentWeldJoints)
      .where(buildNumberArrayMatch(generatedDocumentWeldJoints.documentId, existingDocumentIds))
      .groupBy(generatedDocumentWeldJoints.documentId)
    documentCounts.forEach((record) => {
      documentAssignmentCounts.set(record.documentId, Number(record.total))
    })
  }
  const assignmentPlans = buildGeneratedDocumentBatchAssignmentPlans({
    selectedWeldJointIdGroups: data.map((input) => input.weldJointIds),
    existingAssignments,
    documentAssignmentCounts,
  })
  const now = new Date()
  const existingDocumentById = new Map(existingAssignments.map((assignment) => [
    assignment.documentId,
    {
      documentNumber: assignment.documentNumber,
      updatedAt: assignment.documentUpdatedAt,
    },
  ]))
  const records: GeneratedDocumentBatchRecord[] = data.map((input, inputIndex) => {
    const targetDocumentId = assignmentPlans[inputIndex].targetDocumentId
    const existingDocument = targetDocumentId == null
      ? undefined
      : existingDocumentById.get(targetDocumentId)
    const documentNumber = existingDocument?.documentNumber ?? numberSequence.take()
    const currentWdiTotal = input.weldJointIds.reduce((total, weldJointId) => {
      const row = currentRowsById.get(weldJointId)
      return total + (row ? calculateWdi(row as unknown as WeldInput, otherSettings) ?? 0 : 0)
    }, 0)
    return {
      inputIndex,
      type: input.type,
      title: resolveGeneratedDocumentNamePattern(input.title, { documentNumber }),
      fileName: resolveGeneratedDocumentNamePattern(input.fileName, { documentNumber }),
      mimeType: input.mimeType,
      periodFrom: input.periodFrom || null,
      periodTo: input.periodTo || null,
      rowCount: input.weldJointIds.length,
      wdiTotal: currentWdiTotal,
      documentNumber,
      targetDocumentId,
      updatedAt: existingDocument?.updatedAt
        ? getNextTimestampVersion(existingDocument.updatedAt, now)
        : now,
    }
  })
  const resolvedDocumentIds = await persistGeneratedDocumentBatchRecordsInTransaction(tx, records)

  if (existingDocumentIds.length > 0) {
    await auditSql(tx, [{ table: generatedDocumentWeldJoints, where: sql`${generatedDocumentWeldJoints.weldJointId} = any(${sql.param(selectedIds)}::integer[])` }], () => tx.execute(sql`
      delete from "generated_document_weld_joints" as assignment
      using "generated_documents" as document
      where assignment."document_id" = document."id"
        and document."type" = ${data[0].type}
        and assignment."weld_joint_id" = any(${sql.param(selectedIds)}::integer[])
    `))
  }
  const nextAssignments = data.flatMap((input, inputIndex) => {
    const documentId = resolvedDocumentIds.get(inputIndex)
    if (!documentId) throw new Error('Не удалось сохранить сформированный документ.')
    return input.weldJointIds.map((weldJointId) => ({ documentId, weldJointId }))
  })
  if (nextAssignments.length > 0) {
    await auditSql(tx, [{ table: generatedDocumentWeldJoints, where: sql`${generatedDocumentWeldJoints.documentId} = any(${sql.param(nextAssignments.map(assignment => assignment.documentId))}::integer[])` }], () => tx.execute(sql`
      insert into "generated_document_weld_joints" ("document_id", "weld_joint_id")
      select source.document_id, source.weld_joint_id
      from unnest(
        ${sql.param(nextAssignments.map((assignment) => assignment.documentId))}::integer[],
        ${sql.param(nextAssignments.map((assignment) => assignment.weldJointId))}::integer[]
      ) as source(document_id, weld_joint_id)
      on conflict do nothing
    `))
  }

  const targetDocumentIds = new Set(resolvedDocumentIds.values())
  const staleDocumentIds = assignmentPlans
    .flatMap((assignmentPlan) => assignmentPlan.affectedDocumentIds)
    .filter((documentId) => !targetDocumentIds.has(documentId))
  await refreshStaleGeneratedDocumentsInTransaction({
    tx,
    staleDocumentIds,
    documentUpdatedAtById: new Map(
      existingAssignments.map((assignment) => [assignment.documentId, assignment.documentUpdatedAt]),
    ),
    otherSettings,
    now,
  })

  await touchWeldingProfile(tx, selectedIds, now)
  const savedDocuments = await tx
    .select()
    .from(generatedDocuments)
    .where(buildNumberArrayMatch(generatedDocuments.id, [...targetDocumentIds]))
  const savedDocumentsById = new Map(savedDocuments.map((document) => [document.id, document]))

  return data.map((_, inputIndex) => {
    const documentId = resolvedDocumentIds.get(inputIndex)
    const document = documentId ? savedDocumentsById.get(documentId) : undefined
    if (!document) throw new Error('Не удалось загрузить сформированный документ после сохранения.')
    return toRemoteGeneratedDocument(document)
  })
}

export async function persistGeneratedDocumentBatchRecordsInTransaction(
  tx: GeneratedDocumentsTransaction,
  records: readonly GeneratedDocumentBatchRecord[],
) {
  const resolvedDocumentIds = new Map<number, number>()
  const existingRecords = records.filter((record) => record.targetDocumentId != null)
  if (existingRecords.length > 0) {
    await auditSql(tx, [{ table: generatedDocuments, where: sql`${generatedDocuments.id} = any(${sql.param(existingRecords.map(record => record.targetDocumentId!))}::integer[])` }], () => tx.execute(sql`
      update "generated_documents" as document
      set
        "title" = refreshed.title,
        "file_name" = refreshed.file_name,
        "mime_type" = refreshed.mime_type,
        "period_from" = refreshed.period_from,
        "period_to" = refreshed.period_to,
        "row_count" = refreshed.row_count,
        "wdi_total" = refreshed.wdi_total,
        "document_number" = refreshed.document_number,
        "updated_at" = refreshed.updated_at
      from unnest(
        ${sql.param(existingRecords.map((record) => record.targetDocumentId!))}::integer[],
        ${sql.param(existingRecords.map((record) => record.title))}::text[],
        ${sql.param(existingRecords.map((record) => record.fileName))}::text[],
        ${sql.param(existingRecords.map((record) => record.mimeType))}::text[],
        ${sql.param(existingRecords.map((record) => record.periodFrom))}::date[],
        ${sql.param(existingRecords.map((record) => record.periodTo))}::date[],
        ${sql.param(existingRecords.map((record) => record.rowCount))}::integer[],
        ${sql.param(existingRecords.map((record) => record.wdiTotal))}::numeric[],
        ${sql.param(existingRecords.map((record) => record.documentNumber))}::integer[],
        ${sql.param(existingRecords.map((record) => record.updatedAt.toISOString()))}::timestamptz[]
      ) as refreshed(
        id,
        title,
        file_name,
        mime_type,
        period_from,
        period_to,
        row_count,
        wdi_total,
        document_number,
        updated_at
      )
      where document."id" = refreshed.id
    `))
    existingRecords.forEach((record) => resolvedDocumentIds.set(record.inputIndex, record.targetDocumentId!))
  }

  const newRecords = records.filter((record) => record.targetDocumentId == null)
  if (newRecords.length > 0) {
    const insertedResult = await auditInsertedSql(tx, generatedDocuments, () => tx.execute(sql`
      insert into "generated_documents" (
        "type",
        "title",
        "file_name",
        "mime_type",
        "period_from",
        "period_to",
        "row_count",
        "wdi_total",
        "document_number"
      )
      select
        source.type,
        source.title,
        source.file_name,
        source.mime_type,
        source.period_from,
        source.period_to,
        source.row_count,
        source.wdi_total,
        source.document_number
      from unnest(
        ${sql.param(newRecords.map((record) => record.type))}::text[],
        ${sql.param(newRecords.map((record) => record.title))}::text[],
        ${sql.param(newRecords.map((record) => record.fileName))}::text[],
        ${sql.param(newRecords.map((record) => record.mimeType))}::text[],
        ${sql.param(newRecords.map((record) => record.periodFrom))}::date[],
        ${sql.param(newRecords.map((record) => record.periodTo))}::date[],
        ${sql.param(newRecords.map((record) => record.rowCount))}::integer[],
        ${sql.param(newRecords.map((record) => record.wdiTotal))}::numeric[],
        ${sql.param(newRecords.map((record) => record.documentNumber))}::integer[]
      ) as source(
        type,
        title,
        file_name,
        mime_type,
        period_from,
        period_to,
        row_count,
        wdi_total,
        document_number
      )
      returning
        "id",
        "document_number" as "documentNumber"
    `))
    const inserted = insertedResult.rows as Array<{
      id: number
      documentNumber: number | null
    }>
    const insertedByNumber = new Map(inserted.map((document) => [document.documentNumber, document.id]))
    for (const record of newRecords) {
      const documentId = insertedByNumber.get(record.documentNumber)
      if (!documentId) throw new Error('Не удалось определить номер сформированного документа.')
      resolvedDocumentIds.set(record.inputIndex, documentId)
    }
  }
  return resolvedDocumentIds
}

// Both generated and system document indexes keep their saved membership here.
export const getSavedDocumentCompositionPage = createServerFn({ method: 'GET' })
  .validator((data: { id: number; afterId: number }) => {
    if (!Number.isSafeInteger(data?.id) || data.id < 1 || !Number.isSafeInteger(data.afterId) || data.afterId < 0) {
      throw new Error('Некорректная ссылка на состав документа.')
    }
    return { id: data.id, afterId: data.afterId }
  })
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    const limit = 100
    const { findLineJournal, readLineJournalMembers } = await import('./line-welding-journals')
    const members = await requireDb().transaction(async tx => {
      const journal = await findLineJournal(tx, data.id)
      if (journal) return readLineJournalMembers(tx, journal, data.afterId, limit + 1)
      return tx.select({
        id: weldJoints.id,
        projectTitle: weldJoints.projectTitle,
        subtitleCode: weldJoints.subtitleCode,
        line: weldJoints.line,
        joint: weldJoints.joint,
      }).from(generatedDocumentWeldJoints)
        .innerJoin(weldJoints, eq(weldJoints.id, generatedDocumentWeldJoints.weldJointId))
        .where(and(eq(generatedDocumentWeldJoints.documentId, data.id), gt(generatedDocumentWeldJoints.weldJointId, data.afterId)))
        .orderBy(asc(generatedDocumentWeldJoints.weldJointId)).limit(limit + 1)
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
    return { members: members.slice(0, limit), next: members.length > limit ? members[limit - 1].id : null }
  })

export const getRemoteGeneratedDocumentRows = createServerFn({ method: 'GET' })
  .validator((data: { id: number }) => ({ id: requirePositiveId(data?.id, 'документа') }))
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    const rows = await loadRemoteGeneratedDocumentRows(data.id)
    if (rows.length <= 100) return rows
    // Large histories exceed the RPC object serializer's reference limit. Project
    // permissions before returning JSON, since middleware cannot inspect its body.
    const { requireIdentity } = await import('./access-context')
    const { redactOperationResult } = await import('./access-response')
    const visible = redactOperationResult(await requireIdentity(), 'generated-documents.ts', 'getRemoteGeneratedDocumentRows', rows)
    const { createDocumentRowsResponse } = await import('@/lib/generated-document-row-stream')
    return createDocumentRowsResponse(visible)
  })

export const loadRemoteGeneratedDocumentRows = createServerOnlyFn(async (id: number): Promise<WeldRow[]> => {
  const { findLineJournal, readLineJournalRows } = await import('./line-welding-journals')
  return requireDb().transaction(async (db) => {
    const rows = await db
      .select({ weld: weldJoints, type: generatedDocuments.type })
      .from(generatedDocumentWeldJoints)
      .innerJoin(
        generatedDocuments,
        and(
          eq(generatedDocuments.id, generatedDocumentWeldJoints.documentId),
          inArray(generatedDocuments.type, [...GENERATED_DOCUMENT_TYPES]),
        ),
      )
      .innerJoin(weldJoints, eq(weldJoints.id, generatedDocumentWeldJoints.weldJointId))
      .where(eq(generatedDocumentWeldJoints.documentId, id))
      .orderBy(asc(weldJoints.weldDate), asc(weldJoints.line), asc(weldJoints.joint))
    if (!rows.length) {
      const journal = await findLineJournal(db, id)
      if (journal) return readLineJournalRows(db, journal)
    }
    const otherSettings = await loadGeneratedDocumentOtherSettings(db)
    const currentRows = rows.map(({ weld }) => weld as unknown as WeldRow)
    // The first rows promised by the manual preview use natural line and
    // joint numbers. PostgreSQL's text collation can put F10 before F2.
    if (isManualGeneratedDocumentType(rows[0]?.type)) currentRows.sort(compareWeldingJournalRows)
    const rowsWithControls = await attachPreHeatTreatmentControlRelations(
      isSystemWdiMode(otherSettings)
        ? currentRows.map((row) => withSystemWdi(row, otherSettings))
        : currentRows,
      db,
    )
    return attachGeneratedDocumentFields(await attachPstoRepeatCycleRelations(rowsWithControls, db), db)
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
})

type DocumentDeletionTarget = { id: number; expectedUpdatedAt: string }

export const previewGeneratedDocumentDeletion = createServerFn({ method: 'POST' })
  .validator((data: { type: GeneratedDocumentType; ids: number[] }) => {
    if (!isManualGeneratedDocumentType(data?.type)) throw new Error('Неизвестный тип документа.')
    assertManualGeneration(data.type)
    if (!Array.isArray(data.ids) || !data.ids.length || data.ids.some(id => !isDocumentHistoryId(id, 'generated'))) {
      throw new Error('Некорректный выбор документов.')
    }
    return { type: data.type, ids: [...new Set(data.ids)] }
  })
  .handler(async ({ data }) => {
    await assertSecurityScope('delete')
    const rows = await requireDb().select({
      id: generatedDocuments.id, title: generatedDocuments.title, updatedAt: generatedDocuments.updatedAt,
    }).from(generatedDocuments).where(and(eq(generatedDocuments.type, data.type), buildNumberArrayMatch(generatedDocuments.id, data.ids)))
    return rows.map(({ id, title, updatedAt }) => ({ id, title, updatedAt: updatedAt.toISOString() }))
  })

export const deleteRemoteGeneratedDocument = createServerFn({ method: 'POST' })
  .validator((data: DocumentDeletionTarget | { targets: DocumentDeletionTarget[] }) => {
    const targets = data && 'targets' in data ? data.targets : [data]
    if (!Array.isArray(targets) || !targets.length) throw new Error('Для удаления не выбраны документы.')
    const normalized = targets.map(target => {
      if (!isDocumentHistoryId(target?.id, 'generated')) throw new Error('Некорректный ID документа.')
      return { id: target.id, expectedUpdatedAt: normalizeGeneratedDocumentTimestamp(target.expectedUpdatedAt) }
    })
    if (new Set(normalized.map(target => target.id)).size !== normalized.length) throw new Error('Документ выбран дважды.')
    return normalized
  })
  .handler(async ({ data }) => {
    await assertSecurityScope('delete')
    const expected = new Map(data.map(({ id, expectedUpdatedAt }) => [id, expectedUpdatedAt]))
    const ids = [...expected.keys()]
    const documentScope = and(buildNumberArrayMatch(generatedDocuments.id, ids),
      inArray(generatedDocuments.type, [...MANUAL_GENERATED_DOCUMENT_TYPES]))
    const missing = 'Документ больше не существует. Обновите историю документов.'
    await requireDb().transaction(async tx => {
      const references = await tx.select({ type: generatedDocuments.type }).from(generatedDocuments).where(documentScope)
      if (references.length !== ids.length) throw new Error(missing)
      const type = requireGeneratedDocumentType(references[0].type)
      assertManualGeneration(type)
      if (references.some(row => row.type !== type)) throw new Error('Выберите документы одного типа.')
      await lockGeneratedDocumentNumberCounter(tx, type)

      const assignmentScope = buildNumberArrayMatch(generatedDocumentWeldJoints.documentId, ids)
      const loadAssignedRows = () => tx.selectDistinct({ id: generatedDocumentWeldJoints.weldJointId })
        .from(generatedDocumentWeldJoints).where(assignmentScope)
      const assigned = await loadAssignedRows()
      if (assigned.length) {
        await tx.select({ id: weldJoints.id }).from(weldJoints)
          .where(buildNumberArrayMatch(weldJoints.id, assigned.map(row => row.id))).orderBy(asc(weldJoints.id)).for('update')
      }
      const currentScope = and(buildNumberArrayMatch(generatedDocuments.id, ids), eq(generatedDocuments.type, type))
      const documents = await tx.select({ id: generatedDocuments.id, updatedAt: generatedDocuments.updatedAt })
        .from(generatedDocuments).where(currentScope).orderBy(asc(generatedDocuments.id)).for('update')
      if (documents.length !== ids.length) throw new Error(missing)
      if (documents.some(row => row.updatedAt.toISOString() !== expected.get(row.id))) {
        throw new Error('Документ уже изменен другим пользователем или в другом окне. Ничего не удалено. Обновите историю документов.')
      }
      const remainingAssignments = await loadAssignedRows()
      await tx.delete(generatedDocuments).where(currentScope)
      await touchWeldingProfile(tx, remainingAssignments.map(row => row.id))
    })
    return { ok: true }
  })

function assertManualGeneration(type: string) {
  if (type === 'weldingJournal') throw new Error('ЖСР ведётся автоматически по линиям. Используйте «Обновить» в разделе «Документы → ЖСР».')
}

function normalizeSaveGeneratedDocumentInput(data: SaveGeneratedDocumentInput): SaveGeneratedDocumentInput {
  const weldJointIds = [...new Set((data?.weldJointIds ?? []).map(Number).filter((id) => Number.isInteger(id) && id > 0))]
  if (weldJointIds.length === 0) throw new Error('Для документа не выбраны стыки.')
  if (!isManualGeneratedDocumentType(data?.type)) {
    throw new Error('Неизвестный тип документа.')
  }

  const fallbackTitle = getGeneratedDocumentProfile(data.type).label
  const title = String(data.title ?? '').trim()
  if (!title) throw new Error('Укажите название документа.')
  return {
    type: data.type,
    title,
    fileName: String(data.fileName ?? '').trim() || `${fallbackTitle}.xlsx`,
    mimeType: String(data.mimeType ?? '').trim(),
    weldJointIds,
    expectedVersions: (Array.isArray(data?.expectedVersions) ? data.expectedVersions : []).map((entry) => ({
      id: Number(entry?.id),
      version: String(entry?.version ?? '').trim(),
    })),
    periodFrom: normalizeDate(data.periodFrom),
    periodTo: normalizeDate(data.periodTo),
    rowCount: weldJointIds.length,
    wdiTotal: Number.isFinite(Number(data.wdiTotal)) ? Number(data.wdiTotal) : undefined,
  }
}

export function normalizeSaveGeneratedDocumentBatch(data: SaveGeneratedDocumentInput[]) {
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('Для формирования не переданы документы.')
  }

  const inputs = data.map(normalizeSaveGeneratedDocumentInput)
  const firstType = inputs[0].type
  if (inputs.some((input) => input.type !== firstType)) {
    throw new Error('За одну операцию можно сформировать документы только одного типа.')
  }

  const assignedWeldJointIds = new Set<number>()
  for (const input of inputs) {
    for (const weldJointId of input.weldJointIds) {
      if (assignedWeldJointIds.has(weldJointId)) {
        throw new Error(`Стык с ID ${weldJointId} одновременно попал в несколько документов.`)
      }
      assignedWeldJointIds.add(weldJointId)
    }
  }

  return inputs
}

function toRemoteGeneratedDocument(
  record: typeof generatedDocuments.$inferSelect & Partial<Pick<RemoteGeneratedDocument, 'projects' | 'subtitleCodes' | 'lines'>>,
): RemoteGeneratedDocument {
  return {
    id: record.id,
    type: record.type as GeneratedDocumentType,
    title: record.title,
    fileName: record.fileName,
    mimeType: record.mimeType,
    periodFrom: record.periodFrom ?? undefined,
    periodTo: record.periodTo ?? undefined,
    rowCount: record.rowCount,
    wdiTotal: record.wdiTotal ?? undefined,
    documentNumber: record.documentNumber ?? undefined,
    ...(isLayeredControlDocumentType(record.type)
      ? { stage: getLayeredControlStageLabel(record.type) }
      : {}),
    projects: record.projects ?? [],
    subtitleCodes: record.subtitleCodes ?? [],
    lines: record.lines ?? [],
    createdAt: record.createdAt.toISOString(),
    specialists: record.specialists,
    specialistsRevision: record.specialistsRevision,
    updatedAt: record.updatedAt.toISOString(),
  }
}

function toRemoteGeneratedDocumentHistoryRow(
  record: Record<string, unknown>,
): RemoteGeneratedDocument {
  const periodFrom = String(record.periodFrom ?? '').trim()
  const periodTo = String(record.periodTo ?? '').trim()
  const documentNumber = Number(record.documentNumber)
  return {
    id: Number(record.id),
    type: isGeneratedDocumentType(record.type) ? record.type : 'weldingJournal',
    title: String(record.title ?? ''),
    fileName: String(record.fileName ?? ''),
    mimeType: String(record.mimeType ?? ''),
    ...(periodFrom ? { periodFrom } : {}),
    ...(periodTo ? { periodTo } : {}),
    rowCount: Math.max(0, Number(record.rowCount) || 0),
    ...(typeof record.jointComposition === 'string' ? { jointComposition: record.jointComposition } : {}),
    wdiTotal: Number(record.wdiTotal) || 0,
    ...(Number.isInteger(documentNumber) && documentNumber > 0 ? { documentNumber } : {}),
    ...(isLayeredControlDocumentType(record.type)
      ? { stage: getLayeredControlStageLabel(record.type) }
      : {}),
    projects: normalizeDocumentHistoryStringArray(record.projects),
    subtitleCodes: normalizeDocumentHistoryStringArray(record.subtitleCodes),
    lines: normalizeDocumentHistoryStringArray(record.lines),
    createdAt: normalizeGeneratedDocumentTimestamp(record.createdAt),
    specialists: record.specialists as RemoteGeneratedDocument['specialists'],
    specialistsRevision: Number(record.specialistsRevision) || 0,
    documentVersion: String(record.documentVersion ?? ''),
    updatedAt: normalizeGeneratedDocumentTimestamp(record.updatedAt),
  }
}

function normalizeGeneratedDocumentTimestamp(value: unknown) {
  const date = new Date(value instanceof Date ? value.getTime() : String(value ?? ''))
  return Number.isFinite(date.getTime()) ? date.toISOString() : ''
}

function normalizeDocumentHistoryStringArray(value: unknown) {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : []
}

async function loadGeneratedDocumentOtherSettings(
  db: Pick<ReturnType<typeof requireDb>, 'select'>,
) {
  const [setting] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, PROJECT_SETTING_KEYS.other))
    .limit(1)
  if (!setting?.value) return DEFAULT_OTHER_SETTINGS
  try {
    return normalizeOtherSettings(JSON.parse(setting.value))
  } catch {
    return DEFAULT_OTHER_SETTINGS
  }
}

async function calculateGeneratedDocumentWdiTotals(
  db: Pick<ReturnType<typeof requireDb>, 'select'>,
  documentIds: number[],
  settings?: OtherSettings,
) {
  const uniqueDocumentIds = [...new Set(documentIds)].sort((left, right) => left - right)
  const totals = new Map(uniqueDocumentIds.map((documentId) => [documentId, 0]))
  if (uniqueDocumentIds.length === 0) return totals
  const otherSettings = settings ?? await loadGeneratedDocumentOtherSettings(db)
  const rows = await db
    .select({
      documentId: generatedDocumentWeldJoints.documentId,
      connectionType: weldJoints.connectionType,
      d1: weldJoints.d1,
      d2: weldJoints.d2,
      t1: weldJoints.t1,
      t2: weldJoints.t2,
      wdi: weldJoints.wdi,
    })
    .from(generatedDocumentWeldJoints)
    .innerJoin(weldJoints, eq(weldJoints.id, generatedDocumentWeldJoints.weldJointId))
    .where(buildNumberArrayMatch(generatedDocumentWeldJoints.documentId, uniqueDocumentIds))

  for (const row of rows) {
    totals.set(row.documentId, (totals.get(row.documentId) ?? 0) + (calculateWdi(row as WeldInput, otherSettings) ?? 0))
  }
  return totals
}

export async function refreshStaleGeneratedDocumentsInTransaction({
  tx,
  staleDocumentIds,
  documentUpdatedAtById,
  otherSettings,
  now,
}: {
  tx: GeneratedDocumentsTransaction
  staleDocumentIds: readonly number[]
  documentUpdatedAtById: ReadonlyMap<number, Date | null | undefined>
  otherSettings: OtherSettings
  now: Date
}) {
  const documentIds = [...new Set(staleDocumentIds)].sort((left, right) => left - right)
  if (documentIds.length === 0) return

  const summaries = await tx
    .select({
      documentId: generatedDocumentWeldJoints.documentId,
      total: count(),
      periodFrom: min(weldJoints.weldDate),
      periodTo: max(weldJoints.weldDate),
    })
    .from(generatedDocumentWeldJoints)
    .innerJoin(weldJoints, eq(weldJoints.id, generatedDocumentWeldJoints.weldJointId))
    .where(buildNumberArrayMatch(generatedDocumentWeldJoints.documentId, documentIds))
    .groupBy(generatedDocumentWeldJoints.documentId)
  const summariesById = new Map(summaries.map((summary) => [summary.documentId, summary]))
  const emptyDocumentIds = documentIds.filter((documentId) => !summariesById.has(documentId))
  const populatedDocumentIds = documentIds.filter((documentId) => summariesById.has(documentId))
  const currentWdiTotals = await calculateGeneratedDocumentWdiTotals(
    tx,
    populatedDocumentIds,
    otherSettings,
  )

  if (emptyDocumentIds.length > 0) {
    await tx
      .delete(generatedDocuments)
      .where(buildNumberArrayMatch(generatedDocuments.id, emptyDocumentIds))
  }
  if (populatedDocumentIds.length === 0) return

  const populatedSummaries = populatedDocumentIds.map((documentId) => {
    const summary = summariesById.get(documentId)!
    const previousUpdatedAt = documentUpdatedAtById.get(documentId)
    return {
      documentId,
      summary,
      updatedAt: previousUpdatedAt
        ? getNextTimestampVersion(previousUpdatedAt, now)
        : now,
    }
  })
  await auditSql(tx, [{ table: generatedDocuments, where: sql`${generatedDocuments.id} = any(${sql.param(populatedDocumentIds)}::integer[])` }], () => tx.execute(sql`
    update "generated_documents" as document
    set
      "row_count" = refreshed.row_count,
      "period_from" = refreshed.period_from,
      "period_to" = refreshed.period_to,
      "wdi_total" = refreshed.wdi_total,
      "updated_at" = refreshed.updated_at
    from unnest(
      ${sql.param(populatedSummaries.map(({ documentId }) => documentId))}::integer[],
      ${sql.param(populatedSummaries.map(({ summary }) => Number(summary.total)))}::integer[],
      ${sql.param(populatedSummaries.map(({ summary }) => summary.periodFrom))}::date[],
      ${sql.param(populatedSummaries.map(({ summary }) => summary.periodTo))}::date[],
      ${sql.param(populatedSummaries.map(({ documentId }) => currentWdiTotals.get(documentId) ?? 0))}::numeric[],
      ${sql.param(populatedSummaries.map(({ updatedAt }) => updatedAt.toISOString()))}::timestamptz[]
    ) as refreshed(id, row_count, period_from, period_to, wdi_total, updated_at)
    where document."id" = refreshed.id
  `))
}

async function touchWeldingProfile(
  db: Pick<GeneratedDocumentsTransaction, 'execute'>,
  weldJointIds: number[],
  now = new Date(),
) {
  const uniqueIds = [...new Set(weldJointIds)]
  if (uniqueIds.length === 0) return
  // Document and membership writes above already verify the actor and record the
  // audit trail. These two technical timestamps contribute no business fields.
  await db.execute(sql`update ${weldJoints}
    set welding_updated_at = ${now.toISOString()}, updated_at = ${now.toISOString()}
    where ${buildNumberArrayMatch(weldJoints.id, uniqueIds)}`)
}

function requireGeneratedDocumentType(value: unknown): GeneratedDocumentType {
  if (isGeneratedDocumentType(value)) return value
  throw new Error('Неизвестный тип документа.')
}

function normalizeDate(value: unknown) {
  const date = String(value ?? '').trim()
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined
}

function requirePositiveId(value: unknown, label: string) {
  const id = Math.floor(Number(value) || 0)
  if (id <= 0) throw new Error(`Не передан ID ${label}.`)
  return id
}
