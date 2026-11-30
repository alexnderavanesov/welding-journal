import { normalizeFinalStatus, type FinalStatusRowsContext } from './weld-status'
import { STATISTICS_RESULT_VERSION } from './statistics-result-version'
import { isTConnectionType } from './connection-type'
import { buildSupportStatistics, type SupportStatisticsSummary } from './support-statistics'
import type { WeldRow } from '@/lib/dispatcher-types'
import { isUnofficialJoint } from '@/lib/joint-display'
import { isYesText } from '@/lib/report-value-utils'
import { parseJointChainName } from '@/lib/joint-chain'
import { buildLineSummary, getActualLineRows, summarizePhysicalLineRows, type LineSummary } from '@/lib/line-summary'
import {
  buildStatisticsSummary,
  buildStatisticsStateRowIds,
  createStatisticsFinalStatusReader,
  type StatisticsStateRowIds,
  type StatisticsFinalStatusReader,
  type StatisticsSummary,
  type StatisticsUnit,
  type StatisticsControlDynamicsScaleSetting,
} from '@/lib/statistics-summary'
import {
  getConfiguredBaseJointType,
  type SystemIndexSettings,
} from '@/lib/system-index-settings'
import {
  buildWelderStatisticsSummary,
  type StatisticsWelderStamp,
  type WelderStatisticsJointFilter,
  type WelderStatisticsSummary,
} from '@/lib/welder-statistics-summary'
import {
  buildWeldingDynamics,
  type WeldingDynamicsScaleSetting,
  type WeldingDynamicsSummary,
} from '@/lib/welding-dynamics'

export type StatisticsTab = 'general' | 'supports' | 'lnk' | 'psto' | 'welders' | 'lineSummary'

export type StatisticsFilterOption = {
  value: string
  label: string
}

export type StatisticsServerRequest = {
  tab: StatisticsTab
  projectFilter?: string | string[]
  selectedSubtitles?: string[]
  from?: string
  to?: string
  unit?: StatisticsUnit
  jointFilter?: WelderStatisticsJointFilter
  controlDynamicsScale?: StatisticsControlDynamicsScaleSetting
  weldingDynamicsScale?: WeldingDynamicsScaleSetting
}

export type StatisticsServerResult = {
  formatVersion: typeof STATISTICS_RESULT_VERSION
  supportSummary?: SupportStatisticsSummary
  projectOptions: StatisticsFilterOption[]
  subtitleOptions: StatisticsFilterOption[]
  summary: StatisticsSummary
  weldingDynamics: WeldingDynamicsSummary
  welderSummary: WelderStatisticsSummary
  lineSummary: LineSummary
  generalProgressSummary: LineSummary
  generalStateRowIds: StatisticsStateRowIds
  unofficialCount: number
  unofficialRowIds: number[]
  unofficialValue: number
}

const EMPTY_STATISTICS_SUMMARY: StatisticsSummary = {
  periodRows: [],
  backlogTotal: 0,
  backlogWaitingWeld: 0,
  backlogWaitingRepair: 0,
  totalRows: 0,
  welded: 0,
  weldedShare: 0,
  good: 0,
  rejected: 0,
  rejectedJointCount: 0,
  duplicateGood: 0,
  duplicateRejected: 0,
  waitingWeld: 0,
  waitingRequest: 0,
  waitingControl: 0,
  waitingRepair: 0,
  completedRepairs: 0,
  qualityPercent: 0,
  lnkRequiredRequests: 0,
  lnkCreatedRequests: 0,
  lnkRequestCoveragePercent: 0,
  lnkRequests: 0,
  lnkClosed: 0,
  lnkTotalClosed: 0,
  lnkClosurePercent: 0,
  pstoRequiredRequests: 0,
  pstoCreatedRequests: 0,
  pstoRequestCoveragePercent: 0,
  pstoRequests: 0,
  pstoClosed: 0,
  pstoTotalClosed: 0,
  pstoClosurePercent: 0,
  methods: [],
  pstoMethod: {
    code: 'ПСТО',
    requiredRequests: 0,
    createdRequests: 0,
    requestCoveragePercent: 0,
    requests: 0,
    closed: 0,
    totalClosed: 0,
    closedWithoutRequest: 0,
    pending: 0,
    waitingRequest: 0,
    waitingControl: 0,
    good: 0,
    rejected: 0,
    goodFromClosedRequests: 0,
    rejectedFromClosedRequests: 0,
    closurePercent: 0,
    rowIds: {
      requiredRequests: [],
      createdRequests: [],
      requests: [],
      closed: [],
      totalClosed: [],
      closedWithoutRequest: [],
      waitingRequest: [],
      waitingControl: [],
      good: [],
      rejected: [],
    },
  },
  tvmtMethod: {
    code: 'ТВМТ',
    requiredRequests: 0,
    createdRequests: 0,
    requestCoveragePercent: 0,
    requests: 0,
    closed: 0,
    totalClosed: 0,
    closedWithoutRequest: 0,
    pending: 0,
    waitingRequest: 0,
    waitingControl: 0,
    good: 0,
    rejected: 0,
    goodFromClosedRequests: 0,
    rejectedFromClosedRequests: 0,
    closurePercent: 0,
    rowIds: {
      requiredRequests: [],
      createdRequests: [],
      requests: [],
      closed: [],
      totalClosed: [],
      closedWithoutRequest: [],
      waitingRequest: [],
      waitingControl: [],
      good: [],
      rejected: [],
    },
  },
  controlDynamicsScale: 'day',
  controlDynamics: [],
}

const EMPTY_WELDING_DYNAMICS: WeldingDynamicsSummary = {
  bucketUnit: 'day',
  bucketUnitLabel: 'день',
  buckets: [],
  periodDays: 0,
  totalValue: 0,
  totalWelders: 0,
  welderShiftCount: 0,
  averageWeldersPerShift: 0,
  averageValuePerWelderShift: 0,
  peakValue: 0,
  peakWelders: 0,
  materialGroups: [],
  projectGroups: [],
  jointTypes: [],
  materialJointTypes: [],
  projectJointTypes: [],
  projectMaterialHierarchy: [],
  materialProjectHierarchy: [],
}

const EMPTY_WELDER_SUMMARY: WelderStatisticsSummary = {
  rows: [],
  totalWelders: 0,
  total: 0,
  good: 0,
  waitingRequest: 0,
  waitingControl: 0,
  rejected: 0,
  defectPercent: 0,
  fTotal: 0,
  sTotal: 0,
  fGood: 0,
  sGood: 0,
  fWaitingRequest: 0,
  sWaitingRequest: 0,
  fWaitingControl: 0,
  sWaitingControl: 0,
  fRejected: 0,
  sRejected: 0,
}

const EMPTY_LINE_SUMMARY: LineSummary = {
  rows: [],
  total: 0,
  completed: 0,
  remaining: 0,
}

const EMPTY_STATISTICS_STATE_ROW_IDS: StatisticsStateRowIds = {
  good: [],
  rejected: [],
  duplicateGood: [],
  duplicateRejected: [],
  waitingWeld: [],
  waitingRequest: [],
  waitingControl: [],
  waitingRepair: [],
  backlog: [],
  backlogWaitingWeld: [],
  backlogWaitingRepair: [],
}

export function buildStatisticsServerResult({
  rows,
  welderStamps,
  systemIndexSettings,
  request,
  filterOptions,
  populateControlDisplayStatuses = false,
}: {
  rows: WeldRow[]
  welderStamps: StatisticsWelderStamp[]
  systemIndexSettings: SystemIndexSettings
  request: StatisticsServerRequest
  filterOptions?: Pick<StatisticsServerResult, 'projectOptions' | 'subtitleOptions'>
  /** The server owns these rows. Control display helpers need a current finalStatus. */
  populateControlDisplayStatuses?: boolean
}): StatisticsServerResult {
  const tab = request.tab
  // Control reports retain permitted T work. Production counters stay separate.
  if (tab === 'supports' || tab === 'general' || tab === 'welders') rows = rows.filter(row => isTConnectionType(row.connectionType) === (tab === 'supports'))
  const projects = new Set(normalizeStatisticsSelection(request.projectFilter))
  const subtitles = new Set(normalizeStatisticsSelection(request.selectedSubtitles))
  const from = String(request.from ?? '').trim()
  const to = String(request.to ?? '').trim()
  const unit = request.unit === 'wdi' ? 'wdi' : 'joints'
  const jointFilter = normalizeJointFilter(request.jointFilter)

  const projectOptions = filterOptions?.projectOptions ?? getStatisticsFilterOptions(rows.map((row) => row.projectTitle))
  const projectRows = projects.size ? rows.filter(row => projects.has(normalizeStatisticsFilterValue(row.projectTitle))) : rows
  const subtitleOptions = filterOptions?.subtitleOptions ?? getStatisticsFilterOptions(projectRows.map(row => row.subtitleCode))
  const scopedRows = subtitles.size ? projectRows.filter(row => subtitles.has(normalizeStatisticsFilterValue(row.subtitleCode))) : projectRows
  const isGeneralLikeTab = tab === 'general' || tab === 'lnk' || tab === 'psto'
  const generalRows = isGeneralLikeTab ? selectStatisticsControlRows(scopedRows, request, systemIndexSettings) : scopedRows
  const statusRows = tab === 'general' ? scopedRows : generalRows
  const control = isGeneralLikeTab
    ? summarizeStatisticsControlRows(generalRows, statusRows, request, systemIndexSettings, populateControlDisplayStatuses)
    : undefined

  return {
    ...(tab === 'supports' ? { supportSummary: buildSupportStatistics(scopedRows, from, to, systemIndexSettings, welderStamps) } : {}),
    formatVersion: STATISTICS_RESULT_VERSION,
    projectOptions,
    subtitleOptions,
    summary: control ? { ...control.summary, periodRows: [] } : EMPTY_STATISTICS_SUMMARY,
    weldingDynamics:
      tab === 'general'
        ? buildWeldingDynamics(
            control!.productionRows,
            from,
            to,
            unit,
            systemIndexSettings,
            request.weldingDynamicsScale ?? 'auto',
          )
        : EMPTY_WELDING_DYNAMICS,
    welderSummary:
      tab === 'welders'
        ? buildWelderStatisticsSummary(
            scopedRows,
            welderStamps,
            from,
            to,
            unit,
            jointFilter,
            systemIndexSettings,
          )
        : EMPTY_WELDER_SUMMARY,
    lineSummary:
      tab === 'lineSummary'
        ? buildLineSummary(scopedRows, unit, systemIndexSettings)
        : EMPTY_LINE_SUMMARY,
    generalProgressSummary:
      tab === 'general'
        ? summarizePhysicalLineRows(generalRows, unit, systemIndexSettings, undefined, row => isCompletedProductionRow(row, control!.readFinalStatus))
        : EMPTY_LINE_SUMMARY,
    generalStateRowIds: control?.stateIds ?? EMPTY_STATISTICS_STATE_ROW_IDS,
    unofficialCount: control?.unofficialCount ?? 0,
    unofficialRowIds: control?.unofficialRowIds ?? [],
    unofficialValue: control?.unofficialValue ?? 0,
  }
}

// General production resolves physical representatives with the complete history.
// LNK and PSTO retain all selected records, including support operations.
export function selectStatisticsControlRows(scopedRows: WeldRow[], request: StatisticsServerRequest, settings: SystemIndexSettings) {
  const rows = request.tab === 'general' ? getActualLineRows(scopedRows, settings) : scopedRows
  const filter = normalizeJointFilter(request.jointFilter)
  return filter === 'all' ? rows : rows.filter(row => matchesJointFilter(row, filter, settings))
}

export function isCompletedProductionRow(row: WeldRow, readFinalStatus: StatisticsFinalStatusReader) {
  return Boolean(String(row.weldDate ?? '').trim()) && normalizeFinalStatus(readFinalStatus(row)) !== 'не годен'
}

export function summarizeStatisticsControlRows(
  rows: WeldRow[], statusRows: WeldRow[], request: StatisticsServerRequest, settings: SystemIndexSettings,
  populateControlDisplayStatuses: boolean, context?: FinalStatusRowsContext,
) {
  const from = String(request.from ?? '').trim()
  const to = String(request.to ?? '').trim()
  const unit = request.unit === 'wdi' ? 'wdi' : 'joints'
  const controlDynamicsScale = request.controlDynamicsScale ?? 'auto'
  const readFinalStatus = createStatisticsFinalStatusReader(statusRows, context)
  if (populateControlDisplayStatuses) {
    for (const row of rows) {
      if (isYesText(row.pstoRequired)) row.finalStatus = readFinalStatus(row)
    }
  }
  const summary = buildStatisticsSummary(rows, from, to, unit, settings, controlDynamicsScale, statusRows, readFinalStatus)
  const productionRows = request.tab === 'general'
    ? summary.periodRows.filter(row => normalizeFinalStatus(readFinalStatus(row)) !== 'не годен') : []
  if (request.tab === 'general') {
    summary.welded = sumRows(productionRows, unit)
    summary.weldedShare = summary.totalRows > 0 ? summary.welded / summary.totalRows * 100 : 0
    summary.completedRepairs = sumRows(productionRows.filter(row => parseJointChainName(String(row.joint ?? ''), settings).segments.length > 0), unit)
  }
  const unofficialRows = summary.periodRows.filter(isUnofficialJoint)
  return {
    summary, productionRows, readFinalStatus,
    stateIds: buildStatisticsStateRowIds(rows, from, to, unit, statusRows, readFinalStatus),
    unofficialCount: unofficialRows.length,
    unofficialRowIds: unofficialRows.map(row => Number(row.id)).filter(id => Number.isInteger(id) && id > 0).sort((a, b) => a - b),
    unofficialValue: sumRows(unofficialRows, unit),
  }
}

function normalizeJointFilter(value: unknown): WelderStatisticsJointFilter {
  return value === 'f' || value === 's' ? value : 'all'
}

function matchesJointFilter(
  row: WeldRow,
  filter: WelderStatisticsJointFilter,
  systemIndexSettings: SystemIndexSettings,
) {
  if (filter === 'all') return true
  const baseJoint = parseJointChainName(String(row.joint ?? ''), systemIndexSettings).base.trim().toUpperCase()
  return getConfiguredBaseJointType(baseJoint, systemIndexSettings) === filter
}

function sumRows(rows: readonly WeldRow[], unit: StatisticsUnit) {
  if (unit === 'joints') return rows.length
  return rows.reduce((total, row) => {
    const value = Number(String(row.wdi ?? '').trim().replace(',', '.'))
    return total + (Number.isFinite(value) && value > 0 ? value : 0)
  }, 0)
}

export function getStatisticsFilterOptions(values: unknown[]): StatisticsFilterOption[] {
  const uniqueValues = values.reduce<Map<string, string>>((map, value) => {
    const normalized = normalizeStatisticsFilterValue(value)
    if (normalized && !map.has(normalized)) map.set(normalized, String(value ?? '').trim())
    return map
  }, new Map())

  return [...uniqueValues.entries()]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => left.label.localeCompare(right.label, 'ru', { numeric: true }))
}

// Older clients and direct callers can still supply one project as a string.
export function normalizeStatisticsSelection(input: string | string[] | undefined): string[] {
  const values = Array.isArray(input) ? input : [input]
  return [...new Set(values.map(normalizeStatisticsFilterValue).filter(Boolean))].sort()
}

export function normalizeStatisticsFilterValue(value: unknown) {
  return String(value ?? '').trim().toLowerCase()
}
