import { normalizeControlResultText } from '@/lib/report-value-utils'
import { isRevisionNotActual } from '@/lib/revision-actuality'
import { parseDateLikeToIso } from '@/lib/date-format'
import type { WeldRow } from '@/lib/dispatcher-types'
import { parseJointChainName } from '@/lib/joint-chain'
import { getLnkDisplayValue, getPstoDisplayValue } from '@/lib/lnk-status'
import { LNK_METHODS } from '@/lib/lnk-report-config'
import type { SystemIndexSettings } from '@/lib/system-index-settings'
import {
  hasRealLnkResultValue,
  hasText,
  isCancelledControlValue,
  isEnabledControlValue,
} from '@/lib/report-value-utils'
import { requiresPostHeatTreatmentCompletion } from '@/lib/tvmt-cycle'
import { buildFinalStatusRowsContext, calculateFinalStatusInRows, normalizeFinalStatus, normalizeResultStatus } from '@/lib/weld-status'

export type StatisticsUnit = 'joints' | 'wdi'
export type StatisticsPeriodPreset = 'all' | 'currentWeek' | 'currentMonth' | 'previousMonth' | 'custom'
export type StatisticsControlDynamicsScale = 'day' | 'week' | 'month' | 'quarter' | 'year'
export type StatisticsControlDynamicsScaleSetting = StatisticsControlDynamicsScale | 'auto'

export type StatisticsFinalStatusReader = (row: WeldRow) => ReturnType<typeof calculateFinalStatusInRows>

/** Reuse status work only while aggregating this unchanged row snapshot.
 * Keep the exact history scope and object identity; never share across calls
 * or attach cached state to the caller's rows. */
export function createStatisticsFinalStatusReader(statusRows: readonly WeldRow[], context = buildFinalStatusRowsContext(statusRows)): StatisticsFinalStatusReader {
  const statuses = new WeakMap<WeldRow, ReturnType<typeof calculateFinalStatusInRows>>()
  return row => {
    const cached = statuses.get(row)
    if (cached !== undefined) return cached
    const status = calculateFinalStatusInRows(row, statusRows, context)
    statuses.set(row, status)
    return status
  }
}

export type StatisticsMethodSummary = {
  code: string
  requiredRequests: number
  createdRequests: number
  requestCoveragePercent: number
  requests: number
  closed: number
  totalClosed: number
  closedWithoutRequest: number
  pending: number
  waitingRequest: number
  waitingControl: number
  good: number
  rejected: number
  goodFromClosedRequests: number
  rejectedFromClosedRequests: number
  closurePercent: number
  rowIds: StatisticsMethodRowIds
}

export type StatisticsMethodRowIds = {
  requiredRequests: number[]
  createdRequests: number[]
  requests: number[]
  closed: number[]
  totalClosed: number[]
  closedWithoutRequest: number[]
  waitingRequest: number[]
  waitingControl: number[]
  good: number[]
  rejected: number[]
}

export type StatisticsSummary = {
  periodRows: WeldRow[]
  backlogTotal: number
  backlogWaitingWeld: number
  backlogWaitingRepair: number
  totalRows: number
  welded: number
  weldedShare: number
  good: number
  rejected: number
  rejectedJointCount: number
  duplicateGood: number
  duplicateRejected: number
  waitingWeld: number
  waitingRequest: number
  waitingControl: number
  waitingRepair: number
  completedRepairs: number
  qualityPercent: number
  lnkRequiredRequests: number
  lnkCreatedRequests: number
  lnkRequestCoveragePercent: number
  lnkRequests: number
  lnkClosed: number
  lnkTotalClosed: number
  lnkClosurePercent: number
  pstoRequiredRequests: number
  pstoCreatedRequests: number
  pstoRequestCoveragePercent: number
  pstoRequests: number
  pstoClosed: number
  pstoTotalClosed: number
  pstoClosurePercent: number
  methods: StatisticsMethodSummary[]
  pstoMethod: StatisticsMethodSummary
  tvmtMethod: StatisticsMethodSummary
  controlDynamicsScale: StatisticsControlDynamicsScale
  controlDynamics: StatisticsControlDynamicsBucket[]
}

export type StatisticsControlDynamicsBucket = {
  date: string
  dateTo: string
  lnkRequests: number
  lnkClosed: number
  pstoRequests: number
  pstoClosed: number
  lnkRequestRowIds: number[]
  lnkClosedRowIds: number[]
  pstoRequestRowIds: number[]
  pstoClosedRowIds: number[]
}

export type StatisticsStateRowIds = {
  good: number[]
  rejected: number[]
  duplicateGood: number[]
  duplicateRejected: number[]
  waitingWeld: number[]
  waitingRequest: number[]
  waitingControl: number[]
  waitingRepair: number[]
  backlog: number[]
  backlogWaitingWeld: number[]
  backlogWaitingRepair: number[]
}

export function getDefaultStatisticsPeriod(today = new Date()) {
  const start = new Date(today.getFullYear(), today.getMonth(), 1)
  return {
    from: formatDateInputValue(start),
    to: formatDateInputValue(today),
  }
}

export function getCurrentStatisticsWeek(today = new Date()) {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const daysFromMonday = (start.getDay() + 6) % 7
  start.setDate(start.getDate() - daysFromMonday)
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  return {
    from: formatDateInputValue(start),
    to: formatDateInputValue(end),
  }
}

export function getStatisticsPeriodPresetSelection(
  preset: StatisticsPeriodPreset,
  currentPeriod: { from: string; to: string },
  today = new Date(),
) {
  if (preset === 'all') {
    return {
      allPeriod: true,
      period: { from: '', to: '' },
    }
  }
  if (preset === 'currentWeek') {
    return {
      allPeriod: false,
      period: getCurrentStatisticsWeek(today),
    }
  }
  if (preset === 'currentMonth') {
    return {
      allPeriod: false,
      period: getDefaultStatisticsPeriod(today),
    }
  }
  if (preset === 'previousMonth') {
    const start = new Date(today.getFullYear(), today.getMonth() - 1, 1)
    const end = new Date(today.getFullYear(), today.getMonth(), 0)
    return {
      allPeriod: false,
      period: {
        from: formatDateInputValue(start),
        to: formatDateInputValue(end),
      },
    }
  }
  return {
    allPeriod: false,
    period: { ...currentPeriod },
  }
}

export function buildStatisticsSummary(
  rows: WeldRow[],
  from: string,
  to: string,
  unit: StatisticsUnit,
  systemIndexSettings?: SystemIndexSettings,
  controlDynamicsScaleSetting: StatisticsControlDynamicsScaleSetting = 'day',
  statusRows: WeldRow[] = rows,
  readFinalStatus: StatisticsFinalStatusReader = createStatisticsFinalStatusReader(statusRows),
): StatisticsSummary {
  const controls = createStatisticsControlReaders()
  const { hasLnkClosedData, hasStatisticsLnkRequest, isStatisticsLnkActive, isLnkRequestInRange,
    hasPstoClosedData, hasStatisticsPstoRequest, isStatisticsPstoActive, isPstoRequestInRange } = controls
  const periodRows = rows.filter((row) => isDateInRange(row.weldDate, from, to))
  const pendingWithoutWeldRows = rows.filter((row) => {
    if (hasText(row.weldDate)) return false
    const status = String(readFinalStatus(row)).trim().toLowerCase()
    return status === 'ожидает сварку' || status === 'ожидает ремонт'
  })
  const weightedRows = getWeightedRows(periodRows, unit)
  const weightedStatusRows = weightedRows
  const weightedBacklogRows = getWeightedRows(pendingWithoutWeldRows, unit)
  const totalRows = sumRows(weightedStatusRows, unit)
  const welded = sumRows(weightedRows.filter((row) => hasText(row.weldDate)), unit)

  const statuses = weightedStatusRows.map((row) => normalizeFinalStatus(readFinalStatus(row)))
  const backlogStatuses = weightedBacklogRows.map((row) =>
    normalizeFinalStatus(readFinalStatus(row)),
  )
  const good = sumRowsByStatus(weightedStatusRows, statuses, unit, 'годен')
  const rejected = sumRowsByStatus(weightedStatusRows, statuses, unit, 'не годен')
  const duplicateGood = sumRows(weightedStatusRows.filter(hasGoodDuplicateControl), unit)
  const duplicateRejected = sumRows(weightedStatusRows.filter(hasRejectedDuplicateControl), unit)
  const waitingWeld = sumRowsByStatus(weightedStatusRows, statuses, unit, 'ожидает сварку')
  const waitingRequest = sumRowsByStatus(weightedStatusRows, statuses, unit, 'ожидает заявку') + sumRowsByStatus(weightedStatusRows, statuses, unit, 'ожидает заявку до ТО')
  const waitingControl = sumRowsByStatus(weightedStatusRows, statuses, unit, 'ожидает НК') + sumRowsByStatus(weightedStatusRows, statuses, unit, 'ожидает НК до ТО')
  const waitingRepair = sumRowsByStatus(weightedStatusRows, statuses, unit, 'ожидает ремонт')
  const completedRepairs = sumRows(
    weightedRows.filter((row) => isCompletedRepeatedJoint(row, systemIndexSettings)),
    unit,
  )

  const methods = LNK_METHODS.map((method) => {
    const requiredRequestRows = periodRows.filter((row) => isStatisticsLnkActive(row, method))
    const createdRequestRows = requiredRequestRows.filter((row) => hasStatisticsLnkRequest(row, method))
    const activeRows = weightedRows.filter((row) => isStatisticsLnkActive(row, method))
    const requestSourceRows = getWeightedRows(
      rows.filter((row) => isLnkRequestInRange(row, method, from, to)),
      unit,
    )
    const closedSourceRows = getWeightedRows(
      rows.filter((row) => isDateInRange(row[method.conclusionDateKey], from, to)),
      unit,
    )
    const requestRows = requestSourceRows.filter((row) => hasStatisticsLnkRequest(row, method))
    const closedRows = closedSourceRows.filter((row) => hasLnkClosedData(row, method))
    const closedRequestRows = requestRows.filter((row) => hasLnkClosedData(row, method))
    const closedWithoutRequestRows = closedRows.filter((row) => !hasStatisticsLnkRequest(row, method))
    const waitingRequestRows = activeRows.filter((row) => !hasStatisticsLnkRequest(row, method) && !hasLnkClosedData(row, method))
    const waitingControlRows = requestRows.filter((row) => !isRevisionNotActual(row.revisionActuality) && !hasLnkClosedData(row, method))
    const requests = sumRows(requestRows, unit)
    const closed = sumRows(closedRequestRows, unit)
    const totalClosed = sumRows(closedRows, unit)
    const waitingControl = sumRows(waitingControlRows, unit)
    const goodRows = closedRows.filter((row) => normalizeResultStatus(row[method.resultKey]) === 'годен')
    const rejectedRows = closedRows.filter((row) => {
      const result = normalizeResultStatus(row[method.resultKey])
      return result === 'ремонт' || result === 'вырез'
    })
    const goodFromClosedRequestRows = closedRequestRows.filter(
      (row) => normalizeResultStatus(row[method.resultKey]) === 'годен',
    )
    const rejectedFromClosedRequestRows = closedRequestRows.filter((row) => {
      const result = normalizeResultStatus(row[method.resultKey])
      return result === 'ремонт' || result === 'вырез'
    })
    return {
      code: method.code,
      requiredRequests: requiredRequestRows.length,
      createdRequests: createdRequestRows.length,
      requestCoveragePercent: getPercent(createdRequestRows.length, requiredRequestRows.length),
      requests,
      closed,
      totalClosed,
      closedWithoutRequest: sumRows(closedWithoutRequestRows, unit),
      pending: waitingControl,
      waitingRequest: sumRows(waitingRequestRows, unit),
      waitingControl,
      good: sumRows(goodRows, unit),
      rejected: sumRows(rejectedRows, unit),
      goodFromClosedRequests: sumRows(goodFromClosedRequestRows, unit),
      rejectedFromClosedRequests: sumRows(rejectedFromClosedRequestRows, unit),
      closurePercent: getPercent(closed, requests),
      rowIds: {
        requiredRequests: getRowIds(requiredRequestRows),
        createdRequests: getRowIds(createdRequestRows),
        requests: getRowIds(requestRows),
        closed: getRowIds(closedRequestRows),
        totalClosed: getRowIds(closedRows),
        closedWithoutRequest: getRowIds(closedWithoutRequestRows),
        waitingRequest: getRowIds(waitingRequestRows),
        waitingControl: getRowIds(waitingControlRows),
        good: getRowIds(goodRows),
        rejected: getRowIds(rejectedRows),
      },
    }
  })

  const pstoRequestSourceRows = getWeightedRows(rows.filter((row) => isPstoRequestInRange(row, from, to)), unit)
  const pstoClosedSourceRows = getWeightedRows(rows.filter((row) => isDateInRange(row.pstoDate, from, to)), unit)
  const pstoRequestRows = pstoRequestSourceRows.filter(hasStatisticsPstoRequest)
  const pstoRequiredRequestRows = periodRows.filter(isStatisticsPstoActive)
  const pstoCreatedRequestRows = pstoRequiredRequestRows.filter(hasStatisticsPstoRequest)
  const pstoActiveRows = weightedRows.filter(isStatisticsPstoActive)
  const pstoClosedRows = pstoClosedSourceRows.filter(hasPstoClosedData)
  const pstoClosedRequestRows = pstoRequestRows.filter(hasPstoClosedData)
  const pstoWaitingRequestRows = pstoActiveRows.filter((row) => !hasStatisticsPstoRequest(row) && !hasPstoClosedData(row))
  const pstoWaitingControlRows = pstoRequestRows.filter((row) => !isRevisionNotActual(row.revisionActuality) && !hasPstoClosedData(row))
  const pstoRequests = sumRows(pstoRequestRows, unit)
  const pstoClosed = sumRows(pstoClosedRows, unit)
  const pstoClosedByRequest = sumRows(pstoClosedRequestRows, unit)
  const pstoClosedWithoutRequest = sumRows(pstoClosedRows.filter((row) => !hasStatisticsPstoRequest(row)), unit)
  const pstoWaitingControl = sumRows(pstoWaitingControlRows, unit)
  const pstoGoodRows = pstoClosedRows.filter((row) => String(row.pstoResult ?? '').trim().toLowerCase().includes('проведено'))
  const pstoMethod = {
    code: 'ПСТО',
    requiredRequests: pstoRequiredRequestRows.length,
    createdRequests: pstoCreatedRequestRows.length,
    requestCoveragePercent: getPercent(pstoCreatedRequestRows.length, pstoRequiredRequestRows.length),
    requests: pstoRequests,
    closed: pstoClosedByRequest,
    totalClosed: pstoClosed,
    closedWithoutRequest: pstoClosedWithoutRequest,
    pending: pstoWaitingControl,
    waitingRequest: sumRows(pstoWaitingRequestRows, unit),
    waitingControl: pstoWaitingControl,
    good: sumRows(pstoGoodRows, unit),
    rejected: 0,
    goodFromClosedRequests: sumRows(pstoClosedRequestRows, unit),
    rejectedFromClosedRequests: 0,
    closurePercent: getPercent(pstoClosedByRequest, pstoRequests),
    rowIds: {
      requiredRequests: getRowIds(pstoRequiredRequestRows),
      createdRequests: getRowIds(pstoCreatedRequestRows),
      requests: getRowIds(pstoRequestRows),
      closed: getRowIds(pstoClosedRequestRows),
      totalClosed: getRowIds(pstoClosedRows),
      closedWithoutRequest: getRowIds(pstoClosedRows.filter((row) => !hasStatisticsPstoRequest(row))),
      waitingRequest: getRowIds(pstoWaitingRequestRows),
      waitingControl: getRowIds(pstoWaitingControlRows),
      good: getRowIds(pstoGoodRows),
      rejected: [],
    },
  }
  const tvmtMethod = buildTvmtStatisticsMethod({
    controls,
    rows,
    periodRows,
    weightedRows,
    from,
    to,
    unit,
  })

  const lnkRequests = methods.reduce((total, method) => total + method.requests, 0)
  const lnkRequiredRequests = methods.reduce((total, method) => total + method.requiredRequests, 0)
  const lnkCreatedRequests = methods.reduce((total, method) => total + method.createdRequests, 0)
  const lnkClosed = methods.reduce((total, method) => total + method.closed, 0)
  const lnkTotalClosed = methods.reduce((total, method) => total + method.totalClosed, 0)
  const { buckets: controlDynamics, scale: controlDynamicsScale } = buildControlDynamics(
    rows,
    from,
    to,
    unit,
    controlDynamicsScaleSetting,
    controls,
  )

  return {
    periodRows,
    backlogTotal: sumRows(weightedBacklogRows, unit),
    backlogWaitingWeld: sumRowsByStatus(weightedBacklogRows, backlogStatuses, unit, 'ожидает сварку'),
    backlogWaitingRepair: sumRowsByStatus(weightedBacklogRows, backlogStatuses, unit, 'ожидает ремонт'),
    totalRows,
    welded,
    weldedShare: getPercent(welded, totalRows),
    good,
    rejected,
    rejectedJointCount: periodRows.filter(row => normalizeFinalStatus(readFinalStatus(row)) === 'не годен').length,
    duplicateGood,
    duplicateRejected,
    waitingWeld,
    waitingRequest,
    waitingControl,
    waitingRepair,
    completedRepairs,
    qualityPercent: getPercent(good, good + rejected),
    lnkRequiredRequests,
    lnkCreatedRequests,
    lnkRequestCoveragePercent: getPercent(lnkCreatedRequests, lnkRequiredRequests),
    lnkRequests,
    lnkClosed,
    lnkTotalClosed,
    lnkClosurePercent: getPercent(lnkClosed, lnkRequests),
    pstoRequiredRequests: pstoRequiredRequestRows.length,
    pstoCreatedRequests: pstoCreatedRequestRows.length,
    pstoRequestCoveragePercent: getPercent(pstoCreatedRequestRows.length, pstoRequiredRequestRows.length),
    pstoRequests,
    pstoClosed: pstoClosedByRequest,
    pstoTotalClosed: pstoClosed,
    pstoClosurePercent: getPercent(pstoClosedByRequest, pstoRequests),
    methods,
    pstoMethod,
    tvmtMethod,
    controlDynamicsScale,
    controlDynamics,
  }
}

function buildTvmtStatisticsMethod({
  controls,
  rows,
  periodRows,
  weightedRows,
  from,
  to,
  unit,
}: {
  rows: WeldRow[]
  periodRows: WeldRow[]
  weightedRows: WeldRow[]
  from: string
  to: string
  unit: StatisticsUnit
  controls: ReturnType<typeof createStatisticsControlReaders>
}): StatisticsMethodSummary {
  const { isStatisticsTvmtRequired, isStatisticsTvmtActive, hasStatisticsTvmtRequest, hasTvmtClosedData, isTvmtRequestInRange } = controls
  const requiredRequestRows = periodRows.filter(isStatisticsTvmtActive)
  const createdRequestRows = requiredRequestRows.filter(hasStatisticsTvmtRequest)
  const activeRows = weightedRows.filter(isStatisticsTvmtActive)
  const requestSourceRows = getWeightedRows(
    rows.filter((row) => isTvmtRequestInRange(row, from, to)),
    unit,
  )
  const closedSourceRows = getWeightedRows(
    rows.filter((row) => (
      isStatisticsTvmtRequired(row) &&
      isDateInRange(row.tvmtConclusionDate, from, to)
    )),
    unit,
  )
  const requestRows = requestSourceRows.filter(hasStatisticsTvmtRequest)
  const closedRows = closedSourceRows.filter(hasTvmtClosedData)
  const closedRequestRows = requestRows.filter(hasTvmtClosedData)
  const closedWithoutRequestRows = closedRows.filter((row) => !hasStatisticsTvmtRequest(row))
  const waitingRequestRows = activeRows.filter((row) => (
    !hasStatisticsTvmtRequest(row) && !hasTvmtClosedData(row)
  ))
  const waitingControlRows = requestRows.filter((row) => !isRevisionNotActual(row.revisionActuality) && !hasTvmtClosedData(row))
  const goodRows = closedRows.filter((row) => normalizeTvmtStatisticsResult(row.tvmtResult) === 'good')
  const rejectedRows = closedRows.filter((row) => normalizeTvmtStatisticsResult(row.tvmtResult) === 'failed')
  const goodFromClosedRequestRows = closedRequestRows.filter(
    (row) => normalizeTvmtStatisticsResult(row.tvmtResult) === 'good',
  )
  const rejectedFromClosedRequestRows = closedRequestRows.filter(
    (row) => normalizeTvmtStatisticsResult(row.tvmtResult) === 'failed',
  )
  const requests = sumRows(requestRows, unit)
  const closed = sumRows(closedRequestRows, unit)
  const waitingControl = sumRows(waitingControlRows, unit)

  return {
    code: 'ТВМТ',
    requiredRequests: requiredRequestRows.length,
    createdRequests: createdRequestRows.length,
    requestCoveragePercent: getPercent(createdRequestRows.length, requiredRequestRows.length),
    requests,
    closed,
    totalClosed: sumRows(closedRows, unit),
    closedWithoutRequest: sumRows(closedWithoutRequestRows, unit),
    pending: waitingControl,
    waitingRequest: sumRows(waitingRequestRows, unit),
    waitingControl,
    good: sumRows(goodRows, unit),
    rejected: sumRows(rejectedRows, unit),
    goodFromClosedRequests: sumRows(goodFromClosedRequestRows, unit),
    rejectedFromClosedRequests: sumRows(rejectedFromClosedRequestRows, unit),
    closurePercent: getPercent(closed, requests),
    rowIds: {
      requiredRequests: getRowIds(requiredRequestRows),
      createdRequests: getRowIds(createdRequestRows),
      requests: getRowIds(requestRows),
      closed: getRowIds(closedRequestRows),
      totalClosed: getRowIds(closedRows),
      closedWithoutRequest: getRowIds(closedWithoutRequestRows),
      waitingRequest: getRowIds(waitingRequestRows),
      waitingControl: getRowIds(waitingControlRows),
      good: getRowIds(goodRows),
      rejected: getRowIds(rejectedRows),
    },
  }
}

function getRowIds(rows: readonly WeldRow[]) {
  return Array.from(new Set(rows.map((row) => Number(row.id)).filter(Number.isFinite))).sort((left, right) => left - right)
}

export function buildStatisticsStateRowIds(
  rows: WeldRow[],
  from: string,
  to: string,
  unit: StatisticsUnit,
  statusRows: WeldRow[] = rows,
  readFinalStatus: StatisticsFinalStatusReader = createStatisticsFinalStatusReader(statusRows),
): StatisticsStateRowIds {
  const periodRows = getWeightedRows(rows.filter((row) => isDateInRange(row.weldDate, from, to)), unit)
  const pendingWithoutWeldRows = getWeightedRows(
    rows.filter((row) => {
      if (hasText(row.weldDate)) return false
      const status = normalizeFinalStatus(readFinalStatus(row))
      return status === 'ожидает сварку' || status === 'ожидает ремонт'
    }),
    unit,
  )
  const result: StatisticsStateRowIds = {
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

  for (const row of periodRows) {
    const id = getStatisticsRowId(row)
    if (id === null) continue
    const status = normalizeFinalStatus(readFinalStatus(row))
    if (status === 'годен') result.good.push(id)
    else if (status === 'не годен') result.rejected.push(id)
    else if (status === 'ожидает сварку') result.waitingWeld.push(id)
    else if ((status === 'ожидает заявку' || status === 'ожидает заявку до ТО')) result.waitingRequest.push(id)
    else if ((status === 'ожидает НК' || status === 'ожидает НК до ТО')) result.waitingControl.push(id)
    else if (status === 'ожидает ремонт') result.waitingRepair.push(id)
    if (hasGoodDuplicateControl(row)) result.duplicateGood.push(id)
    if (hasRejectedDuplicateControl(row)) result.duplicateRejected.push(id)
  }

  for (const row of pendingWithoutWeldRows) {
    const id = getStatisticsRowId(row)
    if (id === null) continue
    result.backlog.push(id)
    const status = normalizeFinalStatus(readFinalStatus(row))
    if (status === 'ожидает сварку') result.backlogWaitingWeld.push(id)
    if (status === 'ожидает ремонт') result.backlogWaitingRepair.push(id)
  }

  return result
}

export function formatStatisticValue(value: number, unit: StatisticsUnit) {
  if (unit === 'wdi') return formatNumber(value)
  return String(Math.round(value))
}

const generalWdiNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
export function formatGeneralStatisticValue(value: number, unit: StatisticsUnit) {
  return unit === 'wdi' ? generalWdiNumber.format(value) : formatStatisticValue(value, unit)
}

export function formatGeneralRejectedDetail(summary: StatisticsSummary, unit: StatisticsUnit) {
  return `Негодных стыков: ${summary.rejectedJointCount}${unit === 'wdi' ? ` · ${formatGeneralStatisticValue(summary.rejected, unit)} WDI` : ''}`
}

export function formatPercent(value: number) {
  if (!Number.isFinite(value)) return '0%'
  return `${Math.round(value)}%`
}

export function getStatisticRatioPercent(value: number, total: number) {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return null
  return Math.max(0, (value / total) * 100)
}

function isDateInRange(value: unknown, from: string, to: string) {
  const date = parseDateForStatistics(value)
  if (!date) return false
  return (!from || date >= from) && (!to || date <= to)
}

function isIsoDateInRange(date: string | null, from: string, to: string) {
  if (!date) return false
  return (!from || date >= from) && (!to || date <= to)
}

function getWeightedRows(rows: WeldRow[], unit: StatisticsUnit) {
  return unit === 'wdi' ? rows.filter((row) => getRowWeight(row, unit) > 0) : rows
}

function parseDateForStatistics(value: unknown) {
  const parsed = parseDateLikeToIso(value)
  if (parsed) return parsed
  const match = String(value ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

function parseDateFromText(value: unknown) {
  const match = String(value ?? '').match(/(\d{2}\.\d{2}\.(?:\d{4}|\d{2}))/)
  return match ? parseDateForStatistics(match[1]) : null
}

function sumRows(rows: WeldRow[], unit: StatisticsUnit) {
  return rows.reduce((total, row) => total + getRowWeight(row, unit), 0)
}

function sumRowsByStatus(rows: WeldRow[], statuses: Array<string | null>, unit: StatisticsUnit, status: string) {
  return rows.reduce((total, row, index) => total + (statuses[index] === status ? getRowWeight(row, unit) : 0), 0)
}

function getLnkRequestDate(row: WeldRow, method: (typeof LNK_METHODS)[number]) {
  return parseDateForStatistics(row[method.requestDateKey]) ?? parseDateFromText(row[method.requestKey]) ?? parseDateForStatistics(row.lnkCreatedAt)
}

function getPstoRequestDate(row: WeldRow) {
  return parseDateForStatistics(row.pstoRequestDate) ?? parseDateFromText(row.pstoRequest) ?? parseDateForStatistics(row.pstoCreatedAt)
}

// Only this synchronous calculation owns these lookups. A new summary always
// reads fresh facts, including when the caller reuses and edits the same rows.
function createStatisticsControlReaders() {
  type Facts = Partial<Record<(typeof LNK_METHODS)[number]['resultKey'] | 'pstoNoNeed' | 'pstoClosed', boolean>>
  const byRow = new WeakMap<WeldRow, Facts>()
  const facts = (row: WeldRow) => {
    let value = byRow.get(row)
    if (!value) byRow.set(row, value = {})
    return value
  }

  function hasLnkClosedData(row: WeldRow, method: (typeof LNK_METHODS)[number]) {
    if (isStatisticsLnkNoNeed(row, method)) return false
    const result = String(row[method.resultKey] ?? '').trim().toLowerCase()
    return hasRealLnkResultValue(result) || result === 'годен (отменен)'
  }

  function hasStatisticsLnkRequest(row: WeldRow, method: (typeof LNK_METHODS)[number]) {
    if (!hasText(row[method.requestKey])) return false
    if (isStatisticsLnkNoNeed(row, method)) return false
    return !isCancelledControlValue(row[method.enabledKey]) || hasLnkClosedData(row, method)
  }

  function isStatisticsLnkActive(row: WeldRow, method: (typeof LNK_METHODS)[number]) {
    return isEnabledControlValue(row[method.enabledKey]) && !isStatisticsLnkNoNeed(row, method) &&
      (!isRevisionNotActual(row.revisionActuality) || hasLnkClosedData(row, method))
  }

  function isStatisticsLnkNoNeed(row: WeldRow, method: (typeof LNK_METHODS)[number]) {
    const cache = facts(row)
    return cache[method.resultKey] ??= String(getLnkDisplayValue(row, method.resultKey) ?? '').trim().toLowerCase() === 'нет потребности'
  }

  function isLnkRequestInRange(row: WeldRow, method: (typeof LNK_METHODS)[number], from: string, to: string) {
    if (!hasStatisticsLnkRequest(row, method)) return false
    return isIsoDateInRange(getLnkRequestDate(row, method), from, to)
  }

  function hasPstoClosedData(row: WeldRow) {
    const cache = facts(row)
    if (cache.pstoClosed !== undefined) return cache.pstoClosed
    const result = normalizeControlResultText(row.pstoResult)
    return cache.pstoClosed = !isStatisticsPstoNoNeed(row) && (result === 'проведено' || result === 'проведено (отменен)')
  }

  function hasStatisticsPstoRequest(row: WeldRow) {
    if (!hasText(row.pstoRequest)) return false
    if (isStatisticsPstoNoNeed(row)) return false
    return (
      !isCancelledControlValue(row.pstoRequired) ||
      hasPstoClosedData(row) ||
      hasCancelledPstoContinuation(row)
    )
  }

  function isStatisticsPstoActive(row: WeldRow) {
    return (
      isEnabledControlValue(row.pstoRequired) ||
      requiresPostHeatTreatmentCompletion(row) ||
      hasCancelledPstoContinuation(row)
    ) && !isStatisticsPstoNoNeed(row) && (!isRevisionNotActual(row.revisionActuality) || hasPstoClosedData(row))
  }

  function hasCancelledPstoContinuation(row: WeldRow) {
    if (!isCancelledControlValue(row.pstoRequired) || !hasText(row.pstoRequest)) return false
    return String(row.pstoResult ?? '').trim().toLocaleLowerCase('ru-RU') !== 'отменен'
  }

  function isStatisticsPstoNoNeed(row: WeldRow) {
    const cache = facts(row)
    return cache.pstoNoNeed ??= String(getPstoDisplayValue(row, 'pstoResult') ?? '').trim().toLowerCase() === 'нет потребности'
  }

  function isPstoRequestInRange(row: WeldRow, from: string, to: string) {
    if (!hasStatisticsPstoRequest(row)) return false
    return isIsoDateInRange(getPstoRequestDate(row), from, to)
  }

  function isStatisticsTvmtRequired(row: WeldRow) {
    return hasPstoClosedData(row)
  }

  function isStatisticsTvmtActive(row: WeldRow) {
    return isStatisticsTvmtRequired(row) && (!isRevisionNotActual(row.revisionActuality) || hasTvmtClosedData(row))
  }

  function hasStatisticsTvmtRequest(row: WeldRow) {
    return isStatisticsTvmtRequired(row) && hasText(row.tvmtRequest)
  }

  function hasTvmtClosedData(row: WeldRow) {
    return isStatisticsTvmtRequired(row) && normalizeTvmtStatisticsResult(row.tvmtResult) !== null
  }

  function isTvmtRequestInRange(row: WeldRow, from: string, to: string) {
    if (!hasStatisticsTvmtRequest(row)) return false
    const date = parseDateForStatistics(row.tvmtRequestDate) ??
      parseDateFromText(row.tvmtRequest) ??
      parseDateForStatistics(row.pstoCreatedAt)
    return isIsoDateInRange(date, from, to)
  }

  return { hasLnkClosedData, hasStatisticsLnkRequest, isStatisticsLnkActive, isLnkRequestInRange,
    hasPstoClosedData, hasStatisticsPstoRequest, isStatisticsPstoActive, isPstoRequestInRange,
    isStatisticsTvmtRequired, isStatisticsTvmtActive, hasStatisticsTvmtRequest, hasTvmtClosedData, isTvmtRequestInRange }
}

function normalizeTvmtStatisticsResult(value: unknown) {
  // Avoid locale machinery for the canonical values produced by workflows.
  const normalized = value === 'годен' || value === 'да' || value === 'не годен' || value == null || value === ''
    ? value : String(value).trim().toLocaleLowerCase('ru-RU')
  if (normalized === 'годен' || normalized === 'да') return 'good' as const
  if (normalized === 'не годен') return 'failed' as const
  return null
}

type StatisticsControlDynamicsDraft = Omit<
  StatisticsControlDynamicsBucket,
  'lnkRequestRowIds' | 'lnkClosedRowIds' | 'pstoRequestRowIds' | 'pstoClosedRowIds'
> & {
  lnkRequestRowIds: Set<number>
  lnkClosedRowIds: Set<number>
  pstoRequestRowIds: Set<number>
  pstoClosedRowIds: Set<number>
}

function buildControlDynamics(
  rows: WeldRow[],
  from: string,
  to: string,
  unit: StatisticsUnit,
  scaleSetting: StatisticsControlDynamicsScaleSetting,
  controls: ReturnType<typeof createStatisticsControlReaders>,
) {
  const { hasStatisticsLnkRequest, hasLnkClosedData, hasStatisticsPstoRequest, hasPstoClosedData } = controls
  const dailyBuckets = new Map<string, StatisticsControlDynamicsDraft>()
  const add = (
    date: string | null,
    metric: 'lnkRequests' | 'lnkClosed' | 'pstoRequests' | 'pstoClosed',
    rowIdsKey: 'lnkRequestRowIds' | 'lnkClosedRowIds' | 'pstoRequestRowIds' | 'pstoClosedRowIds',
    row: WeldRow,
  ) => {
    if (!date || !isIsoDateInRange(date, from, to)) return
    const value = getRowWeight(row, unit)
    if (value <= 0) return
    const bucket = dailyBuckets.get(date) ?? {
      date,
      dateTo: date,
      lnkRequests: 0,
      lnkClosed: 0,
      pstoRequests: 0,
      pstoClosed: 0,
      lnkRequestRowIds: new Set<number>(),
      lnkClosedRowIds: new Set<number>(),
      pstoRequestRowIds: new Set<number>(),
      pstoClosedRowIds: new Set<number>(),
    }
    bucket[metric] += value
    bucket[rowIdsKey].add(row.id)
    dailyBuckets.set(date, bucket)
  }

  for (const row of rows) {
    for (const method of LNK_METHODS) {
      if (hasStatisticsLnkRequest(row, method)) {
        add(getLnkRequestDate(row, method), 'lnkRequests', 'lnkRequestRowIds', row)
      }
      if (hasLnkClosedData(row, method)) {
        add(parseDateForStatistics(row[method.conclusionDateKey]), 'lnkClosed', 'lnkClosedRowIds', row)
      }
    }
    if (hasStatisticsPstoRequest(row)) {
      add(getPstoRequestDate(row), 'pstoRequests', 'pstoRequestRowIds', row)
    }
    if (hasPstoClosedData(row)) {
      add(parseDateForStatistics(row.pstoDate), 'pstoClosed', 'pstoClosedRowIds', row)
    }
  }

  return groupStatisticsControlDynamics(dailyBuckets.values(), from, to, scaleSetting)
}

export function groupStatisticsControlDynamics(
  dailyBuckets: Iterable<StatisticsControlDynamicsDraft | StatisticsControlDynamicsBucket>,
  from: string,
  to: string,
  scaleSetting: StatisticsControlDynamicsScaleSetting,
) {
  const daily = Array.from(dailyBuckets).sort((left, right) => left.date.localeCompare(right.date))
  const scale = scaleSetting === 'auto'
    ? resolveAutomaticControlDynamicsScale(daily, from, to)
    : scaleSetting
  const groupedBuckets = new Map<string, StatisticsControlDynamicsDraft>()

  for (const dailyBucket of daily) {
    const range = getControlDynamicsBucketRange(dailyBucket.date, scale)
    const bucket = groupedBuckets.get(range.from) ?? {
      date: range.from,
      dateTo: range.to,
      lnkRequests: 0,
      lnkClosed: 0,
      pstoRequests: 0,
      pstoClosed: 0,
      lnkRequestRowIds: new Set<number>(),
      lnkClosedRowIds: new Set<number>(),
      pstoRequestRowIds: new Set<number>(),
      pstoClosedRowIds: new Set<number>(),
    }
    bucket.lnkRequests += dailyBucket.lnkRequests
    bucket.lnkClosed += dailyBucket.lnkClosed
    bucket.pstoRequests += dailyBucket.pstoRequests
    bucket.pstoClosed += dailyBucket.pstoClosed
    addIds(bucket.lnkRequestRowIds, dailyBucket.lnkRequestRowIds)
    addIds(bucket.lnkClosedRowIds, dailyBucket.lnkClosedRowIds)
    addIds(bucket.pstoRequestRowIds, dailyBucket.pstoRequestRowIds)
    addIds(bucket.pstoClosedRowIds, dailyBucket.pstoClosedRowIds)
    groupedBuckets.set(range.from, bucket)
  }

  return {
    scale,
    buckets: Array.from(groupedBuckets.values())
      .sort((left, right) => left.date.localeCompare(right.date))
      .map((bucket) => ({
        ...bucket,
        lnkRequestRowIds: toSortedIds(bucket.lnkRequestRowIds),
        lnkClosedRowIds: toSortedIds(bucket.lnkClosedRowIds),
        pstoRequestRowIds: toSortedIds(bucket.pstoRequestRowIds),
        pstoClosedRowIds: toSortedIds(bucket.pstoClosedRowIds),
      })),
  }
}

function resolveAutomaticControlDynamicsScale(
  buckets: readonly { date: string }[],
  from: string,
  to: string,
): StatisticsControlDynamicsScale {
  const firstDate = parseIsoDateUtc(from) ?? parseIsoDateUtc(buckets[0]?.date)
  const lastDate = parseIsoDateUtc(to) ?? parseIsoDateUtc(buckets[buckets.length - 1]?.date)
  if (!firstDate || !lastDate || lastDate < firstDate) return 'day'
  const days = Math.floor((lastDate.getTime() - firstDate.getTime()) / 86_400_000) + 1
  if (days <= 31) return 'day'
  if (days <= 210) return 'week'
  if (days <= 1_095) return 'month'
  if (days <= 3_650) return 'quarter'
  return 'year'
}

function getControlDynamicsBucketRange(date: string, scale: StatisticsControlDynamicsScale) {
  const value = parseIsoDateUtc(date) ?? new Date(0)
  const start = new Date(value)
  const end = new Date(value)
  if (scale === 'week') {
    const daysFromMonday = (start.getUTCDay() + 6) % 7
    start.setUTCDate(start.getUTCDate() - daysFromMonday)
    end.setTime(start.getTime())
    end.setUTCDate(start.getUTCDate() + 6)
  } else if (scale === 'month') {
    start.setUTCDate(1)
    end.setUTCMonth(start.getUTCMonth() + 1, 0)
  } else if (scale === 'quarter') {
    const quarterStartMonth = Math.floor(start.getUTCMonth() / 3) * 3
    start.setUTCMonth(quarterStartMonth, 1)
    end.setUTCFullYear(start.getUTCFullYear(), quarterStartMonth + 3, 0)
  } else if (scale === 'year') {
    start.setUTCMonth(0, 1)
    end.setUTCMonth(11, 31)
  }
  return { from: formatIsoDateUtc(start), to: formatIsoDateUtc(end) }
}

function parseIsoDateUtc(value: string | undefined) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) ? date : null
}

function formatIsoDateUtc(value: Date) {
  return value.toISOString().slice(0, 10)
}

function addIds(target: Set<number>, source: Iterable<number>) {
  for (const id of source) target.add(id)
}

function toSortedIds(rowIds: ReadonlySet<number>) {
  return Array.from(rowIds).sort((left, right) => left - right)
}

function getRowWeight(row: WeldRow, unit: StatisticsUnit) {
  if (unit === 'joints') return 1
  const value = Number(String(row.wdi ?? '').replace(',', '.'))
  return Number.isFinite(value) && value > 0 ? value : 0
}

function getStatisticsRowId(row: WeldRow) {
  const id = Number(row.id)
  return Number.isInteger(id) && id > 0 ? id : null
}

function hasGoodDuplicateControl(row: WeldRow) {
  return (row.duplicateControls ?? []).some((control) => control.result === 'годен')
}

function hasRejectedDuplicateControl(row: WeldRow) {
  return (row.duplicateControls ?? []).some((control) => control.result === 'ремонт' || control.result === 'вырез')
}

function isCompletedRepeatedJoint(row: WeldRow, systemIndexSettings?: SystemIndexSettings) {
  if (!hasText(row.weldDate)) return false
  return parseJointChainName(String(row.joint ?? ''), systemIndexSettings).segments.length > 0
}

export function getPercent(value: number, total: number) {
  return total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0
}

function formatDateInputValue(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value)
}
