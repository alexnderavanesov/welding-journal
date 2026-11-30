import {
  buildStatisticsSummary,
  getPercent,
  groupStatisticsControlDynamics,
  type StatisticsControlDynamicsBucket,
  type StatisticsControlDynamicsScaleSetting,
  type StatisticsMethodRowIds,
  type StatisticsMethodSummary,
  type StatisticsSummary,
} from '@/lib/statistics-summary'

const summaryCounts = [
  'backlogTotal', 'backlogWaitingWeld', 'backlogWaitingRepair', 'totalRows', 'welded',
  'good', 'rejected', 'rejectedJointCount', 'duplicateGood', 'duplicateRejected', 'waitingWeld',
  'waitingRequest', 'waitingControl', 'waitingRepair', 'completedRepairs',
  'lnkRequiredRequests', 'lnkCreatedRequests', 'lnkRequests', 'lnkClosed', 'lnkTotalClosed',
  'pstoRequiredRequests', 'pstoCreatedRequests', 'pstoRequests', 'pstoClosed', 'pstoTotalClosed',
] as const

const methodCounts = [
  'requiredRequests', 'createdRequests', 'requests', 'closed', 'totalClosed', 'closedWithoutRequest',
  'pending', 'waitingRequest', 'waitingControl', 'good', 'rejected', 'goodFromClosedRequests', 'rejectedFromClosedRequests',
] as const

// A new metric must either be added across batches or calculated from the final totals.
type DerivedMetrics<T, Added extends keyof T> = {
  [K in keyof T as T[K] extends number ? Exclude<K, Added> : never]: number
}

const emptyDynamicsCounts = {
  lnkRequests: 0, lnkClosed: 0, pstoRequests: 0, pstoClosed: 0,
} satisfies DerivedMetrics<StatisticsControlDynamicsBucket, never>
const dynamicsCounts = Object.keys(emptyDynamicsCounts) as (keyof typeof emptyDynamicsCounts)[]
const dynamicsIds = ['lnkRequestRowIds', 'lnkClosedRowIds', 'pstoRequestRowIds', 'pstoClosedRowIds'] as const

function appendIds(target: number[], source: readonly number[]) {
  for (const id of source) target.push(id)
}

function addMethod(target: StatisticsMethodSummary, source: StatisticsMethodSummary) {
  for (const key of methodCounts) target[key] += source[key]
  for (const key of Object.keys(target.rowIds) as (keyof StatisticsMethodRowIds)[]) {
    appendIds(target.rowIds[key], source.rowIds[key])
  }
}

function finishMethod(method: StatisticsMethodSummary) {
  Object.assign(method, {
    requestCoveragePercent: getPercent(method.createdRequests, method.requiredRequests),
    closurePercent: getPercent(method.closed, method.requests),
  } satisfies DerivedMetrics<StatisticsMethodSummary, typeof methodCounts[number]>)
  // Each input method already deduplicates IDs and batches have disjoint row IDs.
  for (const ids of Object.values(method.rowIds)) ids.sort((left, right) => left - right)
}

/** Batches must cover disjoint joints selected for the same request and use day-scale dynamics.
 * Consume their counts and drilldown IDs immediately. No weld row survives add(). */
export function createStatisticsSummaryAccumulator() {
  const summary = buildStatisticsSummary([], '', '', 'joints')
  const days = new Map<string, StatisticsControlDynamicsBucket>()
  return {
    add(batch: StatisticsSummary) {
      if (batch.controlDynamicsScale !== 'day') throw new Error('Ожидается дневная динамика контроля')
      for (const key of summaryCounts) summary[key] += batch[key]
      for (const [index, method] of batch.methods.entries()) addMethod(summary.methods[index], method)
      addMethod(summary.pstoMethod, batch.pstoMethod)
      addMethod(summary.tvmtMethod, batch.tvmtMethod)
      for (const part of batch.controlDynamics) {
        let day = days.get(part.date)
        if (!day) {
          day = { date: part.date, dateTo: part.date, ...emptyDynamicsCounts,
            lnkRequestRowIds: [], lnkClosedRowIds: [], pstoRequestRowIds: [], pstoClosedRowIds: [] }
          days.set(part.date, day)
        }
        for (const key of dynamicsCounts) day[key] += part[key]
        for (const key of dynamicsIds) appendIds(day[key], part[key])
      }
    },
    finish(from: string, to: string, scaleSetting: StatisticsControlDynamicsScaleSetting): StatisticsSummary {
      Object.assign(summary, {
        weldedShare: getPercent(summary.welded, summary.totalRows),
        qualityPercent: getPercent(summary.good, summary.good + summary.rejected),
        lnkRequestCoveragePercent: getPercent(summary.lnkCreatedRequests, summary.lnkRequiredRequests),
        lnkClosurePercent: getPercent(summary.lnkClosed, summary.lnkRequests),
        pstoRequestCoveragePercent: getPercent(summary.pstoCreatedRequests, summary.pstoRequiredRequests),
        pstoClosurePercent: getPercent(summary.pstoClosed, summary.pstoRequests),
      } satisfies DerivedMetrics<StatisticsSummary, typeof summaryCounts[number]>)
      for (const method of summary.methods) finishMethod(method)
      finishMethod(summary.pstoMethod)
      finishMethod(summary.tvmtMethod)
      const dynamics = groupStatisticsControlDynamics(days.values(), from, to, scaleSetting)
      summary.controlDynamics = dynamics.buckets
      summary.controlDynamicsScale = dynamics.scale
      return summary
    },
  }
}
