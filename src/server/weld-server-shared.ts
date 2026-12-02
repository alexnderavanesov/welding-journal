// This module is intentionally domain-scoped. Keep cross-domain rules in weld-server-shared.

import { closureDimension, closureFieldKeys } from '@/lib/work-closure-columns'
import { readClosureColumnFilters } from '@/lib/work-closures'
import { workClosureWhere } from './work-closure-query'
import { requireDb } from '@/db'
import { buildNormalizedLnkResultText } from './lnk-system-order-sql'
import { isLayeredControlCompositeFieldKey, LAYERED_CONTROL_WAITING_LABEL } from '@/lib/layered-control-documents'
import {
appSettings,
dispatcherBackgroundRowTasks,
dispatcherRowTasks,
duplicateControls,
generatedDocuments,
generatedDocumentWeldJoints,
weldJoints
} from '@/db/schema'
import {
CONTROL_ASSIGNMENT_FIELD_KEYS,
CONTROL_ENABLED_NORMALIZED_STORAGE_VALUES,
getControlAvailabilityFilterAliases
} from '@/lib/control-availability-values'
import {
DISPATCHER_TASK_FILTER_KEY,
parseDispatcherTaskServerFilter
} from '@/lib/dispatcher-task-row-codes'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { DuplicateControlRecord } from '@/lib/duplicate-control-types'
import {
DEFAULT_OTHER_SETTINGS,
normalizeOtherSettings,
type OtherSettings
} from '@/lib/other-settings'
import { PROJECT_SETTING_KEYS } from '@/lib/project-settings-remote'
import {
getJointChainFilterPattern,
JOINT_CHAIN_FILTER_KEY,
parseJointChainFilter,
parsePercentageLineStampFilter,
parseRowIdListFilter,
PERCENTAGE_LINE_STAMP_FILTER_KEY,
ROW_ID_LIST_FILTER_KEY
} from '@/lib/report-hidden-filters'
import { isSystemWdiMode,withSystemWdi } from '@/lib/wdi'
import { parseWeldColumnChoiceFilter } from '@/lib/weld-column-choice-filter'
import {
FIELD_BY_KEY,
type WeldFieldKey,
type WeldInput
} from '@/lib/weld-fields'
import {
type WeldFilters,
type WeldImportScopeRequest
} from '@/server/weld-contracts'
import { Column,and,asc,eq,exists,getTableColumns,ilike,inArray,notExists,or,sql,type SQL,type SQLWrapper } from 'drizzle-orm'
import { buildNumberArrayMatch, getControlMethodFilterColumnKey } from '@/server/weld-request-utils'
import { buildNormalizedControlAvailabilityWhere } from './control-availability-sql'
import { buildLineWeldingJournalColumnWhere } from './line-welding-journal-membership'

export const filterKeys = [
  'projectTitle',
  'line',
  'groupName',
  'category',
  'pstoRequired',
  'weldingMethod',
  'materialGroup',
  'officiality',
  'finalStatus',
] as const

export const GENERATED_DOCUMENT_FIELD_TYPES = {
  jsrDocument: 'weldingJournal',
  checklistDocument: 'checklist',
  zniDocument: 'zni',
  custom1Document: 'custom1',
  custom2Document: 'custom2',
  layeredVikEdgesDocument: 'layeredVikEdges',
  layeredVikLayersDocument: 'layeredVikLayers',
  layeredPvkEdgesDocument: 'layeredPvkEdges',
  layeredPvkLayersDocument: 'layeredPvkLayers',
  layeredVikDocuments: ['layeredVikEdges', 'layeredVikLayers'],
  layeredPvkDocuments: ['layeredPvkEdges', 'layeredPvkLayers'],
} as const satisfies Partial<Record<WeldFieldKey, string | readonly string[]>>

export const WELDING_JOURNAL_ORDER_BY = [
  sql`${weldJoints.createdAt} desc nulls last`,
  sql`${weldJoints.weldDate} desc nulls last`,
  asc(weldJoints.line),
  asc(weldJoints.joint),
]

export const WELD_TABLE_COLUMNS = getTableColumns(weldJoints)

const { updatedAt: OMITTED_UPDATED_AT_COLUMN, ...WELD_TABLE_SELECT_COLUMNS } = WELD_TABLE_COLUMNS

export const WELD_ROW_VERSION_SELECT = sql<string>`${weldJoints}.xmin::text`.as('row_version')
export const WELD_EFFECTIVE_OFFICIALITY = sql<string | null>`${weldJoints.officiality}`

export const WELD_TABLE_SELECT = {
  ...WELD_TABLE_SELECT_COLUMNS,
  officiality: WELD_EFFECTIVE_OFFICIALITY.as('officiality'),
  rowVersion: WELD_ROW_VERSION_SELECT,
}

export const WELD_TABLE_RETURNING = {
  ...WELD_TABLE_COLUMNS,
  officiality: WELD_EFFECTIVE_OFFICIALITY.as('officiality'),
  rowVersion: WELD_ROW_VERSION_SELECT,
}

void OMITTED_UPDATED_AT_COLUMN

export async function loadServerOtherSettings(db: Pick<ReturnType<typeof requireDb>, 'select'> = requireDb()) {
  const [storedSettings] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, PROJECT_SETTING_KEYS.other))
    .limit(1)
  if (!storedSettings) return DEFAULT_OTHER_SETTINGS

  try {
    return normalizeOtherSettings(JSON.parse(storedSettings.value))
  } catch {
    return DEFAULT_OTHER_SETTINGS
  }
}

export function applyCurrentSystemWdi<Row extends WeldInput>(rows: Row[], settings: OtherSettings): Row[] {
  return isSystemWdiMode(settings) ? rows.map((row) => withSystemWdi(row, settings)) : rows
}

export function buildWhere(filters: WeldFilters & { columnFilters?: Record<string, string> }) {
  const clauses: SQL[] = []

  addBaseFilterClauses(clauses, filters)
  addColumnFilterClauses(clauses, filters.columnFilters ?? {})

  return clauses.length ? and(...clauses) : sql`true`
}

export function addBaseFilterClauses(clauses: SQL[], filters: WeldFilters) {

  if (filters.search?.trim()) {
    const search = `%${filters.search.trim()}%`
    const searchClause = or(
      ilike(weldJoints.projectTitle, search),
      ilike(weldJoints.subtitleCode, search),
      ilike(weldJoints.joint, search),
      ilike(weldJoints.line, search),
      ilike(weldJoints.isometry, search),
      ilike(weldJoints.spool, search),
      ilike(weldJoints.element1, search),
      ilike(weldJoints.element2, search),
      ilike(weldJoints.material1, search),
      ilike(weldJoints.material2, search),
      ilike(weldJoints.materialUniqueNumber1, search),
      ilike(weldJoints.materialUniqueNumber2, search),
      ilike(weldJoints.materialFullName1, search),
      ilike(weldJoints.materialFullName2, search),
      ilike(weldJoints.materialNormativeDocument1, search),
      ilike(weldJoints.materialNormativeDocument2, search),
      ilike(weldJoints.materialCertificateNumber1, search),
      ilike(weldJoints.materialCertificateNumber2, search),
      ilike(weldJoints.technologyCardNumber, search),
      ilike(weldJoints.weldingElectrodes, search),
      ilike(weldJoints.weldingElectrodesCertificateNumber, search),
      ilike(weldJoints.fillerWire, search),
      ilike(weldJoints.fillerWireCertificateNumber, search),
      ilike(weldJoints.shieldingGas, search),
      ilike(weldJoints.shieldingGasCertificateNumber, search),
      ilike(weldJoints.responsible, search),
    )
    if (searchClause) clauses.push(searchClause)
  }

  for (const key of filterKeys) {
    const value = filters[key]
    const column = getWeldColumn(key)
    if (!value || !column) continue
    clauses.push(
      key === 'pstoRequired'
        ? buildControlAvailabilityColumnWhere(column, [value])
        : sql`${column} = ${value}`,
    )
  }

  const controlColumnKey = getControlMethodFilterColumnKey(filters.controlMethod)
  if (controlColumnKey) {
    const column = weldJoints[controlColumnKey]
    clauses.push(buildControlAvailabilityColumnWhere(column, ['да', 'дополнительный']))
  }
}

export function addColumnFilterClauses(clauses: SQL[], columnFilters: Record<string, string>) {
  if (closureFieldKeys.some(key => columnFilters[key]?.trim())) clauses.push(workClosureWhere(readClosureColumnFilters(columnFilters)))
  for (const [key, value] of Object.entries(columnFilters)) {
    const query = value.trim()
    if (!query) continue

    if (closureDimension(key)) continue
    if (key === ROW_ID_LIST_FILTER_KEY) {
      const filter = parseRowIdListFilter(query)
      if (filter) clauses.push(buildRowIdListWhere(filter))
      continue
    }

    if (key === JOINT_CHAIN_FILTER_KEY) {
      const filter = parseJointChainFilter(query)
      if (filter) clauses.push(buildJointChainWhere(filter))
      continue
    }

    if (key === DISPATCHER_TASK_FILTER_KEY) {
      const filter = parseDispatcherTaskServerFilter(query)
      if (filter) clauses.push(buildDispatcherTaskWhere(filter))
      continue
    }

    if (key === PERCENTAGE_LINE_STAMP_FILTER_KEY) {
      const filter = parsePercentageLineStampFilter(query)
      if (filter) clauses.push(buildPercentageLineStampWhere(filter))
      continue
    }

    if (!FIELD_BY_KEY.has(key as WeldFieldKey)) continue
    const generatedDocumentType = GENERATED_DOCUMENT_FIELD_TYPES[key as keyof typeof GENERATED_DOCUMENT_FIELD_TYPES]
    if (generatedDocumentType) {
      clauses.push(buildGeneratedDocumentColumnWhere(query, generatedDocumentType, key))
      continue
    }
    if (key === 'finalStatus') {
      clauses.push(buildFinalStatusColumnWhere(query))
      continue
    }
    if (key === 'weldDate') {
      clauses.push(buildWeldDateColumnWhere(query))
      continue
    }
    const column = getWeldColumn(key as WeldFieldKey)
    if (!column) continue

    const choiceFilter = parseWeldColumnChoiceFilter(query)
    if (choiceFilter?.kind === 'values') {
      clauses.push(
        CONTROL_ASSIGNMENT_FIELD_KEYS.has(key)
          ? buildControlAvailabilityColumnWhere(column, choiceFilter.values)
          : buildColumnChoiceWhere(column, choiceFilter.values),
      )
      continue
    }

    if (query.startsWith('=')) {
      const exactValue = query.slice(1).trim().replace(/^["']|["']$/g, '')
      clauses.push(
        CONTROL_ASSIGNMENT_FIELD_KEYS.has(key)
          ? buildControlAvailabilityColumnWhere(column, [exactValue])
          : buildColumnTextEqualsWhere(column, exactValue),
      )
      continue
    }

    clauses.push(buildColumnTextContainsWhere(column, query))
  }
}

export function buildGeneratedDocumentMissingValue(fieldKey?: string) {
  if (!isLayeredControlCompositeFieldKey(fieldKey)) return sql<string>`''::text`
  // Same completed-result aliases as normalizeResultStatus/isCompletedLineProgramResult.
  // Only the joint's own primary PVK can end this wait, not pre-TO or duplicate results.
  return sql<string>`case when ${weldJoints.layeredControlAssigned} is true
    and ${buildNormalizedLnkResultText(weldJoints.pvkResult)} not in
      ('годен', 'ремонт', 'вырез', 'да', 'проведено', 'годен (отменен)', 'проведено (отменен)')
    then ${LAYERED_CONTROL_WAITING_LABEL} else '' end`
}

export function buildGeneratedDocumentColumnWhere(
  query: string,
  documentType: string | readonly string[],
  fieldKey?: string,
) {
  if (documentType === 'weldingJournal') return buildLineWeldingJournalColumnWhere(query)
  const documentTypes = Array.isArray(documentType) ? [...documentType] : [documentType]
  const typeWhere = documentTypes.length === 1
    ? eq(generatedDocuments.type, documentTypes[0])
    : inArray(generatedDocuments.type, documentTypes)
  const titleMatch = (value: string) =>
    sql`exists (
      select 1
      from ${generatedDocumentWeldJoints}
      inner join ${generatedDocuments}
        on ${generatedDocuments.id} = ${generatedDocumentWeldJoints.documentId}
      where ${generatedDocumentWeldJoints.weldJointId} = ${weldJoints.id}
        and ${typeWhere}
        and lower(trim(coalesce(${generatedDocuments.title}, ''))) = lower(trim(${value}))
    )`
  const withoutDocument = sql`not exists (
    select 1
    from ${generatedDocumentWeldJoints}
    inner join ${generatedDocuments}
      on ${generatedDocuments.id} = ${generatedDocumentWeldJoints.documentId}
    where ${generatedDocumentWeldJoints.weldJointId} = ${weldJoints.id}
      and ${typeWhere}
  )`
  const missingValue = buildGeneratedDocumentMissingValue(fieldKey)
  const missingMatch = (value: string) => and(withoutDocument,
    sql`lower(trim(${missingValue})) = lower(trim(${value}))`)!
  const exactMatch = (value: string) => {
    if (!isLayeredControlCompositeFieldKey(fieldKey)) return value ? titleMatch(value) : withoutDocument
    if (!value) return missingMatch('')
    return value.toLowerCase() === LAYERED_CONTROL_WAITING_LABEL.toLowerCase()
      ? or(titleMatch(value), missingMatch(value))!
      : titleMatch(value)
  }
  const choiceFilter = parseWeldColumnChoiceFilter(query)
  if (choiceFilter?.kind === 'values') {
    const values = [...new Set(choiceFilter.values.map((value) => String(value ?? '').trim()))]
    const choices = values.map(exactMatch)
    return choices.length > 0 ? or(...choices) ?? sql`false` : sql`false`
  }
  if (query.startsWith('=')) {
    const value = query.slice(1).trim().replace(/^["']|["']$/g, '')
    return exactMatch(value)
  }
  const matchingDocument = sql`exists (
    select 1
    from ${generatedDocumentWeldJoints}
    inner join ${generatedDocuments}
      on ${generatedDocuments.id} = ${generatedDocumentWeldJoints.documentId}
    where ${generatedDocumentWeldJoints.weldJointId} = ${weldJoints.id}
      and ${typeWhere}
      and coalesce(${generatedDocuments.title}, '') ilike ${`%${query}%`}
  )`
  return isLayeredControlCompositeFieldKey(fieldKey)
    ? or(matchingDocument, and(withoutDocument, sql`${missingValue} ilike ${`%${query}%`}`))!
    : matchingDocument
}

export function getWeldColumn(fieldKey: WeldFieldKey) {
  if (fieldKey === 'officiality') return WELD_EFFECTIVE_OFFICIALITY
  if (fieldKey === 'preHeatTreatmentRequired') return sql<string>`case
    when ${weldJoints.preHeatTreatmentRequired} is true then 'да'
    when ${buildNormalizedControlAvailabilityWhere(weldJoints.pstoRequired, CONTROL_ENABLED_NORMALIZED_STORAGE_VALUES)} then ''
    else '—' end`
  return WELD_TABLE_COLUMNS[fieldKey as keyof typeof WELD_TABLE_COLUMNS]
}

export function getWeldColumnFilterExpression(fieldKey: WeldFieldKey) {
  if (fieldKey !== 'finalStatus') return getWeldColumn(fieldKey)

  const rejectedDuplicateMethods = sql<string>`(
    select string_agg(
      distinct trim(${duplicateControls.method}),
      ', ' order by trim(${duplicateControls.method})
    )
    from ${duplicateControls}
    where ${duplicateControls.weldJointId} = ${weldJoints.id}
      and ${duplicateControls.result} in ('ремонт', 'вырез')
      and trim(${duplicateControls.method}) <> ''
  )`

  return sql<string>`case
    when lower(trim(coalesce(${weldJoints.finalStatus}, ''))) = 'не годен по дублю'
      then concat(
        coalesce(${weldJoints.finalStatus}, ''),
        nullif(concat(' (', ${rejectedDuplicateMethods}, ')'), ' ()')
      )
    else coalesce(${weldJoints.finalStatus}, '')
  end`
}

export function buildFinalStatusColumnWhere(query: string) {
  const choiceFilter = parseWeldColumnChoiceFilter(query)
  if (choiceFilter?.kind === 'values') {
    return or(...choiceFilter.values.map(buildFinalStatusChoiceWhere)) ?? sql`false`
  }
  if (query.startsWith('=')) {
    return buildFinalStatusChoiceWhere(query.slice(1).trim().replace(/^["']|["']$/g, ''))
  }
  // The displayed duplicate rejection only appends its methods to this text.
  // Any literal fragment already inside it (notably «годен» / «не годен»)
  // matches exactly the same rows before that suffix is calculated. Other
  // fragments, including method names and LIKE metacharacters, keep the full
  // expression so hidden/legacy duplicate facts remain searchable.
  if (query && 'не годен по дублю'.includes(query.toLowerCase())) {
    return sql`coalesce(${weldJoints.finalStatus}::text, '') ilike ${`%${query}%`}`
  }
  return sql`coalesce(${getWeldColumnFilterExpression('finalStatus')}::text, '') ilike ${`%${query}%`}`
}

export function buildFinalStatusChoiceWhere(value: string) {
  const match = String(value ?? '').trim().match(/^не годен по дублю\s*\((.+)\)$/i)
  if (!match) return buildColumnTextEqualsWhere(weldJoints.finalStatus, value)

  const methods = Array.from(
    new Set(
      match[1]
        .split(',')
        .map((method) => method.trim())
        .filter(Boolean),
    ),
  ).sort((left, right) => left.localeCompare(right, 'ru', { numeric: true, sensitivity: 'base' }))
  if (methods.length === 0) return sql`false`
  const expectedMethods = methods.join(', ')

  return (
    and(
      buildColumnTextEqualsWhere(weldJoints.finalStatus, 'не годен по дублю'),
      sql`${weldJoints.id} in (
        select ${duplicateControls.weldJointId}
        from ${duplicateControls}
        where ${duplicateControls.result} in ('ремонт', 'вырез')
          and trim(${duplicateControls.method}) <> ''
        group by ${duplicateControls.weldJointId}
        having lower(string_agg(
          distinct trim(${duplicateControls.method}),
          ', ' order by trim(${duplicateControls.method})
        )) = lower(${expectedMethods})
      )`,
    ) ?? sql`false`
  )
}

export function buildColumnChoiceWhere(column: SQLWrapper, values: readonly string[]) {
  const normalizedValues = [...new Set(values.map((value) => String(value ?? '').trim()))]
  if (normalizedValues.length === 0) return sql`false`
  // Normalize the column once per row, not once per checked value. Keep both
  // sides' existing PostgreSQL normalization (including its locale), and let
  // PostgreSQL fold the parameter-only array for efficient membership checks.
  const choices = normalizedValues.map(value => sql`lower(trim(${value}))`)
  return sql`lower(trim(coalesce(${column}::text, ''))) = any(array[${sql.join(choices, sql`, `)}]::text[])`
}

export function buildControlAvailabilityColumnWhere(column: SQLWrapper, values: readonly string[]) {
  const aliases = [...new Set(values.flatMap((value) => getControlAvailabilityFilterAliases(value)))]
  return buildColumnChoiceWhere(column, aliases)
}

export function buildColumnTextEqualsWhere(column: SQLWrapper, value: string) {
  return sql`lower(trim(coalesce(${column}::text, ''))) = lower(trim(${value}))`
}

/** Expose physical text-column statistics for ordinary literal fragments.
 * Wrapping both columns of a broad combined filter in coalesce can make the
 * planner expect one row and repeatedly scan whole joined tables. A nonempty
 * literal cannot match the old empty-string substitute; the explicit null
 * guard also preserves FALSE (rather than UNKNOWN) for boolean consumers.
 * Computed expressions and LIKE patterns retain their exact original SQL.
 */
export function buildColumnTextContainsWhere(column: SQLWrapper, query: string): SQL {
  if (column instanceof Column && column.columnType === 'PgText' && query.length > 0 && !/[%_\\]/.test(query)) {
    return sql`(${column} is not null and ${column}::text ilike ${`%${query}%`})`
  }
  return sql`coalesce(${column}::text, '') ilike ${`%${query}%`}`
}

/** Both the journal and the LNK/PSTO source-filter loops use this physical field. */
export function buildWeldDateColumnWhere(query: string): SQL {
  const choice = parseWeldColumnChoiceFilter(query)
  if (choice?.kind === 'values') return buildWeldDateChoiceWhere(
    choice.values, buildColumnChoiceWhere(weldJoints.weldDate, choice.values),
  )
  if (query.startsWith('=')) {
    const exactValue = query.slice(1).trim().replace(/^["']|["']$/g, '')
    return buildWeldDateChoiceWhere([exactValue], buildColumnTextEqualsWhere(weldJoints.weldDate, exactValue))
  }
  return sql`coalesce(${weldJoints.weldDate}::text, '') ilike ${`%${query}%`}`
}

/** Canonical ISO choices can use the native date index. Rechecking the same
 * dates as text under ISO double-counts selectivity and can make a broad
 * natural-order page scan/sort every match instead of reading its first rows.
 * Keep the exact text recheck for other session DateStyles, and the original
 * predicate for noncanonical choices. Virtual dates and fragments stay separate. */
function buildWeldDateChoiceWhere(values: readonly string[], textMatch: SQL): SQL {
  // Choice decoding has already applied JS.trim. Legacy quoted exact values
  // retain inner Unicode whitespace; PostgreSQL trim removes ASCII spaces only.
  const normalized = [...new Set(values.map(value => value.replace(/^ +| +$/g, '')))]
  if (!normalized.length || !normalized.every(value => !value || isCanonicalWeldDate(value))) return textMatch
  const dates = normalized.filter(Boolean)
  // NULL must remain FALSE for a nonempty choice, including beneath NOT/OR.
  const nativeMatch = or(dates.length ? sql`(${weldJoints.weldDate} is not null and ${weldJoints.weldDate} = any(${sql.param(dates)}::date[]))` : undefined,
    normalized.includes('') ? sql`${weldJoints.weldDate} is null` : undefined)
  return and(nativeMatch, sql`case when split_part(current_setting('DateStyle'), ',', 1) = 'ISO' then true else ${textMatch} end`)!
}

function isCanonicalWeldDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1) return false
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
}

export function buildRowIdListWhere(filter: NonNullable<ReturnType<typeof parseRowIdListFilter>>) {
  if (filter.rowIds.length === 0) return filter.mode === 'exclude' ? sql`true` : sql`false`
  const included = buildNumberArrayMatch(weldJoints.id, filter.rowIds)
  return filter.mode === 'exclude' ? sql`not (${included})` : included
}

export function buildJointChainWhere(filter: NonNullable<ReturnType<typeof parseJointChainFilter>>) {
  const pattern = getJointChainFilterPattern(filter)
  return sql`regexp_replace(coalesce(${weldJoints.joint}::text, ''), '\\s+', '', 'g') ~* ${pattern}`
}

export function buildDispatcherTaskWhere(filter: NonNullable<ReturnType<typeof parseDispatcherTaskServerFilter>>) {
  if (filter.mode === 'all') return sql`true`

  if (filter.mode === 'codes' && filter.codes.length === 0) return sql`false`
  const activeTaskClauses: SQL[] = [eq(dispatcherRowTasks.weldJointId, weldJoints.id)]
  const backgroundTaskClauses: SQL[] = [eq(dispatcherBackgroundRowTasks.weldJointId, weldJoints.id)]
  if (filter.mode === 'codes') {
    activeTaskClauses.push(inArray(dispatcherRowTasks.code, filter.codes))
    backgroundTaskClauses.push(inArray(dispatcherBackgroundRowTasks.code, filter.codes))
  }
  const matchingActiveTask = requireDb()
    .select({ value: sql`1` })
    .from(dispatcherRowTasks)
    .where(and(...activeTaskClauses))
  const matchingBackgroundTask = requireDb()
    .select({ value: sql`1` })
    .from(dispatcherBackgroundRowTasks)
    .where(and(...backgroundTaskClauses))

  return filter.mode === 'without'
    ? and(notExists(matchingActiveTask), notExists(matchingBackgroundTask)) ?? sql`false`
    : or(exists(matchingActiveTask), exists(matchingBackgroundTask)) ?? sql`false`
}

export function normalizedTextEquals(column: SQLWrapper, value: unknown) {
  const normalizedValue = String(value ?? '').replace(/\s+/g, '').trim().toLowerCase()
  return sql`lower(regexp_replace(coalesce(${column}::text, ''), '\\s+', '', 'g')) = ${normalizedValue}`
}

export function getColumnFilterOptionFilters(columnFilters: Record<string, string>, fieldKey: WeldFieldKey) {
  const filters = { ...columnFilters }
  delete filters[fieldKey]
  return filters
}

export function hasDispatcherTaskServerFilter(columnFilters: Record<string, string>) {
  return Boolean(parseDispatcherTaskServerFilter(columnFilters[DISPATCHER_TASK_FILTER_KEY]))
}

export function buildPercentageLineStampWhere(filter: NonNullable<ReturnType<typeof parsePercentageLineStampFilter>>) {
  const stamp = filter.stamp.trim()
  return and(
    buildColumnTextEqualsWhere(weldJoints.projectTitle as unknown as SQL, filter.projectTitle),
    buildColumnTextEqualsWhere(weldJoints.subtitleCode as unknown as SQL, filter.subtitleCode),
    buildColumnTextEqualsWhere(weldJoints.line as unknown as SQL, filter.line),
    or(
      eq(weldJoints.stamp1K, stamp),
      eq(weldJoints.stamp1Z, stamp),
    ) ?? sql`false`,
  ) ?? sql`false`
}
