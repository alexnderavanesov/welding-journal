import { createServerFn } from '@tanstack/react-start'
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, sql, type SQL } from 'drizzle-orm'
import { requireDb } from '@/db'
import {
  appSettings,
  duplicateControls,
  preHeatTreatmentControls,
  pstoRepeatCycles,
  welderStamps,
  weldJoints,
} from '@/db/schema'
import type { DuplicateControlRecord } from '@/lib/duplicate-control-types'
import type { WeldRow } from '@/lib/dispatcher-types'
import { PROJECT_SETTING_KEYS } from '@/lib/project-settings-remote'
import {
  buildStatisticsServerResult,
  getStatisticsFilterOptions,
  normalizeStatisticsFilterValue,
  normalizeStatisticsSelection,
  selectStatisticsControlRows,
  summarizeStatisticsControlRows,
  isCompletedProductionRow,
  type StatisticsServerRequest,
  type StatisticsServerResult,
} from '@/lib/statistics-server-summary'
import {
  DEFAULT_SYSTEM_INDEX_SETTINGS,
  normalizeSystemIndexSettings,
} from '@/lib/system-index-settings'
import { createStatisticsSummaryAccumulator } from '@/lib/statistics-summary-merge'
import { parseDateLikeToIso } from '@/lib/date-format'
import { createWelderStatisticsAccumulator } from '@/lib/welder-statistics-summary'
import { buildWeldingDynamics } from '@/lib/welding-dynamics'
import { summarizePhysicalLineRows } from '@/lib/line-summary'
import { isUnofficialJoint } from '@/lib/joint-display'
import { buildFinalStatusRowsContext } from '@/lib/weld-status'
import { DEFAULT_OTHER_SETTINGS, normalizeOtherSettings, type OtherSettings } from '@/lib/other-settings'
import { prepareReportControlRowsInPlace } from '@/lib/use-report-rows'
import { prepareStatisticsHeatTreatmentRowsInPlace } from '@/lib/statistics-psto-cycle'
import { normalizeControlProcessSettings } from '@/lib/control-process-settings'
import { buildDerivedCalculationCacheKey } from '@/lib/derived-calculation-cache-key'
import { getOrComputeDerivedCalculation } from '@/server/derived-calculation-cache'
import { assertSecurityScope } from '@/server/security-functions'
import { WELD_EFFECTIVE_OFFICIALITY } from '@/server/weld-server-shared'
import { attachProgramChainStates } from '@/server/line-program-chain-state'
import { isSystemWdiMode, withSystemWdi } from '@/lib/wdi'
import { packStatisticsResult, STATISTICS_TRANSPORT, type StatisticsRpcRequest } from '@/lib/statistics-result-payload'
import { buildNumberArrayMatch, buildTextArrayMatch } from './weld-request-utils'
import { supportConnectionTypeWhere } from './connection-type-sql'
import { readLineSchemeStatisticsVersion, readLineSummarySchemes } from './line-summary-schemes'
import { STATISTICS_CACHE_NAMESPACE } from '@/lib/statistics-result-version'

const STATISTICS_STATUS_ROW_SELECT = {
  id: weldJoints.id,
  revisionActuality: weldJoints.revisionActuality,
  weldDate: weldJoints.weldDate,
  projectTitle: weldJoints.projectTitle,
  subtitleCode: weldJoints.subtitleCode,
  line: weldJoints.line,
  joint: weldJoints.joint,
  officiality: WELD_EFFECTIVE_OFFICIALITY,
  wdi: weldJoints.wdi,
  connectionType: weldJoints.connectionType,
  weldLength: weldJoints.weldLength,
  d1: weldJoints.d1,
  d2: weldJoints.d2,
  t1: weldJoints.t1,
  t2: weldJoints.t2,
  hasVik: weldJoints.hasVik,
  hasRk: weldJoints.hasRk,
  hasPvk: weldJoints.hasPvk,
  hasUzk: weldJoints.hasUzk,
  hasTvmt: weldJoints.hasTvmt,
  layeredControlAssigned: weldJoints.layeredControlAssigned,
  pvkControlPercent: weldJoints.pvkControlPercent,
  preHeatTreatmentRequired: weldJoints.preHeatTreatmentRequired, pstoRequired: weldJoints.pstoRequired,
  pstoRequest: weldJoints.pstoRequest,
  pstoRequestDate: weldJoints.pstoRequestDate,
  pstoResult: weldJoints.pstoResult,
  pstoDate: weldJoints.pstoDate,
  vikRequest: weldJoints.vikRequest,
  vikRequestDate: weldJoints.vikRequestDate,
  rkRequest: weldJoints.rkRequest,
  rkRequestDate: weldJoints.rkRequestDate,
  pvkRequest: weldJoints.pvkRequest,
  pvkRequestDate: weldJoints.pvkRequestDate,
  uzkRequest: weldJoints.uzkRequest,
  uzkRequestDate: weldJoints.uzkRequestDate,
  tvmtRequest: weldJoints.tvmtRequest,
  tvmtRequestDate: weldJoints.tvmtRequestDate,
  vikResult: weldJoints.vikResult,
  rkResult: weldJoints.rkResult,
  pvkResult: weldJoints.pvkResult,
  uzkResult: weldJoints.uzkResult,
  tvmtResult: weldJoints.tvmtResult,
}

const STATISTICS_GENERAL_ROW_SELECT = {
  ...STATISTICS_STATUS_ROW_SELECT,
  groupName: weldJoints.groupName,
  category: weldJoints.category,
  weldControlPercent: weldJoints.weldControlPercent,
  materialGroup: weldJoints.materialGroup,
  stamp1KFact: weldJoints.stamp1KFact,
  stamp1ZFact: weldJoints.stamp1ZFact,
  vikConclusion: weldJoints.vikConclusion,
  vikConclusionDate: weldJoints.vikConclusionDate,
  rkConclusion: weldJoints.rkConclusion,
  rkConclusionDate: weldJoints.rkConclusionDate,
  pvkConclusion: weldJoints.pvkConclusion,
  pvkConclusionDate: weldJoints.pvkConclusionDate,
  uzkConclusion: weldJoints.uzkConclusion,
  uzkConclusionDate: weldJoints.uzkConclusionDate,
  tvmtConclusion: weldJoints.tvmtConclusion,
  tvmtConclusionDate: weldJoints.tvmtConclusionDate,
  pstoCreatedAt: weldJoints.pstoCreatedAt,
  lnkCreatedAt: weldJoints.lnkCreatedAt,
}

const STATISTICS_WELDER_ROW_SELECT = {
  ...STATISTICS_STATUS_ROW_SELECT,
  materialGroup: weldJoints.materialGroup,
  stamp1KFact: weldJoints.stamp1KFact,
  stamp1ZFact: weldJoints.stamp1ZFact,
}

const STATISTICS_LINE_ROW_SELECT = {
  id: weldJoints.id,
  weldDate: weldJoints.weldDate,
  projectTitle: weldJoints.projectTitle,
  subtitleCode: weldJoints.subtitleCode,
  line: weldJoints.line,
  joint: weldJoints.joint,
  officiality: WELD_EFFECTIVE_OFFICIALITY,
  wdi: weldJoints.wdi,
  connectionType: weldJoints.connectionType,
  d1: weldJoints.d1,
  d2: weldJoints.d2,
  t1: weldJoints.t1,
  t2: weldJoints.t2,
  groupName: weldJoints.groupName,
  category: weldJoints.category,
  weldControlPercent: weldJoints.weldControlPercent,
  revisionActuality: weldJoints.revisionActuality,
}

export const getStatisticsServerResult = createServerFn({ method: 'POST' })
  .validator((data: StatisticsRpcRequest) => normalizeStatisticsRpcRequest(data))
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    const schemesVersion = data.request.tab === 'lineSummary'
      ? await readLineSchemeStatisticsVersion(normalizeStatisticsSelection(data.request.projectFilter)) : undefined
    const result = await getOrComputeDerivedCalculation(
      buildStatisticsCalculationCacheKey(data.request, schemesVersion),
      () => computeStatisticsServerResult(data.request),
    )
    // Already-open clients keep their existing response shape after an update.
    return data.transport === STATISTICS_TRANSPORT ? packStatisticsResult(result) : result
  })

export function buildStatisticsCalculationCacheKey(request: StatisticsServerRequest, schemesVersion?: string) {
  // These two tabs display different parts of the SAME complete control
  // summary. Selection, unit, period and dynamics parameters stay in the key;
  // the existing revision check/coalescing still owns freshness and concurrency.
  return buildDerivedCalculationCacheKey(STATISTICS_CACHE_NAMESPACE, {
    ...request, tab: request.tab === 'psto' ? 'lnk' : request.tab, schemesVersion,
  })
}

export async function computeStatisticsServerResult(
  data: StatisticsServerRequest,
): Promise<StatisticsServerResult> {
  const db = requireDb()
  const projects = normalizeStatisticsSelection(data.projectFilter)
  const subtitles = normalizeStatisticsSelection(data.selectedSubtitles)
  const snapshot = await db.transaction(async (db) => {
    // Expand each visible choice to its stored spellings in the same snapshot.
    // Equality on raw text can use the project and subtitle column indexes.
    const projectRows = await db.selectDistinct({ value: weldJoints.projectTitle }).from(weldJoints)
    const projectWhere = statisticsSelectionWhere(weldJoints.projectTitle, projectRows, projects)
    const subtitleRows = data.tab === 'lineSummary' && !subtitles.length ? []
      : await db.selectDistinct({ value: weldJoints.subtitleCode }).from(weldJoints).where(projectWhere)
    const subtitleWhere = statisticsSelectionWhere(weldJoints.subtitleCode, subtitleRows, subtitles)
    const scopeWhere = buildStatisticsScopeWhere(data, projectWhere, subtitleWhere)
    const stampRows = data.tab === 'welders' || data.tab === 'supports'
        ? await db.select({
          naksStamp: sql<string>`coalesce(${welderStamps.naksStamp}, '')`,
          internalStamp: sql<string>`coalesce(${welderStamps.internalStamp}, '')`,
          welderName: sql<string>`coalesce(${welderStamps.welderName}, '')`,
        }).from(welderStamps).orderBy(asc(welderStamps.id)) : []
    const settingsRows = await db
        .select()
        .from(appSettings)
        .where(inArray(appSettings.key, [PROJECT_SETTING_KEYS.systemIndex, PROJECT_SETTING_KEYS.other, PROJECT_SETTING_KEYS.controlProcesses]))
    const controlSettings = normalizeControlProcessSettings(getStoredSetting(settingsRows, PROJECT_SETTING_KEYS.controlProcesses))
    const systemIndexSettings = normalizeSystemIndexSettings(getStoredSetting(settingsRows, PROJECT_SETTING_KEYS.systemIndex) ?? DEFAULT_SYSTEM_INDEX_SETTINGS)
    const otherSettings = normalizeOtherSettings(getStoredSetting(settingsRows, PROJECT_SETTING_KEYS.other) ?? DEFAULT_OTHER_SETTINGS)
    const filterOptions = {
      projectOptions: getStatisticsFilterOptions(projectRows.map(row => row.value)),
      subtitleOptions: data.tab === 'lineSummary' ? [] : getStatisticsFilterOptions(subtitleRows.map(row => row.value)),
    }
    const tab = data.tab
    const batchHistories = tab === 'general' || tab === 'lnk' || tab === 'psto' || tab === 'welders'
    const order = [desc(weldJoints.weldDate), asc(weldJoints.line), asc(weldJoints.joint)]
    // Keep the same ordering in both projections, even for identical displayed names.
    if (batchHistories) order.push(asc(weldJoints.id))
    const selection = db.select(getStatisticsRowSelect(tab)).from(weldJoints).where(scopeWhere).orderBy(...order)
    const rows = await (batchHistories ? selection.limit(DIRECT_STATISTICS_ROW_LIMIT + 1) : selection) as WeldRow[]
    if (batchHistories && rows.length > DIRECT_STATISTICS_ROW_LIMIT) {
      rows.length = 0
      if (tab === 'welders') {
        const selected = await db.select({ id: weldJoints.id }).from(weldJoints).where(scopeWhere).orderBy(...order)
        const totals = createWelderStatisticsAccumulator(stampRows, String(data.from ?? '').trim(),
          String(data.to ?? '').trim(), data.unit ?? 'joints', data.jointFilter ?? 'all', systemIndexSettings)
        for await (const { rows } of readControlBatches(db, selected, controlSettings, STATISTICS_WELDER_ROW_SELECT)) {
          applyStatisticsWdi(rows, data, otherSettings)
          totals.add(rows)
        }
        return { finish: () => ({
          ...buildStatisticsServerResult({ rows: [], welderStamps: [], request: data, systemIndexSettings, filterOptions }),
          welderSummary: totals.finish(),
        }) } as const
      }
      const fields = tab === 'general' ? STATISTICS_LINE_ROW_SELECT : {
        id: weldJoints.id, joint: weldJoints.joint, weldDate: weldJoints.weldDate, officiality: WELD_EFFECTIVE_OFFICIALITY,
      }
      const scope = await db.select(fields).from(weldJoints).where(scopeWhere).orderBy(...order) as WeldRow[]
      if (tab === 'general') await attachProgramChainStates(scope, db)
      const finish = await accumulateControlStatistics(db, scope, data, controlSettings, otherSettings, systemIndexSettings, filterOptions)
      return { finish } as const
    }
    if (tab === 'lineSummary' || tab === 'supports' || tab === 'general') await attachProgramChainStates(rows, db)
    if (tab !== 'lineSummary') await prepareStatisticsBatch(db, rows, scopeWhere, controlSettings)
    const schemes = tab === 'lineSummary' ? await readLineSummarySchemes(db, rows, projects) : undefined
    return { rows, filterOptions, stampRows, otherSettings, systemIndexSettings, schemes } as const
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  if (snapshot.finish) return snapshot.finish()
  const { rows, filterOptions, stampRows, otherSettings, systemIndexSettings, schemes } = snapshot
  applyStatisticsWdi(rows, data, otherSettings)
  const result = buildStatisticsServerResult({ rows, welderStamps: stampRows, systemIndexSettings,
    request: data, populateControlDisplayStatuses: true, filterOptions })
  if (schemes) for (const row of result.lineSummary.rows) row.scheme = schemes.get(row.lineKey)
  return result
}

type StatisticsReader = Pick<ReturnType<typeof requireDb>, 'select'>
type StatisticsControlSettings = ReturnType<typeof normalizeControlProcessSettings>

// Moderate selections are faster in one read. Only larger reports need bounded histories.
const DIRECT_STATISTICS_ROW_LIMIT = 32_768
const STATISTICS_BATCH_SIZE = 4096

function applyStatisticsWdi(rows: WeldRow[], request: StatisticsServerRequest, settings: OtherSettings) {
  // Welding dynamics always includes WDI, even when the headline displays joints.
  if ((request.tab === 'general' || request.unit === 'wdi') && isSystemWdiMode(settings)) {
    for (let i = 0; i < rows.length; i++) rows[i] = withSystemWdi(rows[i], settings)
  }
}

async function* readControlBatches(
  db: StatisticsReader, selected: WeldRow[], settings: StatisticsControlSettings,
  fields: typeof STATISTICS_GENERAL_ROW_SELECT | typeof STATISTICS_WELDER_ROW_SELECT = STATISTICS_GENERAL_ROW_SELECT,
) {
  for (let offset = 0; offset < selected.length; offset += STATISTICS_BATCH_SIZE) {
    const selection = selected.slice(offset, offset + STATISTICS_BATCH_SIZE)
    const ids = selection.map(row => row.id)
    const where = buildNumberArrayMatch(weldJoints.id, ids)
    const records = await db.select(fields).from(weldJoints).where(where) as WeldRow[]
    await prepareStatisticsBatch(db, records, ids, settings)
    const byId = new Map(records.map(row => [row.id, row]))
    yield { selection, rows: selection.map(row => byId.get(row.id)!) }
  }
}

/** Resolve chains before filtering, using only structural fields. Release each
 * batch's detailed control histories as soon as its contributions are counted. */
async function accumulateControlStatistics(
  db: StatisticsReader, scope: WeldRow[], request: StatisticsServerRequest,
  controlSettings: StatisticsControlSettings, otherSettings: OtherSettings,
  settings: ReturnType<typeof normalizeSystemIndexSettings>,
  filterOptions: Pick<StatisticsServerResult, 'projectOptions' | 'subtitleOptions'>,
) {
  const selected = selectStatisticsControlRows(scope, request, settings)
  const rejectedKeys = new Set<string>()
  if (selected.some(row => !String(row.weldDate ?? '').trim() && !isUnofficialJoint(row))) {
    const history = (request.tab === 'general' ? scope : selected).filter(isUnofficialJoint)
    for await (const { rows } of readControlBatches(db, history, controlSettings)) {
      for (const key of buildFinalStatusRowsContext(rows).rejectedUnofficialSameNameRepairKeys) rejectedKeys.add(key)
    }
  }
  const context = { rejectedUnofficialSameNameRepairKeys: rejectedKeys }
  const result = buildStatisticsServerResult({ rows: [], welderStamps: [], request, systemIndexSettings: settings, filterOptions })
  const summary = createStatisticsSummaryAccumulator()
  const completed = new Set<number>()
  const productionRows: WeldRow[] = []
  const daily = { ...request, controlDynamicsScale: 'day' as const }
  for await (const { selection, rows } of readControlBatches(db, selected, controlSettings)) {
    applyStatisticsWdi(rows, request, otherSettings)
    const part = summarizeStatisticsControlRows(rows, rows, daily, settings, true, context)
    summary.add(part.summary)
    for (const key of Object.keys(part.stateIds) as (keyof typeof part.stateIds)[]) {
      for (const id of part.stateIds[key]) result.generalStateRowIds[key].push(id)
    }
    result.unofficialCount += part.unofficialCount
    result.unofficialValue += part.unofficialValue
    for (const id of part.unofficialRowIds) result.unofficialRowIds.push(id)
    if (request.tab === 'general') {
      for (let i = 0; i < rows.length; i++) {
        selection[i].wdi = rows[i].wdi
        if (isCompletedProductionRow(rows[i], part.readFinalStatus)) completed.add(rows[i].id)
      }
      // Keep only the fields welding dynamics uses. Its distinct welders, shifts
      // and top material/project groups are calculated across the entire period.
      for (const { id, weldDate, wdi, projectTitle, materialGroup, joint, stamp1KFact, stamp1ZFact } of part.productionRows) {
        productionRows.push({ id, weldDate, wdi, projectTitle, materialGroup, joint, stamp1KFact, stamp1ZFact })
      }
    }
  }
  // All reads are complete. Release the transaction before sorting IDs and
  // building the final calendar, welding graphs and line progress.
  return () => {
    const from = String(request.from ?? '').trim()
    const to = String(request.to ?? '').trim()
    const unit = request.unit === 'wdi' ? 'wdi' : 'joints'
    result.unofficialRowIds.sort((a, b) => a - b)
    result.summary = summary.finish(from, to, request.controlDynamicsScale ?? 'auto')
    if (request.tab === 'general') {
      result.generalProgressSummary = summarizePhysicalLineRows(selected, unit, settings, undefined, row => completed.has(row.id))
      result.weldingDynamics = buildWeldingDynamics(productionRows, from, to, unit, settings, request.weldingDynamicsScale ?? 'auto')
    }
    return result
  }
}

async function prepareStatisticsBatch(
  db: StatisticsReader, rows: WeldRow[], scope: SQL | number[] | undefined, controlSettings: StatisticsControlSettings,
) {
  // A batch already has its exact joint IDs from this snapshot. Its histories
  // can use their own foreign-key indexes without reading the joint table again.
  const duplicates = db
    .select({
      id: duplicateControls.id,
      weldJointId: duplicateControls.weldJointId,
      method: duplicateControls.method,
      result: duplicateControls.result,
      controlDate: duplicateControls.controlDate,
      conclusion: duplicateControls.conclusion,
      conclusionDate: duplicateControls.conclusionDate,
      updatedAt: duplicateControls.updatedAt,
    })
    .from(duplicateControls)
  const duplicateRows = await (Array.isArray(scope)
    ? duplicates.where(buildNumberArrayMatch(duplicateControls.weldJointId, scope))
    : duplicates.innerJoin(weldJoints, eq(weldJoints.id, duplicateControls.weldJointId)).where(scope))
    .orderBy(asc(duplicateControls.weldJointId), asc(duplicateControls.id))
  const preControls = db
    .select({
      id: preHeatTreatmentControls.id,
      weldJointId: preHeatTreatmentControls.weldJointId,
      method: preHeatTreatmentControls.method,
      requestName: preHeatTreatmentControls.requestName,
      requestDate: preHeatTreatmentControls.requestDate,
      result: preHeatTreatmentControls.result,
      conclusionDate: preHeatTreatmentControls.conclusionDate,
      conclusionName: preHeatTreatmentControls.conclusionName,
      defectDescription: preHeatTreatmentControls.defectDescription,
      rkExposureConfirmedDiameter: preHeatTreatmentControls.rkExposureConfirmedDiameter,
    })
    .from(preHeatTreatmentControls)
  const preControlRows = await (Array.isArray(scope)
    ? preControls.where(buildNumberArrayMatch(preHeatTreatmentControls.weldJointId, scope))
    : preControls.innerJoin(weldJoints, eq(weldJoints.id, preHeatTreatmentControls.weldJointId)).where(scope))
    .orderBy(asc(preHeatTreatmentControls.weldJointId), asc(preHeatTreatmentControls.id))
  const repeatCycles = db
    .select({
      id: pstoRepeatCycles.id,
      weldJointId: pstoRepeatCycles.weldJointId,
      sequence: pstoRepeatCycles.sequence,
      pstoRequest: pstoRepeatCycles.pstoRequest,
      pstoRequestDate: pstoRepeatCycles.pstoRequestDate,
      pstoDate: pstoRepeatCycles.pstoDate,
      heatTreatmentDiagram: pstoRepeatCycles.heatTreatmentDiagram,
      pstoResult: pstoRepeatCycles.pstoResult,
      pstoNote: pstoRepeatCycles.pstoNote,
      tvmtRequest: pstoRepeatCycles.tvmtRequest,
      tvmtRequestDate: pstoRepeatCycles.tvmtRequestDate,
      tvmtResult: pstoRepeatCycles.tvmtResult,
      tvmtConclusionDate: pstoRepeatCycles.tvmtConclusionDate,
      tvmtConclusion: pstoRepeatCycles.tvmtConclusion,
    })
    .from(pstoRepeatCycles)
  const repeatCycleRows = await (Array.isArray(scope)
    ? repeatCycles.where(buildNumberArrayMatch(pstoRepeatCycles.weldJointId, scope))
    : repeatCycles.innerJoin(weldJoints, eq(weldJoints.id, pstoRepeatCycles.weldJointId)).where(scope))
    .orderBy(asc(pstoRepeatCycles.weldJointId), asc(pstoRepeatCycles.sequence))
  prepareStatisticsHeatTreatmentRowsInPlace(rows, repeatCycleRows, preControlRows, controlSettings)
  prepareReportControlRowsInPlace(rows, duplicateRows.map(toDuplicateControlRecord))
}

function getStatisticsRowSelect(tab: StatisticsServerRequest['tab']) {
  if (tab === 'welders') return STATISTICS_WELDER_ROW_SELECT
  if (tab === 'lineSummary') return STATISTICS_LINE_ROW_SELECT
  return STATISTICS_GENERAL_ROW_SELECT
}

export function normalizeStatisticsRpcRequest(data: StatisticsRpcRequest) {
  if (data?.transport !== undefined && data.transport !== STATISTICS_TRANSPORT) throw new Error('Неизвестный формат статистики. Обновите страницу.')
  // Transport capability is independent of calculation identity/cache entries.
  return { request: normalizeStatisticsServerRequest(data), transport: data?.transport }
}

export function normalizeStatisticsServerRequest(data: StatisticsServerRequest): StatisticsServerRequest {
  if (String(data?.tab) === 'percentageLines') {
    throw new Error('Откройте «Программу линий»: прежний процентный расчёт статистики больше не используется. Обновите страницу.')
  }
  const tab =
    data?.tab === 'supports' ||
    data?.tab === 'lnk' ||
    data?.tab === 'psto' ||
    data?.tab === 'welders' ||
    data?.tab === 'lineSummary'
      ? data.tab
      : 'general'

  return {
    tab,
    projectFilter: normalizeStatisticsSelection(data?.projectFilter),
    selectedSubtitles: normalizeStatisticsSelection(data?.selectedSubtitles),
    from: String(data?.from ?? '').trim(),
    to: String(data?.to ?? '').trim(),
    unit: tab !== 'supports' && data?.unit === 'wdi' ? 'wdi' : 'joints',
    jointFilter: tab !== 'supports' && (data?.jointFilter === 'f' || data?.jointFilter === 's') ? data.jointFilter : 'all',
    controlDynamicsScale:
      data?.controlDynamicsScale === 'day' ||
      data?.controlDynamicsScale === 'week' ||
      data?.controlDynamicsScale === 'month' ||
      data?.controlDynamicsScale === 'quarter' ||
      data?.controlDynamicsScale === 'year'
        ? data.controlDynamicsScale
        : 'auto',
    weldingDynamicsScale:
      data?.weldingDynamicsScale === 'day' ||
      data?.weldingDynamicsScale === 'week' ||
      data?.weldingDynamicsScale === 'month' ||
      data?.weldingDynamicsScale === 'quarter' ||
      data?.weldingDynamicsScale === 'year'
        ? data.weldingDynamicsScale
        : 'auto',
  }
}

function getStoredSetting(rows: Array<{ key: string; value: string }>, key: string) {
  const row = rows.find((candidate) => candidate.key === key)
  if (!row) return null
  try {
    return JSON.parse(row.value)
  } catch {
    return null
  }
}

function statisticsSelectionWhere(
  column: typeof weldJoints.projectTitle | typeof weldJoints.subtitleCode,
  stored: { value: string | null }[],
  selected: string[],
) {
  if (!selected.length) return undefined
  const choices = new Set(selected)
  return buildTextArrayMatch(column, stored.flatMap(({ value }) =>
    value && choices.has(normalizeStatisticsFilterValue(value)) ? [value] : []))
}

function buildStatisticsScopeWhere(data: StatisticsServerRequest, projectWhere?: SQL, subtitleWhere?: SQL) {
  const clauses: SQL[] = []
  if (data.tab === 'supports') clauses.push(supportConnectionTypeWhere(weldJoints.connectionType))
  else if (data.tab === 'general' || data.tab === 'welders') clauses.push(sql`not (${supportConnectionTypeWhere(weldJoints.connectionType)})`)
  if (data.tab === 'welders') {
    // Welder contributions require an actual weld date. Their status cannot be
    // the undated namesake repair that needs the history outside this period.
    clauses.push(isNotNull(weldJoints.weldDate))
    const from = String(data.from ?? '').trim(), to = String(data.to ?? '').trim()
    if (from && parseDateLikeToIso(from) === from) clauses.push(gte(weldJoints.weldDate, from))
    if (to && parseDateLikeToIso(to) === to) clauses.push(lte(weldJoints.weldDate, to))
  }
  if (projectWhere) clauses.push(projectWhere)
  if (subtitleWhere) clauses.push(subtitleWhere)
  return clauses.length > 0 ? and(...clauses) : undefined
}

function toDuplicateControlRecord(
  row: Pick<
    typeof duplicateControls.$inferSelect,
    'id' | 'weldJointId' | 'method' | 'result' | 'controlDate' | 'conclusion' | 'conclusionDate' | 'updatedAt'
  >,
): DuplicateControlRecord {
  return {
    id: row.id,
    version: row.updatedAt?.toISOString?.() ?? '',
    weldJointId: row.weldJointId,
    method: row.method as DuplicateControlRecord['method'],
    result: row.result as DuplicateControlRecord['result'],
    controlDate: row.controlDate ?? '',
    conclusion: row.conclusion ?? '',
    conclusionDate: row.conclusionDate ?? '',
  }
}
