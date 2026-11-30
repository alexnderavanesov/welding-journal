import { parseDateLikeToIso } from '@/lib/date-format'
import { getStatisticalMaterialGroup } from '@/lib/weld-material-groups'
import type { WeldRow } from '@/lib/dispatcher-types'
import { parseJointChainName } from '@/lib/joint-chain'
import type { StatisticsUnit } from '@/lib/statistics-summary'
import { calculateFinalStatus, normalizeFinalStatus } from '@/lib/weld-status'
import { getConfiguredBaseJointType, type SystemIndexSettings } from '@/lib/system-index-settings'
import type { WelderStampRecord } from '@/lib/welder-stamp-types'

export type StatisticsWelderStamp = Pick<WelderStampRecord, 'naksStamp' | 'internalStamp' | 'welderName'>

export type WelderStatisticsJointFilter = 'all' | 'f' | 's'

export type WelderStatisticsBucket = {
  date: string
  total: number
  joints: number
  rowIds: number[]
}

export type WelderStatisticsGroupSummary = {
  key: string
  total: number
  good: number
  waitingRequest: number
  waitingControl: number
  rejected: number
}

type WelderStatisticsBucketDraft = Omit<WelderStatisticsBucket, 'rowIds'> & {
  rowIds: Set<number>
}

export type WelderStatisticsRow = {
  stamp: string
  welderName: string
  searchStamps: string[]
  total: number
  good: number
  waitingRequest: number
  waitingControl: number
  rejected: number
  defectPercent: number
  fTotal: number
  sTotal: number
  fGood: number
  sGood: number
  fWaitingRequest: number
  sWaitingRequest: number
  fWaitingControl: number
  sWaitingControl: number
  fRejected: number
  sRejected: number
  rowIds: number[]
  goodRowIds: number[]
  waitingRequestRowIds: number[]
  waitingControlRowIds: number[]
  rejectedRowIds: number[]
  daily: WelderStatisticsBucket[]
  materialGroups: WelderStatisticsGroupSummary[]
}

type WelderStatisticsDraftRow = Omit<
  WelderStatisticsRow,
  | 'searchStamps'
  | 'rowIds'
  | 'goodRowIds'
  | 'waitingRequestRowIds'
  | 'waitingControlRowIds'
  | 'rejectedRowIds'
  | 'daily'
  | 'materialGroups'
> & {
  rowIdSet: Set<number>
  goodRowIdSet: Set<number>
  waitingRequestRowIdSet: Set<number>
  waitingControlRowIdSet: Set<number>
  rejectedRowIdSet: Set<number>
  dailyMap: Map<string, WelderStatisticsBucketDraft>
  materialGroupMap: Map<string, WelderStatisticsGroupSummary>
}

export type WelderStatisticsSummary = {
  rows: WelderStatisticsRow[]
  totalWelders: number
  total: number
  good: number
  waitingRequest: number
  waitingControl: number
  rejected: number
  defectPercent: number
  fTotal: number
  sTotal: number
  fGood: number
  sGood: number
  fWaitingRequest: number
  sWaitingRequest: number
  fWaitingControl: number
  sWaitingControl: number
  fRejected: number
  sRejected: number
}

export function buildWelderStatisticsSummary(
  rows: WeldRow[],
  welderStamps: StatisticsWelderStamp[],
  from: string,
  to: string,
  unit: StatisticsUnit,
  jointFilter: WelderStatisticsJointFilter = 'all',
  systemIndexSettings?: SystemIndexSettings,
): WelderStatisticsSummary {
  const accumulator = createWelderStatisticsAccumulator(welderStamps, from, to, unit, jointFilter, systemIndexSettings)
  accumulator.add(rows)
  return accumulator.finish()
}

export function createWelderStatisticsAccumulator(
  welderStamps: StatisticsWelderStamp[],
  from: string,
  to: string,
  unit: StatisticsUnit,
  jointFilter: WelderStatisticsJointFilter = 'all',
  systemIndexSettings?: SystemIndexSettings,
) {
  const stampLabels = buildWelderStampLabelMap(welderStamps)
  const searchStampsByLabel = buildWelderSearchStampMap(welderStamps, stampLabels)
  const welderNames = buildWelderNameMap(welderStamps)
  const stats = new Map<string, WelderStatisticsDraftRow>()

  function add(rows: readonly WeldRow[]) {
    for (const row of rows) {
      if (!isDateInRange(row.weldDate, from, to) || !matchesJointFilter(row, jointFilter, systemIndexSettings)) continue
      const rowWeight = getRowWeight(row, unit)
      if (rowWeight <= 0) continue

      const uniqueStamps = new Map<string, string>()
      for (const raw of [row.stamp1KFact, row.stamp1ZFact]) {
        const value = String(raw ?? '').trim()
        if (!value || value.toLocaleLowerCase('ru') === 'пусто') continue
        const stamp = getWelderStampLabel(value, stampLabels)
        uniqueStamps.set(normalizeStamp(stamp), stamp)
      }
      if (!uniqueStamps.size) continue
      // Only dated joints contribute. The cross-row repair status applies to unwelded joints.
      const status = normalizeFinalStatus(calculateFinalStatus(row)) ?? ''
      const jointType = getJointType(row, systemIndexSettings)
      for (const stamp of uniqueStamps.values()) {
        const welderName = getWelderName(stamp, stamp, welderNames)
        addWelderStat(stats, stamp, welderName, rowWeight / uniqueStamps.size, status, jointType, row)
      }
    }
  }

  return { add, finish: () => finishWelderStatistics(stats, searchStampsByLabel) }
}

function finishWelderStatistics(stats: Map<string, WelderStatisticsDraftRow>, searchStampsByLabel: Map<string, string[]>): WelderStatisticsSummary {
  const resultRows = Array.from(stats.values()).map((row) => {
    const {
      dailyMap,
      materialGroupMap,
      rowIdSet,
      goodRowIdSet,
      waitingRequestRowIdSet,
      waitingControlRowIdSet,
      rejectedRowIdSet,
      ...base
    } = row

    return {
      ...base,
      searchStamps: searchStampsByLabel.get(normalizeStamp(row.stamp)) ?? [row.stamp],
      rowIds: toSortedRowIds(rowIdSet),
      goodRowIds: toSortedRowIds(goodRowIdSet),
      waitingRequestRowIds: toSortedRowIds(waitingRequestRowIdSet),
      waitingControlRowIds: toSortedRowIds(waitingControlRowIdSet),
      rejectedRowIds: toSortedRowIds(rejectedRowIdSet),
      defectPercent: getPercent(row.rejected, row.good + row.rejected),
      daily: Array.from(dailyMap.values())
        .map(({ rowIds, ...bucket }) => ({ ...bucket, joints: rowIds.size, rowIds: toSortedRowIds(rowIds) }))
        .sort((left, right) => left.date.localeCompare(right.date)),
      materialGroups: Array.from(materialGroupMap.values())
        .sort((left, right) => right.total - left.total || left.key.localeCompare(right.key, 'ru', { numeric: true })),
    }
  })

  resultRows.sort(
    (left, right) =>
      left.defectPercent - right.defectPercent ||
      left.rejected - right.rejected ||
      right.total - left.total ||
      left.stamp.localeCompare(right.stamp, 'ru', { numeric: true }),
  )

  const total = resultRows.reduce(
    (summary, row) => ({
      total: summary.total + row.total,
      good: summary.good + row.good,
      waitingRequest: summary.waitingRequest + row.waitingRequest,
      waitingControl: summary.waitingControl + row.waitingControl,
      rejected: summary.rejected + row.rejected,
      fTotal: summary.fTotal + row.fTotal,
      sTotal: summary.sTotal + row.sTotal,
      fGood: summary.fGood + row.fGood,
      sGood: summary.sGood + row.sGood,
      fWaitingRequest: summary.fWaitingRequest + row.fWaitingRequest,
      sWaitingRequest: summary.sWaitingRequest + row.sWaitingRequest,
      fWaitingControl: summary.fWaitingControl + row.fWaitingControl,
      sWaitingControl: summary.sWaitingControl + row.sWaitingControl,
      fRejected: summary.fRejected + row.fRejected,
      sRejected: summary.sRejected + row.sRejected,
    }),
    {
      total: 0,
      good: 0,
      waitingRequest: 0,
      waitingControl: 0,
      rejected: 0,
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
    },
  )

  return {
    rows: resultRows,
    totalWelders: resultRows.length,
    ...total,
    defectPercent: getPercent(total.rejected, total.good + total.rejected),
  }
}

function addWelderStat(
  stats: Map<string, WelderStatisticsDraftRow>,
  stamp: string,
  welderName: string,
  value: number,
  status: string,
  jointType: 'f' | 's' | null,
  sourceRow: WeldRow,
) {
  const key = normalizeStamp(stamp)
  const row =
    stats.get(key) ??
    ({
      stamp,
      welderName,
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
      rowIdSet: new Set<number>(),
      goodRowIdSet: new Set<number>(),
      waitingRequestRowIdSet: new Set<number>(),
      waitingControlRowIdSet: new Set<number>(),
      rejectedRowIdSet: new Set<number>(),
      dailyMap: new Map<string, WelderStatisticsBucketDraft>(),
      materialGroupMap: new Map<string, WelderStatisticsGroupSummary>(),
    } satisfies WelderStatisticsDraftRow)

  if (!row.welderName && welderName) row.welderName = welderName
  row.rowIdSet.add(sourceRow.id)
  row.total += value
  if (jointType === 'f') row.fTotal += value
  if (jointType === 's') row.sTotal += value
  if (status === 'годен') {
    row.goodRowIdSet.add(sourceRow.id)
    row.good += value
    if (jointType === 'f') row.fGood += value
    if (jointType === 's') row.sGood += value
  }
  if ((status === 'ожидает заявку' || status === 'ожидает заявку до ТО')) {
    row.waitingRequestRowIdSet.add(sourceRow.id)
    row.waitingRequest += value
    if (jointType === 'f') row.fWaitingRequest += value
    if (jointType === 's') row.sWaitingRequest += value
  }
  if (['ожидает нк', 'ожидает нк до то'].includes(status.toLowerCase())) {
    row.waitingControlRowIdSet.add(sourceRow.id)
    row.waitingControl += value
    if (jointType === 'f') row.fWaitingControl += value
    if (jointType === 's') row.sWaitingControl += value
  }
  if (status === 'не годен') {
    row.rejectedRowIdSet.add(sourceRow.id)
    row.rejected += value
    if (jointType === 'f') row.fRejected += value
    if (jointType === 's') row.sRejected += value
  }
  addWelderDetail(row, sourceRow, value, status)
  stats.set(key, row)
}

function toSortedRowIds(rowIds: ReadonlySet<number>) {
  return Array.from(rowIds).sort((left, right) => left - right)
}

function addWelderDetail(row: WelderStatisticsDraftRow, sourceRow: WeldRow, value: number, status: string) {
  const weldDate = parseDateForStatistics(sourceRow.weldDate)
  if (weldDate) {
    const current = row.dailyMap.get(weldDate) ?? { date: weldDate, total: 0, joints: 0, rowIds: new Set<number>() }
    current.total += value
    current.rowIds.add(sourceRow.id)
    row.dailyMap.set(weldDate, current)
  }

  const materialGroup = displayValue(getStatisticalMaterialGroup(sourceRow.materialGroup))
  const group = row.materialGroupMap.get(materialGroup) ?? {
    key: materialGroup,
    total: 0,
    good: 0,
    waitingRequest: 0,
    waitingControl: 0,
    rejected: 0,
  }
  group.total += value
  if (status === 'годен') group.good += value
  if ((status === 'ожидает заявку' || status === 'ожидает заявку до ТО')) group.waitingRequest += value
  if (['ожидает нк', 'ожидает нк до то'].includes(status.toLowerCase())) group.waitingControl += value
  if (status === 'не годен') group.rejected += value
  row.materialGroupMap.set(materialGroup, group)
}

function matchesJointFilter(row: WeldRow, filter: WelderStatisticsJointFilter, systemIndexSettings?: SystemIndexSettings) {
  if (filter === 'all') return true
  return getJointType(row, systemIndexSettings) === filter
}

function getJointType(row: WeldRow, systemIndexSettings?: SystemIndexSettings): 'f' | 's' | null {
  const baseJoint = parseJointChainName(String(row.joint ?? ''), systemIndexSettings).base.trim().toUpperCase()
  return getConfiguredBaseJointType(baseJoint, systemIndexSettings)
}

/** Shared aliases and names for a compact statistics view without F/S or detail data. */
export function buildWelderIdentityLookup(records: StatisticsWelderStamp[]) {
  const labels = buildWelderStampLabelMap(records), names = buildWelderNameMap(records)
  return (rawStamp: string) => {
    const stamp = getWelderStampLabel(rawStamp, labels)
    return { stamp, welderName: getWelderName(rawStamp, stamp, names) }
  }
}

function buildWelderStampLabelMap(records: StatisticsWelderStamp[]) {
  const map = new Map<string, string>()

  for (const record of records) {
    const naksStamp = record.naksStamp.trim()
    if (naksStamp && !map.has(normalizeStamp(naksStamp))) map.set(normalizeStamp(naksStamp), naksStamp)
  }

  for (const record of records) {
    const naksStamp = record.naksStamp.trim()
    const internalStamp = record.internalStamp.trim()
    const label = naksStamp || internalStamp
    if (!label) continue

    if (internalStamp && !map.has(normalizeStamp(internalStamp))) map.set(normalizeStamp(internalStamp), label)
  }

  return map
}

function buildWelderNameMap(records: StatisticsWelderStamp[]) {
  const map = new Map<string, string>()

  for (const record of records) {
    const name = record.welderName.trim()
    if (!name) continue

    const naksStamp = record.naksStamp.trim()
    if (naksStamp && !map.has(normalizeStamp(naksStamp))) map.set(normalizeStamp(naksStamp), name)
  }

  for (const record of records) {
    const name = record.welderName.trim()
    if (!name) continue

    const internalStamp = record.internalStamp.trim()
    if (internalStamp && !map.has(normalizeStamp(internalStamp))) map.set(normalizeStamp(internalStamp), name)
  }

  return map
}

function buildWelderSearchStampMap(records: StatisticsWelderStamp[], labels: Map<string, string>) {
  const aliases = new Map<string, Set<string>>()

  for (const record of records) {
    for (const rawStamp of [record.naksStamp, record.internalStamp]) {
      const stamp = rawStamp.trim()
      if (!stamp) continue
      const label = getWelderStampLabel(stamp, labels)
      const current = aliases.get(normalizeStamp(label)) ?? new Set<string>()
      current.add(stamp)
      aliases.set(normalizeStamp(label), current)
    }
  }

  return new Map(
    Array.from(aliases.entries()).map(([label, stamps]) => [
      label,
      Array.from(stamps).sort((left, right) => left.localeCompare(right, 'ru', { numeric: true })),
    ]),
  )
}

function getWelderStampLabel(rawStamp: string, labels: Map<string, string>) {
  return labels.get(normalizeStamp(rawStamp)) ?? rawStamp
}

function getWelderName(rawStamp: string, stamp: string, names: Map<string, string>) {
  return names.get(normalizeStamp(rawStamp)) ?? names.get(normalizeStamp(stamp)) ?? ''
}

function normalizeStamp(value: string) {
  return value.trim().toUpperCase()
}

function getRowWeight(row: WeldRow, unit: StatisticsUnit) {
  if (unit === 'joints') return 1
  const value = Number(String(row.wdi ?? '').replace(',', '.'))
  return Number.isFinite(value) && value > 0 ? value : 0
}

function isDateInRange(value: unknown, from: string, to: string) {
  const date = parseDateForStatistics(value)
  if (!date) return false
  return (!from || date >= from) && (!to || date <= to)
}

function parseDateForStatistics(value: unknown) {
  const parsed = parseDateLikeToIso(value)
  if (parsed) return parsed
  const match = String(value ?? '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null
}

function displayValue(value: unknown, fallback = 'Без группы') {
  const text = String(value ?? '').trim()
  return text || fallback
}

function getPercent(value: number, total: number) {
  return total > 0 ? Math.min(100, Math.max(0, (value / total) * 100)) : 0
}
