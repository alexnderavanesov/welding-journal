import { summarizeLineCoverage, type LineSummaryRow } from './line-summary'
import type { StatisticsServerResult, StatisticsTab } from './statistics-server-summary'
import type { WelderStatisticsRow } from './welder-statistics-summary'

type Report = 'weldingJournal' | 'lnk' | 'heatTreatment'
type Metric = { key: string; label: string; rows: number[]; report: Report }
const fields: Record<string, string> = {
  requiredRequests: 'Требуется', createdRequests: 'Заявлено', requests: 'Заявок', closed: 'Закрыто',
  totalClosed: 'Всего заключений', closedWithoutRequest: 'Заключения без заявки', waitingRequest: 'Ожидает заявку',
  waitingControl: 'Ожидает контроль', good: 'Годен', rejected: 'Не годен', unofficial: 'Неофициальные',
  duplicateGood: 'Годен по дублю', duplicateRejected: 'Не годен по дублю', waitingRepair: 'Ожидает ремонт', waitingWeld: 'Ожидает сварку',
  backlog: 'Всего в остатке', backlogWaitingWeld: 'В остатке · ожидает сварку', backlogWaitingRepair: 'В остатке · ожидает ремонт',
  physical: 'Физические опоры', produced: 'Основной объём', repairs: 'Ремонтные записи', all: 'Все стыки',
}
const methods: Record<string, string> = { ВИК: 'vik', РК: 'rk', УЗК: 'uzk', ПВК: 'pvk' }

function* rowMetrics(prefix: string, label: string, values: Record<string, number[]> | undefined, report: Report): Generator<Metric> {
  for (const [field, rows] of Object.entries(values ?? {})) {
    yield { key: prefix + '-' + field, label: label + ' · ' + (fields[field] ?? field), rows, report }
  }
}

// Only walk the active tab, and only when a metric is opened. Match array
// identity on click: two different indicators may happen to contain equal IDs.
export function resolveStatisticsMetric(tab: StatisticsTab, data: StatisticsServerResult, value: string | number[],
  welders: WelderStatisticsRow[], lines: LineSummaryRow[]): Metric | undefined {
  function* available(): Generator<Metric> {
    if (tab === 'general' || tab === 'lnk' || tab === 'psto') {
      yield* rowMetrics('state', 'Состояние стыков', { ...data.generalStateRowIds, unofficial: data.unofficialRowIds }, 'weldingJournal')
    }
    if (tab === 'lnk' || tab === 'psto') {
      const report = tab === 'lnk' ? 'lnk' : 'heatTreatment'
      const controlMethods = tab === 'lnk' ? (data.summary.methods ?? []).map(method => [methods[method.code], method.code, method] as const)
        : [['psto', 'ПСТО', data.summary.pstoMethod], ['tvmt', 'ТВМТ', data.summary.tvmtMethod]] as const
      for (const [key, label, method] of controlMethods) if (key && method) yield* rowMetrics(key, label, method.rowIds, report)
      for (const bucket of data.summary.controlDynamics ?? []) yield* rowMetrics('dynamics-' + bucket.date, bucket.date,
        { requests: tab === 'lnk' ? bucket.lnkRequestRowIds : bucket.pstoRequestRowIds, closed: tab === 'lnk' ? bucket.lnkClosedRowIds : bucket.pstoClosedRowIds }, report)
      if (tab === 'lnk' && typeof value === 'string' && value.startsWith('lnk-')) {
        const field = value.slice(4)
        if (['requiredRequests', 'createdRequests', 'requests', 'closed', 'waitingRequest', 'waitingControl', 'good', 'rejected'].includes(field)) {
          const rows = data.summary.methods.filter(method => Object.hasOwn(methods, method.code)).flatMap(method => method.rowIds[field as keyof typeof method.rowIds])
          yield { key: value, label: 'ЛНК · ' + fields[field], report, rows: unique(rows) }
        }
      }
    } else if (tab === 'supports' && data.supportSummary) {
      yield* rowMetrics('support', 'Опоры', data.supportSummary.rowIds, 'weldingJournal')
      for (const month of data.supportSummary.months) yield* rowMetrics('support-' + month.month, 'Опоры · ' + month.month, month.rowIds, 'weldingJournal')
    } else if (tab === 'welders') {
      if (typeof value === 'string') {
        const groups = { 'welders-all': () => welders.flatMap(row => row.rowIds), 'welders-controlled': () => welders.flatMap(row => [...row.goodRowIds, ...row.rejectedRowIds]), 'welders-rejected': () => welders.flatMap(row => row.rejectedRowIds) }
        const labels = { 'welders-all': 'Все стыки', 'welders-controlled': 'Проконтролировано', 'welders-rejected': 'Не годен' }
        if (Object.hasOwn(groups, value)) { const key = value as keyof typeof groups; yield { key, label: 'Сварщики · ' + labels[key], rows: unique(groups[key]()), report: 'weldingJournal' } }
      }
      for (const row of welders) {
        yield* rowMetrics('welder-' + encodeURIComponent(row.stamp), row.stamp, { all: row.rowIds, rejected: row.rejectedRowIds }, 'weldingJournal')
        for (const day of row.daily) yield* rowMetrics('welder-day-' + encodeURIComponent(row.stamp) + '-' + day.date, row.stamp + ' · ' + day.date, { all: day.rowIds }, 'weldingJournal')
      }
    } else if (tab === 'lineSummary') {
      if (value === 'lines-complete' || value === 'lines-remaining' || value === 'lines-welded') {
        const { completedLineKeys } = summarizeLineCoverage(lines)
        const rows = lines.flatMap(row => value === 'lines-welded' ? row.completedRowIds : value === 'lines-complete'
          ? completedLineKeys.has(row.lineKey) ? row.rowIds : [] : completedLineKeys.has(row.lineKey) ? [] : row.remainingRowIds)
        yield { key: value, label: value === 'lines-welded' ? 'Выполненные стыки' : value === 'lines-complete' ? 'Полностью сваренные линии' : 'Остаток по линиям', rows: unique(rows), report: 'weldingJournal' }
      }
      for (const row of lines) yield* rowMetrics('line-' + encodeURIComponent(row.key), row.line, { all: row.rowIds }, 'weldingJournal')
    }
  }
  for (const metric of available()) if (typeof value === 'string' ? metric.key === value : metric.rows === value) return metric
}

function unique(ids: number[]) {
  return [...new Set(ids)].sort((left, right) => left - right)
}
