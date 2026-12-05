import { useSearchHistory } from '@/lib/use-search-history'
import { resolveStatisticsMetric } from '@/lib/statistics-metric-location'
import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import { overflowTitle } from '@/lib/overflow-title'
import { SupportStatisticsPanel } from './support-statistics-panel'
import { buildSupportStatisticsReport, emptySupportStatistics, type SupportStatisticsSummary, type SupportWelderStatisticsRow } from '@/lib/support-statistics'
import { useAccess } from '@/lib/security-context'
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Download,
  FlaskConical,
  FileText,
  MapPin,
  Gauge,
  LineChart,
  Minus,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  TimerReset,
  UserRound,
  Users,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ReadOnlyGrid } from './read-only-grid'
import type { ColDef, ICellRendererParams } from 'ag-grid-community'
import { LineProgramPage } from '@/components/line-program-page'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { StatisticsScopeFilter } from './statistics-scope-filter'
import { isModalDialogOpen } from '@/lib/modal-layer'
import { formatDisplayDate } from '@/lib/date-format'
import {
  formatPercent,
  formatStatisticValue,
  formatGeneralStatisticValue,
  formatGeneralRejectedDetail,
  getDefaultStatisticsPeriod,
  getStatisticRatioPercent,
  getStatisticsPeriodPresetSelection,
  type StatisticsControlDynamicsScale,
  type StatisticsControlDynamicsScaleSetting,
  type StatisticsMethodSummary,
  type StatisticsPeriodPreset,
  type StatisticsStateRowIds,
  type StatisticsSummary,
  type StatisticsUnit,
} from '@/lib/statistics-summary'
import { summarizeLineCoverage, lineSchemePercent, formatSchemeCoveragePercent, type LineSummary, type LineSummaryRow } from '@/lib/line-summary'
import { summarizeLineGridRows, summarizeWelderGridRows } from '@/lib/statistics-grid-summary'
import {
  type PercentageLineNavigationOutcome,
  type PercentageLineNavigationRequest,
} from '@/lib/percentage-line-navigation'
import {
  type WelderStatisticsJointFilter,
  type WelderStatisticsRow,
  type WelderStatisticsSummary,
} from '@/lib/welder-statistics-summary'
import {
  WELDING_DYNAMICS_MISSING_MATERIAL_GROUP_KEY,
  WELDING_DYNAMICS_MISSING_PROJECT_GROUP_KEY,
  WELDING_DYNAMICS_OTHER_MATERIAL_GROUP_KEY,
  WELDING_DYNAMICS_OTHER_PROJECT_GROUP_KEY,
  formatWeldingDynamicsBucketHeaderLabel,
  getStableWeldingDynamicsColorIndex,
  type WeldingDynamicsBucket,
  type WeldingDynamicsJointType,
  type WeldingDynamicsMaterialGroup,
  type WeldingDynamicsMaterialJointTypeGroup,
  type WeldingDynamicsProjectGroup,
  type WeldingDynamicsScaleSetting,
  type WeldingDynamicsSummary,
  type WeldingDynamicsTableGrouping,
} from '@/lib/welding-dynamics'
import { type PrintableReport } from '@/lib/printable-report'
import { useReportPreview } from '@/lib/use-report-preview'
import { PrintableReportPreview } from '@/components/printable-report-preview'
import { downloadPrintableReport } from '@/lib/download-printable-report'
import { buildWeldingDynamicsJointTypeTable } from '@/lib/statistics-welding-dynamics-report'
import { cn } from '@/lib/utils'
import { useStatisticsServerQuery } from '@/lib/use-statistics-server-query'
import { useWindowEscapeKey } from '@/lib/use-window-escape-key'

type StatisticsPageProps = {
  fixedTab?: StatisticsTab | 'percentageLines'
  onOpenWeldRowIds?: (rowIds: number[], message?: string, metric?: string) => void
  onOpenReportRowIds?: (
    rowIds: number[],
    targetReport: 'weldingJournal' | 'lnk' | 'heatTreatment',
    message?: string,
  ) => void
  percentageLineNavigationRequest?: PercentageLineNavigationRequest | null
  onPercentageLineNavigationRequestHandled?: (
    requestId: number,
    outcome: PercentageLineNavigationOutcome,
  ) => void
}

type StatisticsTargetReport = 'weldingJournal' | 'lnk' | 'heatTreatment'
type StatisticsRowsOpenHandler = (rowIds: number[], message?: string, metric?: string) => void

type StatisticsTab = 'general' | 'supports' | 'lnk' | 'psto' | 'welders' | 'lineSummary'

type StatisticsTimeSettings = {
  period: ReturnType<typeof getDefaultStatisticsPeriod>
  allPeriod: boolean
  periodPreset: StatisticsPeriodPreset
}

function readStatisticsValues(value: string | null): string[] {
  if (!value) return []
  if (value.startsWith('[')) {
    try { const items: unknown = JSON.parse(value); if (Array.isArray(items) && items.every(item => typeof item === 'string')) return [...new Set<string>(items)] } catch { /* A single project name may begin with a bracket. */ }
  }
  return [value]
}
const writeStatisticsValues = (values: string[]) => values.length ? values.length === 1 && !values[0].startsWith('[') ? values[0] : JSON.stringify(values) : null

const EMPTY_METHOD_SUMMARY: StatisticsMethodSummary = {
  code: '',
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
  pstoMethod: { ...EMPTY_METHOD_SUMMARY, code: 'ПСТО' },
  tvmtMethod: { ...EMPTY_METHOD_SUMMARY, code: 'ТВМТ' },
  controlDynamicsScale: 'day',
  controlDynamics: [],
}

const EMPTY_SUPPORT_WELDER_ROWS: SupportWelderStatisticsRow[] = []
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

const jointFilterOptions: Array<[WelderStatisticsJointFilter, string]> = [
  ['all', 'Все'],
  ['f', 'F поле'],
  ['s', 'S база'],
]

// Tag the grid projection with its source so a new server response can never
// export rows retained from an earlier period/unit. Detail expansion is ignored.
function useStatisticsGridRows<T>(source: T[]) {
  const [view, setView] = useState<{ source: T[]; rows: T[] } | null>(null)
  const onRowsChange = useCallback((rows: T[]) => {
    setView(current => current?.source === source && current.rows.length === rows.length &&
      current.rows.every((row, index) => row === rows[index]) ? current : { source, rows })
  }, [source])
  return [view?.source === source ? view.rows : source, onRowsChange, source.length === 0 || view?.source === source] as const
}

function createDefaultStatisticsTimeSettings(): Record<StatisticsTab, StatisticsTimeSettings> {
  const currentPeriod = getDefaultStatisticsPeriod()
  const currentPeriodSettings = (): StatisticsTimeSettings => ({
    period: { ...currentPeriod },
    allPeriod: false,
    periodPreset: 'currentMonth',
  })

  return {
    general: currentPeriodSettings(),
    supports: createAllPeriodStatisticsTimeSettings(),
    lnk: createAllPeriodStatisticsTimeSettings(),
    psto: createAllPeriodStatisticsTimeSettings(),
    welders: currentPeriodSettings(),
    lineSummary: currentPeriodSettings(),
  }
}

function createAllPeriodStatisticsTimeSettings(): StatisticsTimeSettings {
  return {
    period: { from: '', to: '' },
    allPeriod: true,
    periodPreset: 'all',
  }
}

export function StatisticsPage(props: StatisticsPageProps) {
  if (props.fixedTab === 'percentageLines') return <LineProgramPage
    onOpenReportRows={props.onOpenReportRowIds}
    navigationRequest={props.percentageLineNavigationRequest}
    onNavigationHandled={props.onPercentageLineNavigationRequestHandled} />
  return <StatisticsReports {...props} fixedTab={props.fixedTab} />
}

function StatisticsReports({
  fixedTab,
  onOpenReportRowIds,
  onOpenWeldRowIds: openWeldRows,
}: Omit<StatisticsPageProps, 'fixedTab'> & { fixedTab?: StatisticsTab }) {
  const { can } = useAccess()
  const { params, update } = useWorkspaceNavigation()
  const tabs: StatisticsTab[] = ['general', 'supports', 'lnk', 'psto', 'welders', 'lineSummary']
  const activeTab = fixedTab ?? tabs.find(item => item === params.get('tab')) ?? 'general'
  const { open: openPreview, previewProps } = useReportPreview(activeTab)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [defaults] = useState(createDefaultStatisticsTimeSettings)
  const [weldingDynamicsTableGrouping, setWeldingDynamicsTableGrouping] = useState<WeldingDynamicsTableGrouping>('projects')
  const remembered = useRef(new Map<StatisticsTab, Record<string, string | null>>())
  const projectGroups = useRef<{ lines: string | null; reports: string | null; subtitles: string | null }>({ lines: null, reports: null, subtitles: null })
  const jointGroups = useRef<{ general: string | null; welders: string | null }>({ general: null, welders: null })
  const group = activeTab === 'lineSummary' ? 'lines' : 'reports'
  const time = defaults[activeTab]
  const periodPreset = (['all', 'currentWeek', 'currentMonth', 'previousMonth', 'custom'] as const).find(value => value === params.get('period')) ?? time.periodPreset
  const { period, allPeriod } = getStatisticsPeriodPresetSelection(periodPreset,
    { from: params.get('from') ?? time.period.from, to: params.get('to') ?? time.period.to })
  const setSelectedTab = (next: StatisticsTab) => {
    if (next === activeTab) return
    const fields = ['period', 'from', 'to', 'unit', 'joints', 'scale', 'welderSearch', 'welderFilter', 'gridFilters']
    const tabSettings = Object.fromEntries(fields.map(key => [key, params.get(key)]))
    remembered.current.set(activeTab, tabSettings)
    projectGroups.current[group] = params.get('project')
    if (group === 'reports') projectGroups.current.subtitles = params.get('subtitle')
    const nextSettings = remembered.current.get(next) ?? Object.fromEntries(fields.map(key => [key, null]))
    if (activeTab !== 'supports') jointGroups.current[activeTab === 'welders' ? 'welders' : 'general'] = params.get('joints')
    update({ ...nextSettings, joints: next === 'supports' ? null : jointGroups.current[next === 'welders' ? 'welders' : 'general'], tab: next, metric: null,
      project: projectGroups.current[next === 'lineSummary' ? 'lines' : 'reports'],
      subtitle: next === 'lineSummary' ? null : projectGroups.current.subtitles })
  }
  const selectedProjects = useMemo(() => readStatisticsValues(params.get('project')), [params.get('project')])
  const selectedSubtitles = useMemo(() => readStatisticsValues(params.get('subtitle')), [params.get('subtitle')])
  const scale = (['day', 'week', 'month', 'quarter', 'year'] as const).find(value => value === params.get('scale')) ?? 'auto'
  const weldingDynamicsScaleSetting = activeTab === 'general' ? scale : 'auto'
  const setWeldingDynamicsScaleSetting = (value: WeldingDynamicsScaleSetting) => update({ scale: value, metric: null })
  const controlDynamicsScaleSetting = activeTab === 'lnk' || activeTab === 'psto' ? scale : 'auto'
  const unit: StatisticsUnit = activeTab === 'supports' ? 'joints' : (['joints', 'wdi'] as const).find(value => value === params.get('unit')) ?? (activeTab === 'general' ? 'wdi' : 'joints')
  const generalJointFilter: WelderStatisticsJointFilter = (['f', 's'] as const).find(value => value === params.get('joints')) ?? 'all'
  const jointFilter = activeTab === 'supports' ? 'all' : generalJointFilter
  const welderJointFilter = jointFilter
  const lineSummaryUnit = unit
  const setUnit = (value: StatisticsUnit) => update({ unit: value, metric: null })
  const setJointFilter = (value: WelderStatisticsJointFilter) => update({ joints: value === 'all' ? null : value, metric: null })
  const updateActiveTimeSettings = (change: (current: StatisticsTimeSettings) => StatisticsTimeSettings) => {
    const next = change({ period, periodPreset, allPeriod })
    update({ period: next.periodPreset, from: next.periodPreset === 'custom' ? next.period.from : null, to: next.periodPreset === 'custom' ? next.period.to : null, metric: null })
  }
  const periodFrom = allPeriod ? '' : period.from
  const periodTo = allPeriod ? '' : period.to
  const statisticsRequest = {
    tab: activeTab,
    projectFilter: selectedProjects,
    selectedSubtitles: activeTab === 'lineSummary' ? [] : selectedSubtitles,
    from: periodFrom,
    to: periodTo,
    unit,
    jointFilter,
    controlDynamicsScale: controlDynamicsScaleSetting,
    weldingDynamicsScale: activeTab === 'general' ? weldingDynamicsScaleSetting : 'auto',
  } as const
  const statisticsQuery = useStatisticsServerQuery(statisticsRequest)
  const calculationStatusId = useId()
  // A successful placeholder belongs to the PREVIOUS query key, not the labels
  // currently selected above. Cached results for this key are usable when idle.
  const hasMatchingResult = statisticsQuery.isSuccess && Boolean(statisticsQuery.data) && !statisticsQuery.isPlaceholderData
  const calculationReady = hasMatchingResult && statisticsQuery.fetchStatus === 'idle'
  const calculationPendingMessage = statisticsQuery.fetchStatus === 'paused'
    ? 'Ожидаем подключения для расчёта статистики.'
    : 'Обновляем статистику для выбранных параметров…'
  const projectOptions = statisticsQuery.data?.projectOptions ?? []
  const subtitleOptions = statisticsQuery.data?.subtitleOptions ?? []
  const returnedSummary = statisticsQuery.data?.summary ?? EMPTY_STATISTICS_SUMMARY
  const summary = returnedSummary.pstoMethod && returnedSummary.tvmtMethod
    ? returnedSummary
    : {
        ...returnedSummary,
        pstoMethod: returnedSummary.pstoMethod ?? EMPTY_STATISTICS_SUMMARY.pstoMethod,
        tvmtMethod: returnedSummary.tvmtMethod ?? EMPTY_STATISTICS_SUMMARY.tvmtMethod,
      }
  const supportSummary = useMemo(() => statisticsQuery.data?.supportSummary ?? emptySupportStatistics(), [statisticsQuery.data?.supportSummary])
  const weldingDynamics = statisticsQuery.data?.weldingDynamics ?? EMPTY_WELDING_DYNAMICS
  const welderSummary = statisticsQuery.data?.welderSummary ?? EMPTY_WELDER_SUMMARY
  const lineSummary = statisticsQuery.data?.lineSummary ?? EMPTY_LINE_SUMMARY
  const [visibleWelderRows, onWelderRowsChange, welderViewReady] = useStatisticsGridRows(welderSummary.rows)
  const [visibleLineRows, onLineRowsChange, lineViewReady] = useStatisticsGridRows(lineSummary.rows)
  const [visibleSupportWelderRows, onSupportWelderRowsChange, supportWelderViewReady] = useStatisticsGridRows(supportSummary.welders ?? EMPTY_SUPPORT_WELDER_ROWS)
  const reportReady = calculationReady && (activeTab === 'welders' ? welderViewReady : activeTab === 'lineSummary' ? lineViewReady : activeTab === 'supports' ? supportWelderViewReady : true)
  const visibleSupportSummary = useMemo(() => ({ ...supportSummary, welders: visibleSupportWelderRows }), [supportSummary, visibleSupportWelderRows])
  const visibleWelderSummary = useMemo(() => summarizeWelderGridRows(welderSummary, visibleWelderRows), [welderSummary, visibleWelderRows])
  const visibleLineSummary = useMemo(() => summarizeLineGridRows(lineSummary, visibleLineRows), [lineSummary, visibleLineRows])
  const activeMetricKey = params.get('metric')
  const activeMetric = useMemo(() => activeMetricKey && reportReady && statisticsQuery.data
    ? resolveStatisticsMetric(activeTab, statisticsQuery.data, activeMetricKey, visibleWelderRows, visibleLineRows) : undefined,
    [activeMetricKey, reportReady, statisticsQuery.data, activeTab, visibleWelderRows, visibleLineRows])
  const pendingMetric = useRef<{ key: string; open: () => void } | null>(null)
  useEffect(() => {
    const pending = pendingMetric.current
    if (pending && pending.key === activeMetricKey) {
      pendingMetric.current = null
      pending.open()
    }
  }, [activeMetricKey])
  const openMetric = (open: StatisticsRowsOpenHandler | undefined): StatisticsRowsOpenHandler | undefined =>
    calculationReady && open ? (ids, message, explicitKey) => {
      const key = explicitKey ?? (statisticsQuery.data && resolveStatisticsMetric(activeTab, statisticsQuery.data, ids, visibleWelderRows, visibleLineRows)?.key)
      if (!key || key === activeMetricKey) { open(ids, message); return }
      pendingMetric.current = { key, open: () => open(ids, message) }
      update({ metric: key }, { replace: true })
    } : undefined
  const onOpenWeldRowIds = openMetric(openWeldRows)
  const openControlRows = openMetric(onOpenReportRowIds ? (ids, message) => onOpenReportRowIds(ids, activeTab === 'lnk' ? 'lnk' : 'heatTreatment', message) : undefined)
  const generalProgressSummary = statisticsQuery.data?.generalProgressSummary ?? EMPTY_LINE_SUMMARY
  const generalStateRowIds = statisticsQuery.data?.generalStateRowIds ?? EMPTY_STATISTICS_STATE_ROW_IDS
  const lnkMethods = useMemo(() => {
    const methodsByCode = new Map(summary.methods.map((method) => [method.code, method]))
    return ['ВИК', 'РК', 'УЗК', 'ПВК']
      .map((code) => methodsByCode.get(code))
      .filter((method): method is StatisticsMethodSummary => Boolean(method))
  }, [summary.methods])
  const unofficialCount = statisticsQuery.data?.unofficialCount ?? 0
  const unofficialRowIds = statisticsQuery.data?.unofficialRowIds ?? []
  const unofficialValue = statisticsQuery.data?.unofficialValue ?? 0
  const lnkWaitingRequests = summary.methods.reduce((total, method) => total + method.waitingRequest, 0)
  const unitLabel = unit === 'joints' ? 'стыков' : 'WDI'
  const scopeLabel = activeTab === 'lineSummary'
    ? [selectedProjects.length ? getScopeLabel(selectedProjects, [], projectOptions, subtitleOptions) : 'все проекты', 'по фильтрам столбцов таблицы'].join(' · ')
    : getScopeLabel(selectedProjects, selectedSubtitles, projectOptions, subtitleOptions)
  const periodDescription =
    activeTab === 'general'
      ? 'Каждое актуальное физическое соединение учитывается один раз по дате сварки последней записи цепочки. Негодные исключены из объёма; после ремонта зачёт переносится в месяц его сварки.'
      : activeTab === 'lnk'
        ? 'Заявки считаются по дате создания, заключения ЛНК — по дате заключения; потребность и состояния без заявки — по дате сварки.'
        : activeTab === 'psto'
          ? 'Заявки считаются по дате создания, ПСТО — по дате проведения, ТВМТ — по дате заключения; учитывается только последний цикл стыка.'
          : 'Стыки отбираются по дате сварки.'
  const periodLabel = getStatisticsPeriodLabel(allPeriod, periodFrom, periodTo)
  const printableReport = useMemo(
    () =>
      reportReady ? buildStatisticsPrintableReport({
        activeTab,
        supportSummary: visibleSupportSummary,
        dynamics: weldingDynamics,
        dynamicsTableGrouping: weldingDynamicsTableGrouping,
        jointFilter,
        lineSummary: visibleLineSummary,
        lnkMethods,
        periodLabel,
        periodDescription,
        scopeLabel,
        summary,
        unofficialCount,
        unofficialValue,
        unit,
        welderSummary: visibleWelderSummary,
      }) : null,
    [
      reportReady,
      visibleSupportSummary,
      activeTab,
      allPeriod,
      jointFilter,
      visibleLineSummary,
      lnkMethods,
      periodFrom,
      periodDescription,
      periodLabel,
      periodTo,
      scopeLabel,
      summary,
      unofficialCount,
      unofficialValue,
      unit,
      visibleWelderSummary,
      weldingDynamics,
      weldingDynamicsTableGrouping,
    ],
  )
  return (
    <section data-page-scroll-root className="w-full max-w-full min-w-0 space-y-4 pb-8">
      {previewProps ? <PrintableReportPreview {...previewProps} /> : null}
      <div data-statistics-toolbar className="sticky top-0 z-40 rounded-md border border-slate-200 bg-white/95 px-3 py-2.5 shadow-sm backdrop-blur-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            {!fixedTab ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  className="h-9 rounded-md"
                  size="sm"
                  variant={activeTab === 'general' ? 'default' : 'outline'}
                  onClick={() => setSelectedTab('general')}
                >
                  Общая
                </Button>
                <Button
                  className="h-9 rounded-md"
                  size="sm"
                  variant={activeTab === 'lnk' ? 'default' : 'outline'}
                  onClick={() => setSelectedTab('lnk')}
                >
                  ЛНК
                </Button>
                <Button
                  className="h-9 rounded-md"
                  size="sm"
                  variant={activeTab === 'psto' ? 'default' : 'outline'}
                  onClick={() => setSelectedTab('psto')}
                >
                  ПСТО
                </Button>
                <Button className="h-9 rounded-md" size="sm" variant={activeTab === 'supports' ? 'default' : 'outline'} onClick={() => setSelectedTab('supports')}>Опоры</Button>
                <Button
                  className="h-9 rounded-md"
                  size="sm"
                  variant={activeTab === 'welders' ? 'default' : 'outline'}
                  onClick={() => setSelectedTab('welders')}
                >
                  Сварщики
                </Button>
                <Button
                  className="h-9 rounded-md"
                  size="sm"
                  variant={activeTab === 'lineSummary' ? 'default' : 'outline'}
                  onClick={() => setSelectedTab('lineSummary')}
                >
                  Полинейная сводка
                </Button>
              </div>
            ) : null}
            <p className={cn('truncate text-xs text-slate-500', fixedTab ? 'mt-0' : 'mt-2')} title={activeTab === 'general' ? periodDescription : undefined}>
              {activeTab === 'supports' ? `${periodLabel} · опоры, шт.; длина: итоги — м, таблица — мм` : activeTab === 'lnk'
                ? 'Заявки, заключения, результаты и очереди лабораторного неразрушающего контроля.'
                : activeTab === 'psto'
                  ? 'Заявки, проведение и текущая очередь послесварочной термообработки.'
                : activeTab === 'general'
                  ? `${periodLabel} · ${getJointFilterLabel(generalJointFilter)} · ${unit === 'wdi' ? 'WDI' : 'стыки'}`
                : activeTab === 'welders'
                  ? 'Вклад сварщиков по фактическим клеймам за выбранный период сварки.'
                  : activeTab === 'lineSummary'
                    ? 'Итоги по выбранным проектам с учётом фильтров таблицы.'
                    : 'Контроль процентных линий по официальным клеймам.'}
            </p>
            {activeTab !== 'general' ? <p className="mt-1 text-xs text-slate-500">
              {activeTab === 'supports' ? 'Физические опоры и текущая негодность; ремонты и их полная длина показаны отдельно.' : activeTab === 'lnk'
                ? 'Каждый вид НК показан отдельно; значения и диаграмма открывают соответствующие строки отчета ЛНК.'
                : activeTab === 'psto'
                  ? 'Показатели и диаграмма открывают соответствующие строки отчета ПСТО. Неофициальные стыки вынесены отдельно.'
                : activeTab === 'welders'
                  ? 'Статистика сварщиков считается по дате сварки стыка; распределение идет только по фактическим клеймам.'
                  : activeTab === 'lineSummary'
                    ? 'F/S/ОП входят в общий объём. Ремонты одной физической цепочки не увеличивают количество стыков.'
                    : 'Процентная линия определяется как линия с единым % контроля меньше 100; расчет идет отдельно по каждому официальному клейму.'}
            </p> : null}
          </div>

          <div className="flex shrink-0 flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-2 rounded-md border-sky-200 bg-white text-sky-800 hover:bg-sky-50"
              disabled={!reportReady || !can('statistics.export')}
              aria-describedby={!calculationReady ? calculationStatusId : undefined}
              onClick={event => {
                if (!reportReady || !printableReport || !can('statistics.export')) return
                event.currentTarget.focus({ preventScroll: true })
                // Preview, print and Excel retain the same immutable snapshot,
                // even if the underlying query refreshes while the modal is open.
                const report = printableReport, generatedAt = new Date()
                void openPreview(async () => ({ report, onDownloadExcel: () => downloadPrintableReport(report, generatedAt) }))
              }}
              title="Предпросмотр и печать отчёта"
            >
              <Download className="h-4 w-4" />
              Отчет PDF
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 gap-2 rounded-md border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              onClick={() => setSettingsOpen((open) => !open)}
            >
              <Settings2 className="h-4 w-4 text-slate-400" />
              {settingsOpen ? 'Скрыть настройки' : 'Настройки отчета'}
            </Button>
          </div>
        </div>

        {settingsOpen ? (
          <div className="mt-3 rounded-md border border-slate-200 bg-slate-50/60 p-3">
            <div role="group" aria-label="Параметры статистики" className="flex flex-wrap items-end gap-3">
              {activeTab !== 'lineSummary' ? (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="grid gap-1 text-xs font-medium text-slate-600">
                    <span>Период</span>
                    <Select
                      aria-label="Период отчета"
                      value={periodPreset}
                      onChange={(event) => {
                        const nextPreset = event.target.value as StatisticsPeriodPreset
                        updateActiveTimeSettings((current) => ({
                          ...current,
                          ...getStatisticsPeriodPresetSelection(nextPreset, current.period),
                          periodPreset: nextPreset,
                        }))
                      }}
                      className="h-9 w-[210px] border-sky-200 bg-white py-1.5 text-sm font-medium text-sky-900"
                    >
                      <option value="all">За весь период</option>
                      <option value="currentWeek">Текущая неделя</option>
                      <option value="currentMonth">Текущий месяц</option>
                      <option value="previousMonth">Прошлый месяц</option>
                      <option value="custom">Свой период...</option>
                    </Select>
                  </label>
                  {periodPreset === 'custom' ? (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-slate-200 bg-white/80 p-0.5">
                      <span className="pl-1 text-[11px] font-medium text-slate-500">С</span>
                      <Input
                        aria-label="Период с"
                        type="date"
                        value={period.from}
                        onChange={(event) => {
                          updateActiveTimeSettings((current) => ({
                            ...current,
                            allPeriod: false,
                            periodPreset: 'custom',
                            period: { ...current.period, from: event.target.value },
                          }))
                        }}
                        className="h-[30px] w-[128px] border-slate-200 py-0 text-sm"
                      />
                      <span className="text-[11px] font-medium text-slate-500">По</span>
                      <Input
                        aria-label="Период по"
                        type="date"
                        value={period.to}
                        onChange={(event) => {
                          updateActiveTimeSettings((current) => ({
                            ...current,
                            allPeriod: false,
                            periodPreset: 'custom',
                            period: { ...current.period, to: event.target.value },
                          }))
                        }}
                        className="h-[30px] w-[128px] border-slate-200 py-0 text-sm"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {activeTab !== 'supports' ? <div className="grid gap-1 text-xs font-medium text-slate-600">
                  <span>Единица</span>
                  <div role="group" aria-label="Единица" className="inline-flex h-9 rounded-md border border-slate-200 bg-white/80 p-0.5">
                    <button
                      type="button"
                      className={segmentButtonClass(unit === 'joints')}
                      onClick={() => setUnit('joints')}
                    >
                      Стыки
                    </button>
                    <button
                      type="button"
                      className={segmentButtonClass(unit === 'wdi')}
                      onClick={() => setUnit('wdi')}
                    >
                      WDI
                    </button>
                  </div>
                </div> : null}
              {activeTab !== 'lineSummary' && activeTab !== 'supports' ? (
                <div className="grid gap-1 text-xs font-medium text-slate-600">
                  <span>Тип стыка</span>
                  <div role="group" aria-label="Тип стыка" className="inline-flex h-9 rounded-md border border-slate-200 bg-white/80 p-0.5">
                    {jointFilterOptions.map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        className={segmentButtonClass(jointFilter === value)}
                        onClick={() => setJointFilter(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className={`flex min-w-0 items-end gap-2 ${activeTab === 'lineSummary' ? 'w-[380px] max-w-full' : 'flex-[1_1_452px]'}`}>
                <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fit,minmax(min(100%,196px),1fr))] gap-3">
                  <StatisticsScopeFilter field="project" options={projectOptions} value={selectedProjects} loading={statisticsQuery.isFetching}
                    onChange={projects => {
                      update({ project: writeStatisticsValues(projects), subtitle: null, metric: null })
                    }} />
                  {activeTab !== 'lineSummary' &&
                    <StatisticsScopeFilter field="subtitle" options={subtitleOptions} value={selectedSubtitles} onChange={values => update({ subtitle: writeStatisticsValues(values), metric: null })} loading={statisticsQuery.isFetching} />}
                </div>
                <Button type="button" variant="outline" size="icon" className="h-9 w-9 shrink-0"
                  title="Сбросить параметры статистики" aria-label="Сбросить параметры статистики"
                  onClick={() => update({ period: null, from: null, to: null, unit: null, joints: null, project: null, subtitle: null, metric: null })}>
                  <RotateCcw aria-hidden="true" className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      {statisticsQuery.isError ? (
        <div id={calculationStatusId} role="alert" className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <p>Не удалось рассчитать статистику: {statisticsQuery.error.message}</p>
          {statisticsQuery.fetchStatus !== 'idle' ? <p role="status">{calculationPendingMessage}</p> : null}
          <Button type="button" variant="outline" size="sm" className="mt-2"
            disabled={statisticsQuery.fetchStatus !== 'idle'}
            onClick={() => { void statisticsQuery.refetch() }}>
            Повторить расчёт
          </Button>
        </div>
      ) : !calculationReady ? (
        <div id={calculationStatusId} role="status" className="mt-3 rounded-md border border-sky-100 bg-sky-50 px-4 py-3 text-sm text-sky-800">
          {calculationPendingMessage}
          {hasMatchingResult ? ' Показан предыдущий результат для этих же параметров. Отчёт и переходы к стыкам будут доступны после обновления.'
            : ' Отчёт будет доступен после завершения расчёта.'}
        </div>
      ) : null}
      </div>

      {/* Keep local chart/table controls mounted, but never expose previous-key
          values (or a failed refresh) under the selected parameters. */}
      <TimelineReportContext.Provider value={hasMatchingResult ? JSON.stringify(statisticsRequest) : null}>
      <div hidden={!hasMatchingResult}>
      {activeMetricKey && reportReady ? <div className="flex items-center gap-3 rounded border border-sky-200 bg-sky-50 p-3 text-sm" data-testid="statistics-linked-metric">
        {activeMetric ? <><span>{activeMetric.label} · стыков: {activeMetric.rows.length}</span><Button size="sm" variant="outline"
          disabled={!activeMetric.rows.length || !(activeMetric.report === 'weldingJournal' ? openWeldRows : onOpenReportRowIds)}
          onClick={() => activeMetric.report === 'weldingJournal' ? openWeldRows?.(activeMetric.rows, activeMetric.label) : onOpenReportRowIds?.(activeMetric.rows, activeMetric.report, activeMetric.label)}>Показать стыки</Button></> : 'Показатель недоступен в выбранном срезе.'}
      </div> : null}
      {activeTab === 'supports' ? <SupportStatisticsPanel summary={supportSummary} onOpenRows={onOpenWeldRowIds} onWelderRowsChange={onSupportWelderRowsChange} /> : activeTab === 'general' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard
              compact
              icon={Activity}
              label="Сварено за период"
              value={formatGeneralStatisticValue(summary.welded, unit)}
              detail={formatGeneralRejectedDetail(summary, unit)}
              accent="blue"
            />
            <MetricCard
              compact
              icon={TimerReset}
              label={`Среднее в смену, ${unit === 'wdi' ? 'WDI' : 'стыков'}`}
              value={formatAverageStatisticValue(weldingDynamics.periodDays > 0 ? weldingDynamics.totalValue / weldingDynamics.periodDays : 0)}
              detail={`${formatGeneralStatisticValue(weldingDynamics.totalValue, unit)} за ${weldingDynamics.periodDays} дн.`}
              accent="amber"
            />
            <MetricCard
              compact
              icon={Users}
              label="Сварщиков по факту"
              value={formatGeneralStatisticValue(weldingDynamics.totalWelders, 'joints')}
              detail={`В среднем в смену: ${formatAverageStatisticValue(weldingDynamics.averageWeldersPerShift)}`}
              accent="indigo"
            />
            <MetricCard
              compact
              wrapDetail
              wrapLabel
              icon={UserRound}
              label={getAveragePerWelderShiftLabel(unit)}
              value={formatValuePerWelderShift(weldingDynamics.averageValuePerWelderShift, weldingDynamics.welderShiftCount)}
              detail="Средняя фактическая выработка одного сварщика"
              accent="slate"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <ProgressMetricCard
              label="Выполнение сварки · без ограничения периода"
              value={generalProgressSummary.total > 0
                ? formatPercent((generalProgressSummary.completed / generalProgressSummary.total) * 100)
                : '—'}
              detail={generalProgressSummary.total > 0
                ? `${formatGeneralStatisticValue(generalProgressSummary.completed, unit)} выполнено из ${formatGeneralStatisticValue(generalProgressSummary.total, unit)}`
                : 'Нет стыков для расчета прогресса'}
              percent={generalProgressSummary.total > 0
                ? (generalProgressSummary.completed / generalProgressSummary.total) * 100
                : null}
              tone="sky"
            />
            <ProgressMetricCard
              label="Годность сварки за выбранный период"
              value={summary.good + summary.rejected > 0 ? formatPercent(summary.qualityPercent) : '—'}
              detail={summary.good + summary.rejected > 0
                ? `${formatGeneralStatisticValue(summary.good, unit)} годен · ${formatGeneralStatisticValue(summary.rejected, unit)} не годен`
                : 'Нет результатов для расчета годности'}
              percent={summary.good + summary.rejected > 0 ? summary.qualityPercent : null}
              tone="emerald"
            />
          </div>

          <WeldingDynamicsPanel
            jointFilter={generalJointFilter}
            scaleSetting={weldingDynamicsScaleSetting}
            summary={weldingDynamics}
            tableGrouping={weldingDynamicsTableGrouping}
            unit={unit}
            onScaleChange={setWeldingDynamicsScaleSetting}
            onTableGroupingChange={setWeldingDynamicsTableGrouping}
          />

          <div className="grid grid-cols-1 items-stretch gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
            <Panel
              title="Состояние стыков"
              subtitle={`Физических соединений за период: ${formatGeneralStatisticValue(summary.totalRows, unit)} ${unitLabel}; сварено ${formatGeneralStatisticValue(summary.welded, unit)}, из них ремонтов ${formatGeneralStatisticValue(summary.completedRepairs, unit)}.`}
            >
              <SegmentedProgress
                unit={unit}
                items={[
                  { label: 'Годен', value: summary.good, className: 'bg-emerald-500' },
                  { label: 'Не годен', value: summary.rejected, className: 'bg-rose-500' },
                  { label: 'Ожидает НК', value: summary.waitingControl, className: 'bg-amber-400' },
                  { label: 'Ожидает заявку', value: summary.waitingRequest, className: 'bg-sky-400' },
                  { label: 'Ожидает ремонт', value: summary.waitingRepair, className: 'bg-orange-400' },
                ]}
              />
              <div className="mt-4 grid grid-cols-2 gap-2 text-sm md:grid-cols-3">
                <StatusLine formatValue={formatGeneralStatisticValue} label="Годен" value={summary.good} unit={unit} rowIds={generalStateRowIds.good} onOpenRows={onOpenWeldRowIds} />
                <StatusLine formatValue={formatGeneralStatisticValue} label="Не годен" value={summary.rejected} unit={unit} rowIds={generalStateRowIds.rejected} onOpenRows={onOpenWeldRowIds} />
                <StatusLine formatValue={formatGeneralStatisticValue} label="Ожидает заявку" value={summary.waitingRequest} unit={unit} rowIds={generalStateRowIds.waitingRequest} onOpenRows={onOpenWeldRowIds} />
                <StatusLine formatValue={formatGeneralStatisticValue} label="Ожидает НК" value={summary.waitingControl} unit={unit} rowIds={generalStateRowIds.waitingControl} onOpenRows={onOpenWeldRowIds} />
                <StatusLine formatValue={formatGeneralStatisticValue} label="Ожидает ремонт" value={summary.waitingRepair} unit={unit} rowIds={generalStateRowIds.waitingRepair} onOpenRows={onOpenWeldRowIds} />
                <StatusLine formatValue={formatGeneralStatisticValue} label="Ожидает сварку" value={summary.waitingWeld} unit={unit} rowIds={generalStateRowIds.waitingWeld} onOpenRows={onOpenWeldRowIds} />
              </div>
            </Panel>

            <CurrentBacklogPanel summary={summary} stateRowIds={generalStateRowIds} unit={unit} onOpenRows={onOpenWeldRowIds} />
          </div>
        </div>
      ) : activeTab === 'lnk' || activeTab === 'psto' ? (
        <ControlStatisticsPanel
          control={activeTab}
          controlDynamicsScale={summary.controlDynamicsScale}
          controlDynamicsScaleSetting={controlDynamicsScaleSetting}
          onControlDynamicsScaleChange={(scale) => {
            update({ scale, metric: null })
          }}
          periodFrom={periodFrom}
          periodTo={periodTo}
          stateRowIds={generalStateRowIds}
          lnkMethods={lnkMethods}
          lnkWaitingRequests={lnkWaitingRequests}
          summary={summary}
          unofficialCount={unofficialCount}
          unofficialRowIds={unofficialRowIds}
          onOpenControlRows={openControlRows}
          onOpenStateRows={onOpenWeldRowIds}
          unit={unit}
        />
      ) : activeTab === 'welders' ? (
        <WeldersStatisticsPanel
          jointFilter={welderJointFilter}
          onOpenRows={onOpenWeldRowIds}
          summary={welderSummary}
          visibleSummary={visibleWelderSummary}
          onRowsChange={onWelderRowsChange}
          unit={unit}
        />
      ) : (
        <LineSummaryPanel onOpenRows={onOpenWeldRowIds} sourceRows={lineSummary.rows} summary={visibleLineSummary} onRowsChange={onLineRowsChange} unit={lineSummaryUnit} />
      )}
      </div>
      </TimelineReportContext.Provider>
    </section>
  )
}

type MetricCardProps = {
  compact?: boolean
  wrapDetail?: boolean
  wrapLabel?: boolean
  icon: typeof Activity
  label: string
  value: string
  detail: string
  accent: 'blue' | 'green' | 'indigo' | 'amber' | 'slate'
  onClick?: () => void
  actionTitle?: string
}

function MetricCard({ compact = false, wrapDetail = false, wrapLabel = false, icon: Icon, label, value, detail, accent, onClick, actionTitle }: MetricCardProps) {
  const accentClass = {
    blue: 'bg-sky-50 text-sky-700 border-sky-100',
    green: 'bg-emerald-50 text-emerald-700 border-emerald-100',
    indigo: 'bg-indigo-50 text-indigo-700 border-indigo-100',
    amber: 'bg-amber-50 text-amber-700 border-amber-100',
    slate: 'bg-slate-50 text-slate-700 border-slate-100',
  }[accent]

  const content = (
    <>
      <div className={cn('flex items-center', compact ? 'gap-2.5' : 'gap-3')}>
        <span className={cn('flex items-center justify-center rounded-md border', compact ? 'h-9 w-9' : 'h-10 w-10', accentClass)}>
          <Icon className={cn(compact ? 'h-4 w-4' : 'h-5 w-5')} />
        </span>
        <div className="min-w-0">
          <div className={cn('flex items-center gap-1.5 text-sm text-slate-500', wrapLabel ? 'leading-snug' : 'truncate')} {...overflowTitle(label)}>{label}{onClick ? <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-sky-600" /> : null}</div>
          <div className={cn('font-semibold tracking-tight text-slate-900', compact ? 'text-xl' : 'text-2xl')}>{value}</div>
        </div>
      </div>
      <div
        className={cn('text-sm text-slate-500', compact ? 'mt-2' : 'mt-3', wrapDetail ? 'leading-snug' : 'truncate')}
        {...overflowTitle(detail)}
      >
        {detail}
      </div>
    </>
  )
  const className = cn('rounded-md border border-slate-200 bg-white text-left', compact ? 'p-3' : 'p-4')
  return onClick ? (
    <button type="button" className={cn(className, 'w-full transition-colors hover:border-sky-200 hover:bg-sky-50/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300')} title={actionTitle} onClick={onClick}>{content}</button>
  ) : <div className={className}>{content}</div>
}

function ProgressMetricCard({
  detail,
  label,
  percent,
  tone,
  value,
}: {
  detail: string
  label: string
  percent: number | null
  tone: 'emerald' | 'sky'
  value: string
}) {
  const toneClasses = tone === 'emerald'
    ? { bar: 'bg-emerald-500', value: 'text-emerald-700' }
    : { bar: 'bg-sky-500', value: 'text-sky-700' }

  return (
    <div className="rounded-md border border-slate-200 bg-white px-4 py-3.5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-slate-600">{label}</div>
          <div className="mt-0.5 truncate text-sm text-slate-500" {...overflowTitle(detail)}>{detail}</div>
        </div>
        <div className={cn('shrink-0 text-2xl font-semibold tabular-nums', toneClasses.value)}>{value}</div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
        {percent !== null ? (
          <div
            className={cn('h-full rounded-full transition-[width] duration-300', toneClasses.bar)}
            style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
          />
        ) : null}
      </div>
    </div>
  )
}

function Panel({
  title,
  subtitle,
  headerAction,
  children,
}: {
  title: string
  subtitle?: string
  headerAction?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="rounded-md border border-slate-200 bg-white p-4">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {subtitle ? <p className="text-sm text-slate-500">{subtitle}</p> : null}
        </div>
        {headerAction ?? <LineChart className="mt-0.5 h-5 w-5 shrink-0 text-slate-300" />}
      </div>
      {children}
    </section>
  )
}

const TimelineReportContext = createContext<string | null>(null)

function StatisticsTimeline({ children, className, label }: { children: ReactNode; className: string; label: string }) {
  const report = useContext(TimelineReportContext)
  const viewport = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = viewport.current
    if (report !== null && element) element.scrollLeft = element.scrollWidth
  }, [report])
  return <div ref={viewport} role="region" aria-label={label} className={cn('overflow-x-auto', className)}>{children}</div>
}

function WeldingDynamicsPanel({
  jointFilter,
  onScaleChange,
  onTableGroupingChange,
  scaleSetting,
  summary,
  tableGrouping,
  unit,
}: {
  jointFilter: WelderStatisticsJointFilter
  onScaleChange: (scale: WeldingDynamicsScaleSetting) => void
  onTableGroupingChange: (grouping: WeldingDynamicsTableGrouping) => void
  scaleSetting: WeldingDynamicsScaleSetting
  summary: WeldingDynamicsSummary
  tableGrouping: WeldingDynamicsTableGrouping
  unit: StatisticsUnit
}) {
  const unitLabel = unit === 'wdi' ? 'WDI' : 'стыков'
  const maxValue = Math.max(1, summary.peakValue)
  const maxWelders = Math.max(1, summary.peakWelders)
  const chartMinWidth = Math.max(720, summary.buckets.length * 112)
  const bucketText = getWeldingDynamicsBucketText(summary.bucketUnitLabel)
  const materialGroups = summary.materialGroups ?? []
  const projectGroups = summary.projectGroups ?? []
  const jointTypes = summary.jointTypes ?? []
  const [colorMode, setColorMode] = useState<'joint-types' | 'materials' | 'projects'>('joint-types')
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(true)
  const [collapsedDetailGroups, setCollapsedDetailGroups] = useState<Record<WeldingDynamicsTableGrouping, Set<string>>>(
    () => ({ projects: new Set(), materials: new Set() }),
  )
  const activeColorMode = jointFilter === 'all' ? colorMode : 'materials'
  const showJointTypeColors = jointFilter === 'all' && colorMode === 'joint-types'
  const materialGroupColors = useMemo(
    () => new Map(materialGroups.map((group) => [group.key, getWeldingDynamicsMaterialGroupColor(group)])),
    [materialGroups],
  )
  const projectGroupColors = useMemo(
    () => new Map(projectGroups.map((group) => [group.key, getWeldingDynamicsProjectGroupColor(group)])),
    [projectGroups],
  )

  useEffect(() => {
    if (jointFilter === 'all') setColorMode('joint-types')
  }, [jointFilter])

  useEffect(() => {
    setSelectedBucketKey(null)
  }, [summary])

  const selectedBucket = summary.buckets.find((bucket) => bucket.key === selectedBucketKey) ?? null
  const detailLabel = selectedBucket?.label ?? 'За выбранный период'
  const detailValue = selectedBucket?.value ?? summary.totalValue
  const detailWelderCount = selectedBucket?.welderCount ?? summary.totalWelders
  const detailWelderShiftCount = selectedBucket?.welderShiftCount ?? summary.welderShiftCount
  const detailValuePerWelder = selectedBucket?.valuePerWelderShift ?? summary.averageValuePerWelderShift
  const detailColumnCount = jointTypes.length + 4
  const detailTableMinWidth = 270 + jointTypes.length * 115 + 115 + 100 + 155
  const detailJointTypes = jointTypes.map((jointType) => ({
    ...jointType,
    value: selectedBucket
      ? selectedBucket.jointTypes.find((candidate) => candidate.key === jointType.key)?.value ?? 0
      : jointType.value,
  }))
  const detailHierarchy = tableGrouping === 'projects'
    ? selectedBucket?.projectMaterialHierarchy ?? summary.projectMaterialHierarchy ?? []
    : selectedBucket?.materialProjectHierarchy ?? summary.materialProjectHierarchy ?? []
  const detailDimensionLabel = tableGrouping === 'projects'
    ? 'Проект / группа материалов'
    : 'Группа материалов / проект'
  const collapsedGroups = collapsedDetailGroups[tableGrouping]
  const welderLinePoints = getWeldingDynamicsLinePoints(
    summary.buckets.map((bucket) => bucket.welderCount),
    maxWelders,
    WELDING_DYNAMICS_WELDER_PLOT_PERCENT,
    0.5,
  )

  useWindowEscapeKey(
    Boolean(selectedBucket),
    (event) => {
      if (isModalDialogOpen()) return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      const activeElement = document.activeElement
      if (activeElement instanceof HTMLElement) activeElement.blur()
      setSelectedBucketKey(null)
    },
    { capture: true },
  )

  const selectBucket = (bucketKey: string) => {
    setDetailsOpen(true)
    setSelectedBucketKey((current) => current === bucketKey ? null : bucketKey)
  }

  const closeDetails = () => {
    setDetailsOpen(false)
    setSelectedBucketKey(null)
  }

  const toggleDetailGroup = (groupKey: string) => {
    setCollapsedDetailGroups((current) => {
      const nextGroups = new Set(current[tableGrouping])
      if (nextGroups.has(groupKey)) nextGroups.delete(groupKey)
      else nextGroups.add(groupKey)
      return { ...current, [tableGrouping]: nextGroups }
    })
  }

  return (
    <Panel
      title="Динамика сварки"
      subtitle={`Интервал: ${bucketText}. Число над столбиком показывает общий объем в ${unitLabel}, графитовая линия и точки - количество сварщиков.`}
    >
      {summary.buckets.length > 0 ? (
        <div>
          <div className="relative isolate rounded-md border border-slate-200 bg-slate-50/70 p-3">
            <div className="mb-2.5 flex min-h-9 flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0 w-5 border-t border-dashed border-slate-600" />
                  Сварщики
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <DynamicsScaleControl
                  scale={summary.bucketUnit}
                  scaleSetting={scaleSetting}
                  onScaleChange={onScaleChange}
                />
                {jointFilter === 'all' ? (
                  <div className="inline-flex shrink-0 rounded-md border border-slate-200 bg-white p-0.5" aria-label="Расцветка диаграммы">
                  <button
                    type="button"
                    className={cn(
                      'rounded px-2 py-1 text-xs font-medium transition-colors sm:rounded-md sm:px-3 sm:py-1.5 sm:text-sm',
                      colorMode === 'joint-types'
                        ? 'bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700',
                    )}
                    onClick={() => setColorMode('joint-types')}
                  >
                    <span className="sm:hidden">F/S</span>
                    <span className="hidden sm:inline">Тип стыка</span>
                  </button>
                  <button
                    type="button"
                    className={cn(
                      'rounded px-2 py-1 text-xs font-medium transition-colors sm:rounded-md sm:px-3 sm:py-1.5 sm:text-sm',
                      colorMode === 'materials'
                        ? 'bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700',
                    )}
                    onClick={() => setColorMode('materials')}
                  >
                    Материал
                  </button>
                  <button
                    type="button"
                    className={cn(
                      'rounded px-2 py-1 text-xs font-medium transition-colors sm:rounded-md sm:px-3 sm:py-1.5 sm:text-sm',
                      colorMode === 'projects'
                        ? 'bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200'
                        : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700',
                    )}
                    onClick={() => setColorMode('projects')}
                  >
                    Проект
                  </button>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="relative">
            <StatisticsTimeline label="Динамика сварки" className="pb-3">
              <div
                className="relative grid items-end gap-2 pt-1"
                style={{ gridTemplateColumns: `repeat(${summary.buckets.length}, minmax(44px, 1fr))`, minWidth: chartMinWidth }}
              >
                <svg
                  className="pointer-events-none absolute inset-x-0 top-9 z-20 h-[calc(16rem-2.25rem)] w-full overflow-visible"
                  style={{ transform: 'translateX(20px)' }}
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {welderLinePoints ? (
                    <polyline
                      points={welderLinePoints}
                      fill="none"
                      stroke="#334155"
                      strokeDasharray="3 4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeOpacity="0.7"
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  ) : null}
                </svg>
                {summary.peakWelders > 0 ? (
                  <div className="pointer-events-none absolute right-1 top-10 z-20 flex h-[calc(16rem-3rem)] flex-col justify-between rounded bg-white/85 px-1 py-0.5 text-[10px] font-medium tabular-nums text-slate-400 shadow-sm ring-1 ring-slate-100">
                    <span>{maxWelders}</span>
                    <span>{Math.round(maxWelders / 2)}</span>
                    <span>0 св.</span>
                  </div>
                ) : null}
                {summary.buckets.map((bucket) => {
                  const bucketHeaderLabel = formatWeldingDynamicsBucketHeaderLabel(bucket, summary.bucketUnit)
                  const valuePercent =
                    bucket.value > 0
                      ? Math.max(6, (bucket.value / maxValue) * WELDING_DYNAMICS_VALUE_PLOT_PERCENT)
                      : 0
                  const welderPercent =
                    bucket.welderCount > 0
                      ? Math.max(8, (bucket.welderCount / maxWelders) * WELDING_DYNAMICS_WELDER_PLOT_PERCENT)
                      : 0
                  const bucketJointTypes = bucket.jointTypes ?? []
                  const title = `${bucket.label}: ${formatGeneralStatisticValue(bucket.value, unit)} ${unitLabel}; сварщиков ${bucket.welderCount}; на сварщика в смену ${formatValuePerWelderShift(bucket.valuePerWelderShift, bucket.welderShiftCount)} ${unitLabel}`
                  const segments = showJointTypeColors
                    ? bucketJointTypes.map((jointType) => ({
                        key: jointType.key,
                        value: jointType.value,
                        color: getWeldingDynamicsJointTypeColor(jointType),
                      }))
                    : activeColorMode === 'projects'
                      ? bucket.projectGroups.map((group) => ({
                          key: group.key,
                          value: group.value,
                          color: projectGroupColors.get(group.key),
                        }))
                      : bucket.materialGroups.map((group) => ({
                          key: group.key,
                          value: group.value,
                          color: materialGroupColors.get(group.key),
                        }))

                  return (
                    <div
                      key={bucket.key}
                      role="button"
                      tabIndex={0}
                      aria-label={`${title}. ${selectedBucketKey === bucket.key ? 'Показать весь период' : 'Открыть подробности'}`}
                      aria-pressed={selectedBucketKey === bucket.key}
                      className={cn(
                        "relative flex min-w-0 cursor-pointer flex-col items-center gap-2 rounded-md outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-300",
                        selectedBucketKey === bucket.key && "bg-sky-50/40 after:pointer-events-none after:absolute after:inset-0 after:z-30 after:rounded-md after:border-2 after:border-sky-400 after:content-['']",
                      )}
                      onClick={() => selectBucket(bucket.key)}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return
                        event.preventDefault()
                        selectBucket(bucket.key)
                      }}
                    >
                      <div className="flex h-64 w-full flex-col overflow-hidden rounded-md border border-slate-200 bg-white">
                        <div className="flex h-8 shrink-0 items-center justify-center border-b border-slate-100 bg-slate-50/80 px-1.5 text-center text-xs font-semibold tabular-nums text-slate-700">
                          {bucketHeaderLabel}
                        </div>
                        <div className="relative min-h-0 flex-1 overflow-hidden">
                          <div
                            className="absolute inset-x-0 border-t border-dashed border-slate-100"
                            style={{ bottom: `${WELDING_DYNAMICS_VALUE_PLOT_PERCENT / 3}%` }}
                          />
                          <div
                            className="absolute inset-x-0 border-t border-dashed border-slate-100"
                            style={{ bottom: `${(WELDING_DYNAMICS_VALUE_PLOT_PERCENT * 2) / 3}%` }}
                          />
                          <div
                            className="absolute bottom-0 left-1/2 flex w-10 -translate-x-1/2 flex-col-reverse overflow-hidden rounded-t-md bg-slate-100 shadow-sm ring-1 ring-inset ring-slate-200"
                            style={{ height: `${valuePercent}%` }}
                          >
                            {segments.length > 0
                              ? segments.map((segment) => (
                                  <span
                                    key={segment.key}
                                    className="block w-full shrink-0 border-t border-white/60 first:border-t-0"
                                    style={{
                                      backgroundColor: segment.color,
                                      height: `${bucket.value > 0 ? (segment.value / bucket.value) * 100 : 0}%`,
                                    }}
                                  />
                                ))
                              : bucket.value > 0
                                ? <span className="block h-full w-full bg-sky-400/70" />
                                : null}
                          </div>
                          {bucket.value > 0 ? (
                            <span
                              className="absolute left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded bg-white/90 px-1.5 text-[11px] font-bold leading-5 text-slate-800 shadow-sm"
                              style={{ bottom: `calc(${valuePercent}% + 3px)` }}
                            >
                              {formatGeneralStatisticValue(bucket.value, unit)}
                            </span>
                          ) : null}
                          {bucket.welderCount > 0 ? (
                            <span
                              className="absolute z-30 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-white bg-slate-800 shadow ring-1 ring-slate-300"
                              title={`${bucket.welderCount} сварщиков`}
                              style={{
                                bottom: `calc(${welderPercent}% - 6px)`,
                                left: 'clamp(12px, calc(50% + 20px), calc(100% - 12px))',
                              }}
                            />
                          ) : null}
                        </div>
                      </div>
                      <div className="flex h-[72px] w-full flex-col justify-center gap-0.5 overflow-hidden rounded-md border border-slate-200 bg-white px-2 py-2 text-left tabular-nums shadow-sm">
                        <div className="truncate text-sm font-bold leading-4 text-sky-700">
                          {formatGeneralStatisticValue(bucket.value, unit)} <span className="text-[11px] font-semibold text-slate-500">{unit === 'wdi' ? 'WDI' : 'ст.'}</span>
                        </div>
                        <div className="truncate text-xs font-medium leading-4 text-slate-500">{bucket.welderCount} св.</div>
                        <div className="truncate text-xs font-semibold leading-4 text-slate-700" title={`${bucket.welderCount} сварщиков; ${formatValuePerWelderShift(bucket.valuePerWelderShift, bucket.welderShiftCount)} ${unitLabel} на сварщика в смену`}>
                          {bucket.welderShiftCount > 0
                            ? `${formatAverageStatisticValue(bucket.valuePerWelderShift)} ${unit === 'wdi' ? 'WDI' : 'ст.'}/св.`
                            : `— ${unit === 'wdi' ? 'WDI' : 'ст.'}/св.`}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </StatisticsTimeline>
            </div>
            {detailsOpen ? (
              <div className="mt-3 overflow-hidden rounded-md border border-slate-200 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Состав сварки</div>
                    <div className="truncate text-sm font-semibold text-slate-800">{detailLabel}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="hidden text-xs font-medium text-slate-500 sm:inline">Группировка таблицы</span>
                    <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" aria-label="Группировка таблицы">
                      <button
                        type="button"
                        className={cn(
                          'rounded px-3 py-1.5 text-xs font-medium transition-colors',
                          tableGrouping === 'projects'
                            ? 'bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200'
                            : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700',
                        )}
                        aria-pressed={tableGrouping === 'projects'}
                        onClick={() => onTableGroupingChange('projects')}
                      >
                        Проект
                      </button>
                      <button
                        type="button"
                        className={cn(
                          'rounded px-3 py-1.5 text-xs font-medium transition-colors',
                          tableGrouping === 'materials'
                            ? 'bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200'
                            : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700',
                        )}
                        aria-pressed={tableGrouping === 'materials'}
                        onClick={() => onTableGroupingChange('materials')}
                      >
                        Материал
                      </button>
                    </div>
                    <button
                      type="button"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                      title="Закрыть подробности"
                      aria-label="Закрыть подробности"
                      onClick={closeDetails}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table
                    className="w-full table-fixed border-collapse text-sm leading-5 text-slate-700"
                    style={{ minWidth: detailTableMinWidth }}
                  >
                    <colgroup>
                      <col style={{ width: 270 }} />
                      {Array.from({ length: detailColumnCount - 4 }, (_, index) => <col key={index} style={{ width: 115 }} />)}
                      <col style={{ width: 115 }} />
                      <col style={{ width: 100 }} />
                      <col style={{ width: 155 }} />
                    </colgroup>
                    <thead>
                      <tr className="border-b border-slate-200 bg-white text-slate-500">
                        <th className="sticky left-0 z-20 bg-white px-3 py-2.5 text-left font-medium shadow-[1px_0_0_0_#e2e8f0]">{detailDimensionLabel}</th>
                        {detailJointTypes.map((jointType) => (
                          <th key={jointType.key} className="px-3 py-2.5 text-right font-medium">
                            <span className="inline-flex items-center justify-end gap-1.5 whitespace-nowrap">
                              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: getWeldingDynamicsJointTypeColor(jointType) }} />
                              {jointType.label}
                            </span>
                          </th>
                        ))}
                        <th className="border-l border-slate-200 px-3 py-2.5 text-right font-medium text-slate-600">Всего</th>
                        <th className="px-3 py-2.5 text-right font-medium">Сварщики</th>
                        <th className="px-3 py-2.5 text-right font-medium">На сварщика в смену</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b-2 border-slate-300 bg-slate-50/80">
                        <td className="sticky left-0 z-10 bg-slate-50 px-3 py-3 font-semibold text-slate-900 shadow-[1px_0_0_0_#dbe3eb]">Итого</td>
                        {detailJointTypes.map((jointType) => (
                          <td key={jointType.key} className="px-3 py-3 text-right font-medium tabular-nums text-slate-800">
                            {formatGeneralStatisticValue(jointType.value, unit)}
                          </td>
                        ))}
                        <td className="border-l border-slate-200 px-3 py-3 text-right font-semibold tabular-nums text-slate-900">{formatGeneralStatisticValue(detailValue, unit)}</td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums text-slate-800">{detailWelderCount}</td>
                        <td className="px-3 py-3 text-right font-medium tabular-nums text-slate-800">
                          {formatValuePerWelderShift(detailValuePerWelder, detailWelderShiftCount)} {detailWelderShiftCount > 0 ? unitLabel : ''}
                        </td>
                      </tr>
                      {detailHierarchy.flatMap((group) => {
                        const groupColor = tableGrouping === 'projects'
                          ? getWeldingDynamicsProjectGroupColor(group)
                          : getWeldingDynamicsMaterialGroupColor(group)
                        const isCollapsed = collapsedGroups.has(group.key)
                        return [
                          <tr key={`group:${group.key}`} className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-900">
                            <td className="sticky left-0 z-10 bg-slate-50 px-2 py-2.5 font-bold text-slate-900 shadow-[1px_0_0_0_#e2e8f0]">
                              <button
                                type="button"
                                className="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                                aria-expanded={!isCollapsed}
                                title={isCollapsed ? 'Развернуть группу' : 'Свернуть группу'}
                                onClick={() => toggleDetailGroup(group.key)}
                              >
                                {isCollapsed ? <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />}
                                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: groupColor }} />
                                <span className="min-w-0 break-words">{group.label}</span>
                              </button>
                            </td>
                            <WeldingDynamicsDetailValueCells
                              className="font-semibold text-slate-900"
                              group={group}
                              jointTypes={detailJointTypes}
                              unit={unit}
                              unitLabel={unitLabel}
                            />
                          </tr>,
                          ...(!isCollapsed ? group.children.map((child) => (
                            <tr key={`child:${group.key}:${child.key}`} className="border-b border-slate-100 last:border-b-0 hover:bg-slate-50/70">
                              <td className="sticky left-0 z-10 bg-white py-2.5 pl-11 pr-3 font-medium text-slate-600 shadow-[1px_0_0_0_#f1f5f9]">
                                <span className="break-words">{child.label}</span>
                              </td>
                              <WeldingDynamicsDetailValueCells
                                group={child}
                                jointTypes={detailJointTypes}
                                unit={unit}
                                unitLabel={unitLabel}
                              />
                            </tr>
                          )) : []),
                        ]
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
          В выбранном периоде нет строк с датой сварки.
        </div>
      )}
    </Panel>
  )
}

function WeldingDynamicsDetailValueCells({
  className,
  group,
  jointTypes,
  unit,
  unitLabel,
}: {
  className?: string
  group: WeldingDynamicsMaterialJointTypeGroup
  jointTypes: WeldingDynamicsJointType[]
  unit: StatisticsUnit
  unitLabel: string
}) {
  return <>
    {jointTypes.map((jointType) => (
      <td key={jointType.key} className={cn('px-3 py-2.5 text-right font-medium tabular-nums', className)}>
        {formatGeneralStatisticValue(group.jointTypes.find((candidate) => candidate.key === jointType.key)?.value ?? 0, unit)}
      </td>
    ))}
    <td className={cn('border-l border-slate-200 px-3 py-2.5 text-right font-medium tabular-nums text-slate-800', className)}>
      {formatGeneralStatisticValue(group.value, unit)}
    </td>
    <td className={cn('px-3 py-2.5 text-right font-medium tabular-nums', className)}>{group.welderCount}</td>
    <td className={cn('px-3 py-2.5 text-right font-medium tabular-nums', className)}>
      {formatValuePerWelderShift(group.valuePerWelderShift, group.welderShiftCount)} {group.welderShiftCount > 0 ? unitLabel : ''}
    </td>
  </>
}

function getWeldingDynamicsLinePoints(
  values: number[],
  maxValue: number,
  plotPercent: number,
  xOffset: number,
) {
  const visiblePoints = values
    .map((value, index) => ({ value, index }))
    .filter(({ value }) => value > 0)
  if (visiblePoints.length < 2) return ''
  return visiblePoints
    .map(({ value, index }) => {
      const x = ((index + xOffset) / values.length) * 100
      const y = 100 - (value / Math.max(1, maxValue)) * plotPercent
      return `${x.toFixed(3)},${y.toFixed(3)}`
    })
    .join(' ')
}

const WELDING_DYNAMICS_MATERIAL_GROUP_COLORS = [
  '#69b9dd',
  '#66c2a0',
  '#e6b85c',
  '#a78bd4',
  '#e68b9b',
  '#61bbc1',
] as const

const WELDING_DYNAMICS_PROJECT_GROUP_COLORS = [
  '#7ba6d8',
  '#75b89b',
  '#d0a968',
  '#9b91c9',
  '#d58e9b',
  '#70b6bc',
] as const

const WELDING_DYNAMICS_VALUE_PLOT_PERCENT = 78
const WELDING_DYNAMICS_WELDER_PLOT_PERCENT = 72

const WELDING_DYNAMICS_JOINT_TYPE_COLORS = {
  s: '#f0bd62',
  unknown: '#a7b3c2',
  f: '#6f9ee8',
} as const

function getWeldingDynamicsJointTypeColor(jointType: WeldingDynamicsJointType) {
  return WELDING_DYNAMICS_JOINT_TYPE_COLORS[jointType.key]
}

function getWeldingDynamicsMaterialGroupColor(group: WeldingDynamicsMaterialGroup) {
  if (group.key === WELDING_DYNAMICS_MISSING_MATERIAL_GROUP_KEY) return '#a7b3c2'
  if (group.key === WELDING_DYNAMICS_OTHER_MATERIAL_GROUP_KEY) return '#b58ad0'
  return WELDING_DYNAMICS_MATERIAL_GROUP_COLORS[
    getStableWeldingDynamicsColorIndex(group.key, WELDING_DYNAMICS_MATERIAL_GROUP_COLORS.length)
  ]
}

function getWeldingDynamicsProjectGroupColor(group: WeldingDynamicsProjectGroup) {
  if (group.key === WELDING_DYNAMICS_MISSING_PROJECT_GROUP_KEY) return '#a7b3c2'
  if (group.key === WELDING_DYNAMICS_OTHER_PROJECT_GROUP_KEY) return '#b58ad0'
  return WELDING_DYNAMICS_PROJECT_GROUP_COLORS[
    getStableWeldingDynamicsColorIndex(group.key, WELDING_DYNAMICS_PROJECT_GROUP_COLORS.length)
  ]
}

function SegmentedProgress({
  items,
  onOpenRows,
  unit,
}: {
  items: Array<{ label: string; value: number; className: string; rowIds?: number[] }>
  onOpenRows?: (rowIds: number[], message?: string, metric?: string) => void
  unit: StatisticsUnit
}) {
  const total = items.reduce((sum, item) => sum + item.value, 0)
  return (
    <>
      <div className="flex h-4 overflow-hidden rounded-full bg-slate-100">
        {items.map((item) => (
          <div
            key={item.label}
            className={item.className}
            style={{ width: `${total > 0 ? (item.value / total) * 100 : 0}%` }}
            title={`${item.label}: ${item.value}`}
          />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {items.map((item) => {
          const content = <>
            <span className={cn('h-2 w-2 rounded-full', item.className)} />
            {item.label}: <span className="font-medium text-slate-800">{formatGeneralStatisticValue(item.value, unit)}</span>
            {item.rowIds && item.rowIds.length > 0 ? <ArrowUpRight className="h-3 w-3 text-sky-600" /> : null}
          </>
          return onOpenRows && item.rowIds && item.rowIds.length > 0 ? (
            <button
              key={item.label}
              type="button"
              className="inline-flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 transition-colors hover:border-sky-200 hover:bg-sky-50"
              title={`Открыть стыки: ${item.label.toLowerCase()}`}
              onClick={() => onOpenRows(item.rowIds ?? [], `Показаны стыки статистики «${item.label}»: ${item.rowIds?.length ?? 0}.`)}
            >
              {content}
            </button>
          ) : (
            <span key={item.label} className="inline-flex items-center gap-1.5 rounded border border-slate-200 px-2 py-1 text-xs text-slate-600">
              {content}
            </span>
          )
        })}
      </div>
    </>
  )
}

function StatusLine({
  compact = false,
  formatValue = formatStatisticValue,
  label,
  onOpenRows,
  rowIds,
  unit,
  value,
}: {
  formatValue?: typeof formatStatisticValue
  compact?: boolean
  label: string
  onOpenRows?: (rowIds: number[], message?: string, metric?: string) => void
  rowIds?: number[]
  unit: StatisticsUnit | 'average'
  value: number | string
}) {
  const canOpen = Boolean(onOpenRows && rowIds && rowIds.length > 0)
  const content = (
    <>
      <div className={cn(compact ? 'text-[13px] leading-4' : 'text-xs', 'text-slate-500')}>{label}</div>
      <div className="mt-0.5 flex items-center justify-between gap-2">
        <span className={cn('font-semibold tabular-nums text-slate-800', compact && 'text-base')}>
          {typeof value === 'string'
            ? value
            : unit === 'average'
              ? formatAverageStatisticValue(value)
              : formatValue(value, unit)}
        </span>
        {canOpen ? <ArrowUpRight className="h-3.5 w-3.5 text-sky-600" /> : null}
      </div>
    </>
  )

  if (!canOpen) {
    return <div className={cn('rounded border border-slate-100 bg-slate-50', compact ? 'px-2.5 py-1.5' : 'px-3 py-2')}>{content}</div>
  }

  return (
    <button
      type="button"
      className={cn(
        'rounded border border-slate-200 bg-slate-50 text-left transition-colors hover:border-sky-200 hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300',
        compact ? 'px-2.5 py-1.5' : 'px-3 py-2',
      )}
      title={`Открыть стыки: ${label.toLowerCase()}`}
      onClick={() => onOpenRows?.(rowIds ?? [], `Показаны стыки статистики «${label}»: ${rowIds?.length ?? 0}.`)}
    >
      {content}
    </button>
  )
}

function CurrentBacklogPanel({
  onOpenRows,
  stateRowIds,
  summary,
  unit,
}: {
  onOpenRows?: (rowIds: number[], message?: string, metric?: string) => void
  stateRowIds?: StatisticsStateRowIds
  summary: StatisticsSummary
  unit: StatisticsUnit
}) {
  return (
    <Panel
      title="Текущий остаток"
      subtitle="Актуальные незаваренные стыки показаны отдельно и не прибавляются к показателям выбранного периода."
    >
      <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3 xl:grid-cols-1">
        <StatusLine formatValue={formatGeneralStatisticValue} label="Всего в остатке" value={summary.backlogTotal} unit={unit} rowIds={stateRowIds?.backlog} onOpenRows={onOpenRows} />
        <StatusLine formatValue={formatGeneralStatisticValue} label="Ожидает сварку" value={summary.backlogWaitingWeld} unit={unit} rowIds={stateRowIds?.backlogWaitingWeld} onOpenRows={onOpenRows} />
        <StatusLine formatValue={formatGeneralStatisticValue} label="Ожидает ремонт" value={summary.backlogWaitingRepair} unit={unit} rowIds={stateRowIds?.backlogWaitingRepair} onOpenRows={onOpenRows} />
      </div>
    </Panel>
  )
}

function ControlStatisticsPanel({
  control,
  controlDynamicsScale,
  controlDynamicsScaleSetting,
  lnkMethods,
  lnkWaitingRequests,
  onControlDynamicsScaleChange,
  onOpenControlRows,
  onOpenStateRows,
  periodFrom,
  periodTo,
  stateRowIds,
  summary,
  unofficialCount,
  unofficialRowIds,
  unit,
}: {
  control: 'lnk' | 'psto'
  controlDynamicsScale: StatisticsControlDynamicsScale
  controlDynamicsScaleSetting: StatisticsControlDynamicsScaleSetting
  lnkMethods: StatisticsMethodSummary[]
  lnkWaitingRequests: number
  onControlDynamicsScaleChange: (scale: StatisticsControlDynamicsScaleSetting) => void
  onOpenControlRows?: StatisticsRowsOpenHandler
  onOpenStateRows?: StatisticsRowsOpenHandler
  periodFrom: string
  periodTo: string
  stateRowIds: StatisticsStateRowIds
  summary: StatisticsSummary
  unofficialCount: number
  unofficialRowIds: number[]
  unit: StatisticsUnit
}) {
  const isLnk = control === 'lnk'
  const lnkWaitingControl = lnkMethods.reduce((total, method) => total + method.waitingControl, 0)
  const lnkGood = lnkMethods.reduce((total, method) => total + method.good, 0)
  const lnkRejected = lnkMethods.reduce((total, method) => total + method.rejected, 0)
  // Only the clicked metric needs the sorted union of its method drilldowns.
  const lnkRows = (field: keyof StatisticsMethodSummary['rowIds']): WorkflowRows => ({
    metric: 'lnk-' + field,
    groups: lnkMethods.map(method => method.rowIds[field]),
  })
  const jointStateStatuses: ControlJointStateStatus[] = [
    { label: 'Годен', value: summary.good, unit, rowIds: stateRowIds.good },
    { label: 'Не годен', value: summary.rejected, unit, rowIds: stateRowIds.rejected },
    { label: 'Ожидает заявку', value: summary.waitingRequest, unit, rowIds: stateRowIds.waitingRequest },
    { label: 'Ожидает НК', value: summary.waitingControl, unit, rowIds: stateRowIds.waitingControl },
    { label: 'Ожидает ремонт', value: summary.waitingRepair, unit, rowIds: stateRowIds.waitingRepair },
    { label: 'Неофициальные', value: unofficialCount, unit: 'joints', rowIds: unofficialRowIds },
    { label: 'Годен по дублю', value: summary.duplicateGood, unit, rowIds: stateRowIds.duplicateGood },
    { label: 'Не годен по дублю', value: summary.duplicateRejected, unit, rowIds: stateRowIds.duplicateRejected },
  ]

  return (
    <div className="space-y-4">
      {isLnk ? (
        <ControlWorkflowCard
          control="lnk"
          title="ЛНК"
          subtitle="Виды неразрушающего контроля"
          coverage={{
            percent: summary.lnkRequestCoveragePercent,
            completed: summary.lnkCreatedRequests,
            total: summary.lnkRequiredRequests,
            completedRowIds: lnkRows('createdRequests'),
            totalRowIds: lnkRows('requiredRequests'),
          }}
          closure={{
            percent: summary.lnkClosurePercent,
            completed: summary.lnkClosed,
            total: summary.lnkRequests,
            completedRowIds: lnkRows('closed'),
            totalRowIds: lnkRows('requests'),
          }}
          statuses={[
            { label: 'Без заявки', value: lnkWaitingRequests, rowIds: lnkRows('waitingRequest'), tone: 'amber' },
            { label: 'Ожидает заключение', value: lnkWaitingControl, rowIds: lnkRows('waitingControl'), tone: 'sky' },
            { label: 'Годные', value: lnkGood, rowIds: lnkRows('good'), tone: 'green' },
            { label: 'Не годен', value: lnkRejected, rowIds: lnkRows('rejected'), tone: 'rose' },
          ]}
          jointStateTotal={summary.totalRows}
          jointStateStatuses={jointStateStatuses}
          onOpenRows={onOpenControlRows}
          onOpenStateRows={onOpenStateRows}
          unit={unit}
        />
      ) : (
        <>
          <ControlWorkflowCard
            control="psto"
            title="ПСТО"
            subtitle="Послесварочная термообработка"
            coverage={{
              percent: summary.pstoRequestCoveragePercent,
              completed: summary.pstoCreatedRequests,
              total: summary.pstoRequiredRequests,
              completedRowIds: summary.pstoMethod.rowIds.createdRequests,
              totalRowIds: summary.pstoMethod.rowIds.requiredRequests,
            }}
            closure={{
              percent: summary.pstoClosurePercent,
              completed: summary.pstoClosed,
              total: summary.pstoRequests,
              completedRowIds: summary.pstoMethod.rowIds.closed,
              totalRowIds: summary.pstoMethod.rowIds.requests,
            }}
            statuses={[
              { label: 'Без заявки', value: summary.pstoMethod.waitingRequest, rowIds: summary.pstoMethod.rowIds.waitingRequest, tone: 'amber' },
              { label: 'Ожидает ПСТО', value: summary.pstoMethod.waitingControl, rowIds: summary.pstoMethod.rowIds.waitingControl, tone: 'sky' },
              { label: 'Проведено', value: summary.pstoMethod.good, rowIds: summary.pstoMethod.rowIds.good, tone: 'green' },
            ]}
            jointStateTotal={summary.totalRows}
            jointStateStatuses={jointStateStatuses}
            onOpenRows={onOpenControlRows}
            onOpenStateRows={onOpenStateRows}
            unit={unit}
          />
          <ControlWorkflowCard
            control="psto"
            title="ТВМТ"
            subtitle="Контроль после последнего проведённого цикла ПСТО"
            coverage={{
              percent: summary.tvmtMethod.requestCoveragePercent,
              completed: summary.tvmtMethod.createdRequests,
              total: summary.tvmtMethod.requiredRequests,
              completedRowIds: summary.tvmtMethod.rowIds.createdRequests,
              totalRowIds: summary.tvmtMethod.rowIds.requiredRequests,
            }}
            closure={{
              percent: summary.tvmtMethod.closurePercent,
              completed: summary.tvmtMethod.closed,
              total: summary.tvmtMethod.requests,
              completedRowIds: summary.tvmtMethod.rowIds.closed,
              totalRowIds: summary.tvmtMethod.rowIds.requests,
            }}
            statuses={[
              { label: 'Без заявки', value: summary.tvmtMethod.waitingRequest, rowIds: summary.tvmtMethod.rowIds.waitingRequest, tone: 'amber' },
              { label: 'Ожидает ТВМТ', value: summary.tvmtMethod.waitingControl, rowIds: summary.tvmtMethod.rowIds.waitingControl, tone: 'sky' },
              { label: 'Годен', value: summary.tvmtMethod.good, rowIds: summary.tvmtMethod.rowIds.good, tone: 'green' },
              { label: 'Не годен', value: summary.tvmtMethod.rejected, rowIds: summary.tvmtMethod.rowIds.rejected, tone: 'rose' },
            ]}
            jointStateTotal={summary.totalRows}
            jointStateStatuses={jointStateStatuses}
            onOpenRows={onOpenControlRows}
            onOpenStateRows={onOpenStateRows}
            showJointStates={false}
            unit={unit}
          />
        </>
      )}

      <ControlDynamicsPanel
        buckets={summary.controlDynamics}
        control={control}
        scale={controlDynamicsScale}
        scaleSetting={controlDynamicsScaleSetting}
        onScaleChange={onControlDynamicsScaleChange}
        onOpenRows={onOpenControlRows}
        periodFrom={periodFrom}
        periodTo={periodTo}
        unit={unit}
      />

      {isLnk ? (
        <Panel
          title="ЛНК по видам контроля"
          subtitle="Все этапы по каждому виду НК. Нажмите на значение, чтобы открыть соответствующие стыки в отчете ЛНК."
        >
          <div className="overflow-hidden rounded-md border border-slate-200">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] table-fixed border-collapse text-sm">
                <colgroup>
                  <col className="w-[75px]" />
                  <col className="w-[180px]" />
                  <col className="w-[115px]" />
                  <col className="w-[170px]" />
                  <col className="w-[150px]" />
                  <col className="w-[100px]" />
                  <col className="w-[130px]" />
                </colgroup>
                <thead className="bg-slate-100 text-slate-600">
                  <tr>
                    <th className="whitespace-nowrap px-3 py-3 text-left font-semibold">Вид НК</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-semibold">Заявлено / потребность</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-semibold">Без заявки</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-semibold">Закрыто / заявок</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-semibold">Ожидает заключение</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-semibold">Годен</th>
                    <th className="whitespace-nowrap px-3 py-3 text-right font-semibold">Не годен</th>
                  </tr>
                </thead>
                <tbody>
                  {lnkMethods.map((method) => (
                    <tr key={method.code} className="border-t border-slate-100 odd:bg-white even:bg-slate-50/60">
                      <td className="px-3 py-3 font-semibold text-slate-900">{method.code}</td>
                      <td className="px-3 py-3"><MethodCoverageCell method={method} onOpenRows={onOpenControlRows} /></td>
                      <MethodValueCell
                        label={`${method.code}: без заявки`}
                        onOpenRows={onOpenControlRows}
                        percentage={{
                          value: getStatisticRatioPercent(method.rowIds.waitingRequest.length, method.requiredRequests),
                          title: `${method.rowIds.waitingRequest.length} из ${method.requiredRequests} требуемых позиций`,
                        }}
                        rowIds={method.rowIds.waitingRequest}
                        tone="amber"
                        unit={unit}
                        value={method.waitingRequest}
                      />
                      <td className="px-3 py-3"><MethodClosureCell method={method} onOpenRows={onOpenControlRows} unit={unit} /></td>
                      <MethodValueCell label={`${method.code}: ожидает заключение`} onOpenRows={onOpenControlRows} percentage={buildMethodRequestedPercentage(method.waitingControl, method.requests, unit)} rowIds={method.rowIds.waitingControl} tone="sky" unit={unit} value={method.waitingControl} />
                      <MethodValueCell label={`${method.code}: годен`} onOpenRows={onOpenControlRows} percentage={buildMethodClosedPercentage(method.goodFromClosedRequests, method.closed, unit)} rowIds={method.rowIds.good} tone="green" unit={unit} value={method.good} />
                      <MethodValueCell label={`${method.code}: не годен`} onOpenRows={onOpenControlRows} percentage={buildMethodClosedPercentage(method.rejectedFromClosedRequests, method.closed, unit)} rowIds={method.rowIds.rejected} tone="rose" unit={unit} value={method.rejected} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Panel>
      ) : (
        <section className="rounded-md border border-slate-200 bg-white px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 className="text-sm font-semibold text-slate-800">Дополнительно по ПСТО</h2>
            <p className="text-xs text-slate-500">Показатели открывают соответствующие строки отчета</p>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <StatusLine compact label="Всего заключений" value={summary.pstoMethod.totalClosed} unit={unit} rowIds={summary.pstoMethod.rowIds.totalClosed} onOpenRows={onOpenControlRows} />
            <StatusLine compact label="Заключения без заявки" value={summary.pstoMethod.closedWithoutRequest} unit={unit} rowIds={summary.pstoMethod.rowIds.closedWithoutRequest} onOpenRows={onOpenControlRows} />
          </div>
        </section>
      )}

    </div>
  )
}

type WorkflowRows = number[] | { metric: string; groups: number[][] }

function hasWorkflowRows(rows: WorkflowRows) {
  return Array.isArray(rows) ? rows.length > 0 : rows.groups.some(group => group.length > 0)
}

type ControlWorkflowStatus = {
  label: string
  value: number
  rowIds: WorkflowRows
  tone: 'amber' | 'sky' | 'rose' | 'green'
}

type ControlJointStateStatus = {
  label: string
  value: number
  rowIds: number[]
  unit: StatisticsUnit
}

function ControlDynamicsPanel({
  buckets,
  control,
  onOpenRows,
  onScaleChange,
  periodFrom,
  periodTo,
  scale,
  scaleSetting,
  unit,
}: {
  buckets: StatisticsSummary['controlDynamics']
  control: 'lnk' | 'psto'
  onOpenRows?: StatisticsRowsOpenHandler
  onScaleChange: (scale: StatisticsControlDynamicsScaleSetting) => void
  periodFrom: string
  periodTo: string
  scale: StatisticsControlDynamicsScale
  scaleSetting: StatisticsControlDynamicsScaleSetting
  unit: StatisticsUnit
}) {
  const visibleBuckets = getVisibleControlDynamicsBuckets(buckets, control, periodFrom, periodTo, scale)
  const maxValue = Math.max(
    1,
    ...visibleBuckets.flatMap((bucket) =>
      control === 'lnk'
        ? [bucket.lnkRequests, bucket.lnkClosed]
        : [bucket.pstoRequests, bucket.pstoClosed],
    ),
  )
  const minWidth = Math.max(640, visibleBuckets.length * 88)
  const isLnk = control === 'lnk'
  return (
    <Panel
      title={`Динамика заявок и заключений ${isLnk ? 'ЛНК' : 'ПСТО'}`}
      subtitle="Масштаб подбирается по длине периода. Нажмите на столбик, чтобы открыть строки выбранного интервала."
      headerAction={(
        <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-slate-500">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-sky-400" />Заявки</span>
            <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />Заключения</span>
          </div>
          <DynamicsScaleControl
            scale={scale}
            scaleSetting={scaleSetting}
            onScaleChange={onScaleChange}
          />
        </div>
      )}
    >
      {visibleBuckets.length > 0 ? (
        <StatisticsTimeline label={`Динамика заявок и заключений ${isLnk ? 'ЛНК' : 'ПСТО'}`} className="pb-1">
          <div className="grid gap-x-2 gap-y-2" style={{ gridTemplateColumns: `repeat(${visibleBuckets.length}, minmax(80px, 1fr))`, minWidth }}>
            {visibleBuckets.map((bucket) => <div key={bucket.date} className="text-center text-xs font-semibold tabular-nums text-slate-500">{formatControlDynamicsBucketLabel(bucket, scale)}</div>)}
            {visibleBuckets.map((bucket) => (
              <ControlDynamicsCell
                key={`${control}-${bucket.date}`}
                closed={isLnk ? bucket.lnkClosed : bucket.pstoClosed}
                closedRowIds={isLnk ? bucket.lnkClosedRowIds : bucket.pstoClosedRowIds}
                dateLabel={formatControlDynamicsBucketLabel(bucket, scale)}
                maxValue={maxValue}
                onOpenRows={onOpenRows}
                requests={isLnk ? bucket.lnkRequests : bucket.pstoRequests}
                requestRowIds={isLnk ? bucket.lnkRequestRowIds : bucket.pstoRequestRowIds}
                unit={unit}
              />
            ))}
          </div>
        </StatisticsTimeline>
      ) : (
        <div className="flex min-h-[200px] items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
          В выбранном периоде нет датированных заявок и заключений {isLnk ? 'ЛНК' : 'ПСТО'}.
        </div>
      )}
    </Panel>
  )
}

function getVisibleControlDynamicsBuckets(
  buckets: StatisticsSummary['controlDynamics'],
  control: 'lnk' | 'psto',
  periodFrom: string,
  periodTo: string,
  scale: StatisticsControlDynamicsScale,
) {
  const relevantBuckets = buckets.filter((bucket) =>
    control === 'lnk'
      ? bucket.lnkRequests > 0 || bucket.lnkClosed > 0
      : bucket.pstoRequests > 0 || bucket.pstoClosed > 0,
  )
  const weekDates = scale === 'day' ? getSevenDayIsoRange(periodFrom, periodTo) : []
  if (weekDates.length === 0) return relevantBuckets
  const bucketsByDate = new Map(relevantBuckets.map((bucket) => [bucket.date, bucket]))
  return weekDates.map((date) => bucketsByDate.get(date) ?? {
    date,
    dateTo: date,
    lnkRequests: 0,
    lnkClosed: 0,
    pstoRequests: 0,
    pstoClosed: 0,
    lnkRequestRowIds: [],
    lnkClosedRowIds: [],
    pstoRequestRowIds: [],
    pstoClosedRowIds: [],
  })
}

function getSevenDayIsoRange(from: string, to: string) {
  const start = Date.parse(`${from}T00:00:00Z`)
  const end = Date.parse(`${to}T00:00:00Z`)
  const dayMs = 24 * 60 * 60 * 1000
  if (!Number.isFinite(start) || !Number.isFinite(end) || end - start !== 6 * dayMs) return []
  return Array.from({ length: 7 }, (_, index) => new Date(start + index * dayMs).toISOString().slice(0, 10))
}

const CONTROL_DYNAMICS_SCALE_ORDER: StatisticsControlDynamicsScale[] = ['day', 'week', 'month', 'quarter', 'year']
const CONTROL_DYNAMICS_SCALE_LABELS: Record<StatisticsControlDynamicsScale, string> = {
  day: 'День',
  week: 'Неделя',
  month: 'Месяц',
  quarter: 'Квартал',
  year: 'Год',
}

function DynamicsScaleControl({
  onScaleChange,
  scale,
  scaleSetting,
}: {
  onScaleChange: (scale: StatisticsControlDynamicsScaleSetting) => void
  scale: StatisticsControlDynamicsScale
  scaleSetting: StatisticsControlDynamicsScaleSetting
}) {
  const scaleIndex = CONTROL_DYNAMICS_SCALE_ORDER.indexOf(scale)
  const coarserScale = CONTROL_DYNAMICS_SCALE_ORDER[scaleIndex + 1]
  const finerScale = CONTROL_DYNAMICS_SCALE_ORDER[scaleIndex - 1]
  return (
    <div className="inline-flex h-8 items-center overflow-hidden rounded-md border border-slate-200 bg-white shadow-sm" aria-label="Масштаб диаграммы">
      <button
        type="button"
        className="flex h-8 w-8 items-center justify-center border-r border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
        disabled={!coarserScale}
        title="Укрупнить масштаб"
        aria-label="Укрупнить масштаб"
        onClick={() => coarserScale && onScaleChange(coarserScale)}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        className="h-8 min-w-[112px] px-3 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50"
        title="Вернуть автоматический масштаб"
        onClick={() => onScaleChange('auto')}
      >
        {CONTROL_DYNAMICS_SCALE_LABELS[scale]}{scaleSetting === 'auto' ? ' · авто' : ''}
      </button>
      <button
        type="button"
        className="flex h-8 w-8 items-center justify-center border-l border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"
        disabled={!finerScale}
        title="Детализировать масштаб"
        aria-label="Детализировать масштаб"
        onClick={() => finerScale && onScaleChange(finerScale)}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

function formatControlDynamicsBucketLabel(
  bucket: StatisticsSummary['controlDynamics'][number],
  scale: StatisticsControlDynamicsScale,
) {
  if (scale === 'day') return formatDisplayDate(bucket.date).slice(0, 5)
  if (scale === 'week') return `${formatDisplayDate(bucket.date).slice(0, 5)}–${formatDisplayDate(bucket.dateTo).slice(0, 5)}`
  const date = new Date(`${bucket.date}T00:00:00Z`)
  if (scale === 'month') {
    const label = new Intl.DateTimeFormat('ru-RU', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)
    return label.replace('.', '')
  }
  if (scale === 'quarter') return `${Math.floor(date.getUTCMonth() / 3) + 1} кв. ${date.getUTCFullYear()}`
  return String(date.getUTCFullYear())
}

function ControlDynamicsCell({
  closed,
  closedRowIds,
  dateLabel,
  maxValue,
  onOpenRows,
  requests,
  requestRowIds,
  unit,
}: {
  closed: number
  closedRowIds: number[]
  dateLabel: string
  maxValue: number
  onOpenRows?: StatisticsRowsOpenHandler
  requests: number
  requestRowIds: number[]
  unit: StatisticsUnit
}) {
  const open = (rowIds: number[], label: string) => onOpenRows?.(rowIds, `${label} за ${dateLabel}: ${rowIds.length} стыков.`)
  return (
    <div className="grid min-h-[200px] grid-rows-[1fr_auto] rounded-md border border-slate-100 bg-slate-50/60 px-2 pb-2 pt-3">
      <div className="flex h-40 items-end justify-center gap-2">
        <ControlDynamicsBar color="bg-sky-400" label="Заявки" onClick={() => open(requestRowIds, 'Заявки')} rowIds={requestRowIds} value={requests} maxValue={maxValue} unit={unit} />
        <ControlDynamicsBar color="bg-emerald-400" label="Заключения" onClick={() => open(closedRowIds, 'Заключения')} rowIds={closedRowIds} value={closed} maxValue={maxValue} unit={unit} />
      </div>
      <div className="mt-1 text-center text-[10px] tabular-nums text-slate-500">{formatStatisticValue(requests, unit)} / {formatStatisticValue(closed, unit)}</div>
    </div>
  )
}

function ControlDynamicsBar({ color, label, maxValue, onClick, rowIds, unit, value }: { color: string; label: string; maxValue: number; onClick: () => void; rowIds: number[]; unit: StatisticsUnit; value: number }) {
  const height = value > 0 ? Math.max(8, (value / maxValue) * 152) : 2
  const bar = <span className={cn('block w-4 rounded-t-sm transition-opacity', value > 0 ? color : 'bg-slate-200')} style={{ height }} />
  return rowIds.length > 0 ? (
    <button type="button" className="flex h-40 items-end hover:opacity-75" title={`${label}: ${formatStatisticValue(value, unit)}`} onClick={onClick}>{bar}</button>
  ) : <span className="flex h-40 items-end" title={`${label}: ${formatStatisticValue(value, unit)}`}>{bar}</span>
}

function ControlWorkflowCard({
  closure,
  control,
  coverage,
  jointStateStatuses,
  jointStateTotal,
  onOpenRows,
  onOpenStateRows,
  statuses,
  showJointStates = true,
  subtitle,
  title,
  unit,
}: {
  closure: { percent: number; completed: number; total: number; completedRowIds: WorkflowRows; totalRowIds: WorkflowRows }
  control: 'lnk' | 'psto'
  coverage: { percent: number; completed: number; total: number; completedRowIds: WorkflowRows; totalRowIds: WorkflowRows }
  jointStateStatuses: ControlJointStateStatus[]
  jointStateTotal: number
  onOpenRows?: StatisticsRowsOpenHandler
  onOpenStateRows?: (rowIds: number[], message?: string, metric?: string) => void
  statuses: ControlWorkflowStatus[]
  showJointStates?: boolean
  subtitle: string
  title: string
  unit: StatisticsUnit
}) {
  const WorkflowIcon = control === 'psto' ? TimerReset : FlaskConical
  const openRows = onOpenRows
    ? (selection: WorkflowRows, label: string) => {
        const ids = Array.isArray(selection) ? selection : mergeStatisticRowIds(selection.groups)
        const key = Array.isArray(selection) ? undefined : selection.metric
        onOpenRows(ids, `Показаны стыки статистики «${title}: ${label}»: ${ids.length}.`, key)
      }
    : undefined

  return (
    <section className="rounded-md border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className={cn(
              'flex h-8 w-8 items-center justify-center rounded-md border',
              control === 'psto'
                ? 'border-amber-100 bg-amber-50 text-amber-700'
                : 'border-sky-100 bg-sky-50 text-sky-700',
            )}>
              <WorkflowIcon className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-base font-semibold text-slate-900">{title}</h2>
              <p className="text-xs text-slate-500">{subtitle}</p>
            </div>
          </div>
        </div>
      </div>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <WorkflowProgress
          completed={coverage.completed}
          completedLabel="Заявлено"
          completedRowIds={coverage.completedRowIds}
          label="Покрытие потребности"
          onOpenRows={openRows}
          percent={coverage.percent}
          tone="sky"
          total={coverage.total}
          totalLabel="Требуется"
          totalRowIds={coverage.totalRowIds}
          unit="positions"
        />
        <WorkflowProgress
          completed={closure.completed}
          completedLabel="Закрыто"
          completedRowIds={closure.completedRowIds}
          label="Закрытие заявок"
          onOpenRows={openRows}
          percent={closure.percent}
          tone="emerald"
          total={closure.total}
          totalLabel="Заявок"
          totalRowIds={closure.totalRowIds}
          unit={unit}
        />
      </div>
      <div className={cn(
        'mt-3 grid grid-cols-1 gap-2 border-t border-slate-100 pt-3',
        statuses.length >= 4 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3',
      )}>
        {statuses.map((status) => (
          <WorkflowStatusButton
            key={status.label}
            {...status}
            onOpen={openRows ? () => openRows(status.rowIds, status.label) : undefined}
            unit={unit}
          />
        ))}
      </div>
      {showJointStates ? <div className="mt-3 border-t border-slate-100 pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h3 className="text-sm font-semibold text-slate-800">Состояние стыков по дате сварки</h3>
          <p className="text-xs text-slate-500">
            За выбранный период: {formatStatisticValue(jointStateTotal, unit)} {unit === 'wdi' ? 'WDI' : 'стыков'}
          </p>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8">
          {jointStateStatuses.map((status) => (
            <StatusLine
              key={status.label}
              compact
              label={status.label}
              onOpenRows={onOpenStateRows}
              rowIds={status.rowIds}
              unit={status.unit}
              value={status.value}
            />
          ))}
        </div>
      </div> : null}
    </section>
  )
}

function WorkflowProgress({
  completed,
  completedLabel,
  completedRowIds,
  label,
  onOpenRows,
  percent,
  tone,
  total,
  totalLabel,
  totalRowIds,
  unit,
}: {
  completed: number
  completedLabel: string
  completedRowIds: WorkflowRows
  label: string
  onOpenRows?: (rowIds: WorkflowRows, label: string) => void
  percent: number
  tone: 'sky' | 'emerald'
  total: number
  totalLabel: string
  totalRowIds: WorkflowRows
  unit: StatisticsUnit | 'positions'
}) {
  const barClass = tone === 'emerald' ? 'bg-emerald-500' : 'bg-sky-500'
  const valueClass = tone === 'emerald' ? 'text-emerald-700' : 'text-sky-700'
  const formatValue = (value: number) => unit === 'positions' ? String(Math.round(value)) : formatStatisticValue(value, unit)
  return (
    <div className="rounded-md border border-slate-100 bg-slate-50/70 px-4 py-3.5">
      <div className="flex items-start justify-between gap-3">
        <div className="text-[15px] font-semibold text-slate-700">{label}</div>
        <div className={cn('text-2xl font-semibold tabular-nums leading-none', valueClass)}>{formatPercent(percent)}</div>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-white ring-1 ring-slate-100">
        <div className={cn('h-full rounded-full', barClass)} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-3 text-sm text-slate-500">
        <WorkflowInlineLink label={totalLabel} onClick={onOpenRows ? () => onOpenRows(totalRowIds, totalLabel) : undefined} rowIds={totalRowIds} value={formatValue(total)} />
        <WorkflowInlineLink label={completedLabel} onClick={onOpenRows ? () => onOpenRows(completedRowIds, completedLabel) : undefined} rowIds={completedRowIds} value={formatValue(completed)} />
      </div>
    </div>
  )
}

function WorkflowInlineLink({ label, onClick, rowIds, value }: { label: string; onClick?: () => void; rowIds: WorkflowRows; value: string }) {
  if (!onClick || !hasWorkflowRows(rowIds)) return <span>{label}: <strong className="text-slate-700">{value}</strong></span>
  return (
    <button type="button" className="inline-flex items-center gap-1 hover:text-sky-700" onClick={onClick}>
      {label}: <strong className="text-slate-700">{value}</strong><ArrowUpRight className="h-3 w-3" />
    </button>
  )
}

function WorkflowStatusButton({ label, onOpen, rowIds, tone, unit, value }: ControlWorkflowStatus & { onOpen?: () => void; unit: StatisticsUnit }) {
  const toneClass = {
    amber: 'border-amber-100 bg-amber-50/65 text-amber-800',
    sky: 'border-sky-100 bg-sky-50/65 text-sky-800',
    rose: 'border-rose-100 bg-rose-50/65 text-rose-800',
    green: 'border-emerald-100 bg-emerald-50/65 text-emerald-800',
  }[tone]
  const content = <><span className="min-w-0 font-medium leading-5">{label}</span><strong className="text-base tabular-nums">{formatStatisticValue(value, unit)}</strong>{hasWorkflowRows(rowIds) ? <ArrowUpRight className="h-3.5 w-3.5" /> : null}</>
  return onOpen && hasWorkflowRows(rowIds) ? (
    <button type="button" className={cn('grid min-h-12 grid-cols-[1fr_auto_auto] items-center gap-2 rounded-md border px-3 py-2.5 text-left text-sm transition-colors hover:brightness-95', toneClass)} onClick={onOpen}>{content}</button>
  ) : (
    <div className={cn('grid min-h-12 grid-cols-[1fr_auto] items-center gap-2 rounded-md border px-3 py-2.5 text-sm', toneClass)}>{content}</div>
  )
}

function MethodCoverageCell({ method, onOpenRows }: { method: StatisticsMethodSummary; onOpenRows?: StatisticsRowsOpenHandler }) {
  const percentage = method.requiredRequests > 0 ? formatPercent(method.requestCoveragePercent) : '—'
  return (
    <div className="ml-auto grid w-44 grid-rows-[1.25rem_1rem] gap-1">
      <div className="flex h-5 items-center justify-end gap-2 text-sm leading-5">
        <MethodInlineLink label="заявлено" onOpenRows={onOpenRows} rowIds={method.rowIds.createdRequests} value={String(method.createdRequests)} />
        <span className="text-slate-300">/</span>
        <MethodInlineLink label="требуется" onOpenRows={onOpenRows} rowIds={method.rowIds.requiredRequests} value={String(method.requiredRequests)} />
      </div>
      <div className="flex h-4 items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-sky-400" style={{ width: `${method.requestCoveragePercent}%` }} /></div>
        <span className="h-4 w-9 text-right text-[11px] font-semibold leading-4 tabular-nums text-slate-500" title="Заявлено / потребность">{percentage}</span>
      </div>
    </div>
  )
}

function MethodClosureCell({ method, onOpenRows, unit }: { method: StatisticsMethodSummary; onOpenRows?: StatisticsRowsOpenHandler; unit: StatisticsUnit }) {
  const percentage = method.requests > 0 ? formatPercent(method.closurePercent) : '—'
  return (
    <div className="ml-auto grid w-44 grid-rows-[1.25rem_1rem] gap-1">
      <div className="flex h-5 items-center justify-end gap-2 text-sm leading-5">
        <MethodInlineLink label="закрыто" onOpenRows={onOpenRows} rowIds={method.rowIds.closed} value={formatStatisticValue(method.closed, unit)} />
        <span className="text-slate-300">/</span>
        <MethodInlineLink label="заявок" onOpenRows={onOpenRows} rowIds={method.rowIds.requests} value={formatStatisticValue(method.requests, unit)} />
      </div>
      <div className="flex h-4 items-center gap-2">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-400" style={{ width: `${method.closurePercent}%` }} /></div>
        <span className="h-4 w-9 text-right text-[11px] font-semibold leading-4 tabular-nums text-slate-500" title="Закрыто / заявок">{percentage}</span>
      </div>
    </div>
  )
}

function MethodInlineLink({ label, onOpenRows, rowIds, value }: { label: string; onOpenRows?: StatisticsRowsOpenHandler; rowIds: number[]; value: string }) {
  if (!onOpenRows || rowIds.length === 0) return <span title={label}>{value}</span>
  return <button type="button" className="font-medium text-slate-700 underline-offset-2 hover:text-sky-700 hover:underline" title={`${label}: открыть в ЛНК`} onClick={() => onOpenRows(rowIds, `Показаны стыки статистики «${label}»: ${rowIds.length}.`)}>{value}</button>
}

function MethodValueCell({ label, onOpenRows, percentage, rowIds, tone, unit, value }: { label: string; onOpenRows?: StatisticsRowsOpenHandler; percentage: { value: number | null; title: string }; rowIds: number[]; tone: 'amber' | 'sky' | 'green' | 'rose'; unit: StatisticsUnit; value: number }) {
  const toneClass = { amber: 'text-amber-700', sky: 'text-sky-700', green: 'text-emerald-700', rose: 'text-rose-700' }[tone]
  const isClickable = Boolean(onOpenRows && rowIds.length > 0)
  const content = (
    <span className="inline-grid grid-rows-[1.25rem_1rem] justify-items-end gap-1">
      <span className={cn('inline-flex h-5 items-center justify-end text-sm font-semibold leading-5 tabular-nums underline-offset-2', toneClass, isClickable && 'group-hover:underline')}>{formatStatisticValue(value, unit)}</span>
      <span className="h-4 text-[11px] font-semibold leading-4 tabular-nums text-slate-500" title={percentage.title}>{formatOptionalPercent(percentage.value)}</span>
    </span>
  )
  return <td className="px-3 py-3 text-right">{isClickable ? <button type="button" className="group" title={`Открыть: ${label}`} onClick={() => onOpenRows?.(rowIds, `Показаны стыки статистики «${label}»: ${rowIds.length}.`)}>{content}</button> : content}</td>
}

function buildMethodRequestedPercentage(value: number, requests: number, unit: StatisticsUnit) {
  return {
    value: getStatisticRatioPercent(value, requests),
    title: `${formatStatisticValue(value, unit)} из ${formatStatisticValue(requests, unit)} заявленного объема`,
  }
}

function buildMethodClosedPercentage(value: number, closed: number, unit: StatisticsUnit) {
  return {
    value: getStatisticRatioPercent(value, closed),
    title: `${formatStatisticValue(value, unit)} из ${formatStatisticValue(closed, unit)} закрытых заявок`,
  }
}

function formatOptionalPercent(value: number | null) {
  return value === null ? '—' : formatPercent(value)
}

function mergeStatisticRowIds(groups: number[][]) {
  return Array.from(new Set(groups.flat())).sort((left, right) => left - right)
}

function statisticGroupAction(open: StatisticsRowsOpenHandler | undefined, groups: number[][], message: string, metric: string) {
  if (!open || !groups.some(ids => ids.length > 0)) return undefined
  return () => {
    const ids = mergeStatisticRowIds(groups)
    open(ids, `${message}: ${ids.length}.`, metric)
  }
}

const WELDER_GROUP_BREAKDOWN_TOOLTIP =
  'Разбивка по группам материалов показывает расчетную долю работы этого фактического клейма в выбранной единице отчета. Одно уникальное фактическое клеймо получает 100% объёма, два разных — по 50%. Повтор одного клейма не удваивает объём. Правило действует и для прошлых периодов; без фактического клейма объём не распределяется по сварщикам.'

function WeldersStatisticsPanel({
  jointFilter,
  onOpenRows,
  summary: sourceSummary,
  visibleSummary: summary,
  onRowsChange,
  unit,
}: {
  jointFilter: WelderStatisticsJointFilter
  onOpenRows?: StatisticsPageProps['onOpenWeldRowIds']
  summary: WelderStatisticsSummary
  visibleSummary: WelderStatisticsSummary
  onRowsChange: (rows: WelderStatisticsRow[]) => void
  unit: StatisticsUnit
}) {
  const controlled = summary.good + summary.rejected
  const { params, update } = useWorkspaceNavigation()
  const stampSearch = params.get('welderSearch') ?? ''
  const searchHistory = useSearchHistory(stampSearch)
  const setStampSearch = (value: string) => update({ welderSearch: value || null, metric: null }, { replace: searchHistory.replace(value) })
  const quickFilter = (['all', 'rejected', 'waitingRequest', 'waitingControl'] as const).find(value => value === params.get('welderFilter')) ?? 'all'
  const setQuickFilter = (value: typeof quickFilter) => update({ welderFilter: value === 'all' ? null : value, metric: null })
  const [sortMode, setSortMode] = useState<'total' | 'average' | 'defect' | 'stamp'>('total')
  const [expandedStamps, setExpandedStamps] = useState<Set<string>>(() => new Set())
  const welderShiftCount = summary.rows.reduce((total, row) => total + row.daily.length, 0)
  const averagePerWelderShift = welderShiftCount > 0 ? summary.total / welderShiftCount : 0
  const allGroups = summary.rows.map((row) => row.rowIds)
  const controlledGroups = summary.rows.flatMap((row) => [row.goodRowIds, row.rejectedRowIds])
  const rejectedGroups = summary.rows.map((row) => row.rejectedRowIds)
  const filteredRows = useMemo(() => {
    const query = stampSearch.trim().toLowerCase()
    return sourceSummary.rows
      .filter(
        (row) =>
          !query ||
          row.searchStamps.some((stamp) => stamp.toLowerCase().includes(query)) ||
          row.welderName.toLowerCase().includes(query),
      )
      .filter((row) => {
        if (quickFilter === 'rejected') return row.rejected > 0
        if (quickFilter === 'waitingRequest') return row.waitingRequest > 0
        if (quickFilter === 'waitingControl') return row.waitingControl > 0
        return true
      })
      .sort((left, right) => {
        if (sortMode === 'stamp') return left.stamp.localeCompare(right.stamp, 'ru', { numeric: true })
        if (sortMode === 'defect') return right.defectPercent - left.defectPercent || right.rejected - left.rejected || right.total - left.total
        if (sortMode === 'average') {
          const leftAverage = left.daily.length > 0 ? left.total / left.daily.length : 0
          const rightAverage = right.daily.length > 0 ? right.total / right.daily.length : 0
          return rightAverage - leftAverage || right.total - left.total
        }
        return right.total - left.total || left.stamp.localeCompare(right.stamp, 'ru', { numeric: true })
      })
  }, [quickFilter, sortMode, stampSearch, sourceSummary.rows])
  const toggleExpandedStamp = useCallback((stamp: string) => {
    setExpandedStamps((current) => {
      const next = new Set(current)
      if (next.has(stamp)) next.delete(stamp)
      else next.add(stamp)
      return next
    })
  }, [])

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={Users}
          label="Сварщиков в срезе"
          value={String(summary.totalWelders)}
          detail="Уникальные фактические клейма"
          accent="blue"
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={Activity}
          label="Объем работ"
          value={formatWelderStatisticValue(summary.total, unit)}
          detail={unit === 'joints' ? 'Расчетный вклад в стыках' : 'Расчетный вклад в WDI'}
          accent="blue"
          actionTitle="Открыть стыки сварщиков в журнале"
          onClick={statisticGroupAction(onOpenRows, allGroups, 'Показаны стыки сварщиков', 'welders-all')}
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={UserRound}
          label={`Среднее на сварщика в смену, ${unit === 'joints' ? 'стыков' : 'WDI'}`}
          value={formatAverageStatisticValue(averagePerWelderShift)}
          detail={`${welderShiftCount} выходов сварщиков`}
          accent="slate"
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={ClipboardCheck}
          label="Проконтролировано"
          value={formatWelderStatisticValue(controlled, unit)}
          detail={`${formatWelderStatisticValue(summary.good, unit)} годен · ${formatWelderStatisticValue(summary.rejected, unit)} не годен`}
          accent="green"
          actionTitle="Открыть проконтролированные стыки"
          onClick={statisticGroupAction(onOpenRows, controlledGroups, 'Показаны проконтролированные стыки сварщиков', 'welders-controlled')}
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={Gauge}
          label="% брака"
          value={formatPercent(summary.defectPercent)}
          detail={`${formatWelderStatisticValue(summary.rejected, unit)} не годен из ${formatWelderStatisticValue(controlled, unit)} проконтролированных`}
          accent="amber"
          actionTitle="Открыть негодные стыки"
          onClick={statisticGroupAction(onOpenRows, rejectedGroups, 'Показаны негодные стыки сварщиков', 'welders-rejected')}
        />
      </div>

      <div className="rounded-md border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="relative min-w-[260px] flex-1">
            <span className="sr-only">Поиск клейма или ФИО</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input value={stampSearch} onBlur={searchHistory.finish} onChange={(event) => setStampSearch(event.target.value)} placeholder="Клеймо НАКС, внутреннее или ФИО" className="h-10 rounded-md border-slate-200 bg-white pl-9 text-sm" />
            {stampSearch.trim() ? <button type="button" className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700" title="Очистить поиск" onClick={() => setStampSearch('')}><X className="h-4 w-4" /></button> : null}
          </label>
          <WelderToolbarSegments
            label="Показать"
            options={[
              ['all', 'Все'],
              ['rejected', 'Есть брак'],
              ['waitingRequest', 'Без заявки'],
              ['waitingControl', 'Ожидает НК'],
            ]}
            value={quickFilter}
            onChange={(value) => setQuickFilter(value as typeof quickFilter)}
          />
          <WelderToolbarSegments
            label="Сортировка"
            options={[
              ['total', 'Объем'],
              ['average', 'В смену'],
              ['defect', '% брака'],
              ['stamp', 'Клеймо'],
            ]}
            value={sortMode}
            onChange={(value) => setSortMode(value as typeof sortMode)}
          />
        </div>
      </div>

      <WelderRankingPanel onOpenRows={onOpenRows} rows={summary.rows} sortMode={sortMode} unit={unit} />

      <Panel
        title="Отчет по сварщикам"
        subtitle="Считаются только фактические клейма. Если у внутреннего клейма есть связанное клеймо НАКС, в отчете показывается НАКС."
      >
        {sourceSummary.rows.length > 0 ? (
          <WelderStatisticsGrid rows={filteredRows} onRowsChange={onRowsChange} expandedStamps={expandedStamps}
            jointFilter={jointFilter} onOpenRows={onOpenRows} onToggle={toggleExpandedStamp} unit={unit} />
        ) : (
          <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 p-6 text-sm text-slate-500">
            За выбранный период нет стыков с заполненными фактическими клеймами.
          </div>
        )}
      </Panel>
    </div>
  )
}

function WelderToolbarSegments({ label, onChange, options, value }: { label: string; onChange: (value: string) => void; options: Array<[string, string]>; value: string }) {
  return (
    <div>
      <div className="mb-1 text-[11px] font-medium text-slate-500">{label}</div>
      <div className="inline-flex flex-wrap rounded-md border border-slate-200 bg-slate-50 p-0.5">
        {options.map(([optionValue, optionLabel]) => (
          <button key={optionValue} type="button" className={cn('rounded px-2.5 py-1.5 text-xs font-medium transition-colors', value === optionValue ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-800')} onClick={() => onChange(optionValue)}>{optionLabel}</button>
        ))}
      </div>
    </div>
  )
}

function WelderRankingPanel({ onOpenRows, rows, sortMode, unit }: { onOpenRows?: StatisticsPageProps['onOpenWeldRowIds']; rows: WelderStatisticsRow[]; sortMode: 'total' | 'average' | 'defect' | 'stamp'; unit: StatisticsUnit }) {
  const visibleRows = rows.slice(0, 12)
  const rankingMode = sortMode === 'average' || sortMode === 'defect' ? sortMode : 'total'
  const maxValue = Math.max(1, ...visibleRows.map((row) => getWelderRankingValue(row, rankingMode)))
  const metricLabel = rankingMode === 'defect' ? '% брака' : rankingMode === 'average' ? `${unit === 'joints' ? 'стыков' : 'WDI'} в смену` : unit === 'joints' ? 'стыков' : 'WDI'
  return (
    <Panel
      title="Сравнение сварщиков"
      subtitle={`Первые ${visibleRows.length} по текущей сортировке. Процент брака всегда показан вместе с количеством проконтролированных работ.`}
      headerAction={<span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">{metricLabel}</span>}
    >
      {visibleRows.length > 0 ? (
        <div className="space-y-2">
          {visibleRows.map((row, index) => {
            const value = getWelderRankingValue(row, rankingMode)
            const controlled = row.good + row.rejected
            const rowIds = rankingMode === 'defect' ? row.rejectedRowIds : row.rowIds
            const content = (
              <>
                <span className="w-6 shrink-0 text-center text-xs font-medium tabular-nums text-slate-400">{index + 1}</span>
                <span className="w-28 shrink-0 truncate text-sm font-semibold text-slate-800" title={`${row.stamp}${row.welderName ? ` · ${row.welderName}` : ''}`}>{row.stamp}</span>
                <span className="relative h-7 min-w-0 flex-1 overflow-hidden rounded bg-slate-100">
                  <span className={cn('absolute inset-y-0 left-0 rounded', rankingMode === 'defect' ? 'bg-rose-200' : rankingMode === 'average' ? 'bg-indigo-200' : 'bg-sky-200')} style={{ width: `${value > 0 ? Math.max(2, (value / maxValue) * 100) : 0}%` }} />
                  <span className="relative flex h-full items-center justify-end px-2 text-xs font-semibold tabular-nums text-slate-800">{rankingMode === 'defect' ? formatPercent(value) : formatAverageStatisticValue(value)}</span>
                </span>
                <span className="hidden w-32 shrink-0 text-right text-xs text-slate-500 sm:block">{rankingMode === 'defect' ? `из ${formatWelderStatisticValue(controlled, unit)}` : `${formatPercent(row.defectPercent)} брака`}</span>
                {rowIds.length > 0 ? <ArrowUpRight className="h-4 w-4 shrink-0 text-sky-600" /> : null}
              </>
            )
            return onOpenRows && rowIds.length > 0 ? (
              <button key={row.stamp} type="button" className="flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-sky-100 hover:bg-sky-50/55" title={`Открыть стыки сварщика ${row.stamp}`} onClick={() => onOpenRows(rowIds, `Показаны стыки сварщика ${row.stamp}: ${rowIds.length}.`)}>{content}</button>
            ) : <div key={row.stamp} className="flex items-center gap-2 px-2 py-1.5">{content}</div>
          })}
        </div>
      ) : <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 p-5 text-sm text-slate-500">Нет сварщиков по текущему поиску и фильтрам.</div>}
    </Panel>
  )
}

function getWelderRankingValue(row: WelderStatisticsRow, mode: 'total' | 'average' | 'defect') {
  if (mode === 'defect') return row.defectPercent
  if (mode === 'average') return row.daily.length > 0 ? row.total / row.daily.length : 0
  return row.total
}

const welderGridRowId = ({ data }: { data: WelderStatisticsRow }) => data.stamp

function WelderStatisticsGrid({ rows, expandedStamps, jointFilter, onOpenRows, onToggle, onRowsChange, unit }: {
  rows: WelderStatisticsRow[]
  expandedStamps: ReadonlySet<string>
  jointFilter: WelderStatisticsJointFilter
  onOpenRows?: StatisticsPageProps['onOpenWeldRowIds']
  onToggle: (stamp: string) => void
  onRowsChange: (rows: WelderStatisticsRow[]) => void
  unit: StatisticsUnit
}) {
  const columns = useMemo<ColDef<WelderStatisticsRow>[]>(() => {
    const metric = (headerName: string, key: 'total' | 'good' | 'waitingRequest' | 'waitingControl' | 'rejected', f: 'fTotal' | 'fGood' | 'fWaitingRequest' | 'fWaitingControl' | 'fRejected', s: 'sTotal' | 'sGood' | 'sWaitingRequest' | 'sWaitingControl' | 'sRejected'): ColDef<WelderStatisticsRow> => ({
      colId: key, headerName, initialFlex: 1, minWidth: 125,
      cellClass: `statistics-cell statistics-number ${key === 'good' ? 'text-emerald-700' : key === 'rejected' ? 'text-rose-700' : ''}`,
      valueGetter: ({ data }) => data?.[key],
      cellRenderer: ({ data }: ICellRendererParams<WelderStatisticsRow>) => data &&
        <WelderValueWithSplit total={data[key]} f={data[f]} s={data[s]} jointFilter={jointFilter} unit={unit} />,
    })
    return ([{
      colId: 'stamp', headerName: 'Клеймо', pinned: 'left', minWidth: 200, initialFlex: 1.4,
      cellClass: 'statistics-cell', autoHeight: true, valueGetter: ({ data }) => data?.stamp,
      cellRenderer: ({ data }: ICellRendererParams<WelderStatisticsRow>) => data && <div className="flex w-full items-center gap-2">
        <button type="button" aria-expanded={expandedStamps.has(data.stamp)} aria-label={`Подробности сварщика ${data.stamp}`}
          className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => onToggle(data.stamp)}>
          {expandedStamps.has(data.stamp) ? <ChevronDown className="h-4 w-4 shrink-0" /> : <ChevronRight className="h-4 w-4 shrink-0" />}
          <span className="min-w-0"><span className="block font-semibold text-slate-900">{data.stamp}</span>
          {data.welderName ? <span className="mt-1 block text-xs text-slate-500">{data.welderName}</span> : null}</span>
        </button>
        {onOpenRows && data.rowIds.length > 0 ? <button type="button" className="shrink-0 rounded p-1 text-sky-600 hover:bg-sky-100"
          title={`Открыть стыки сварщика ${data.stamp}`} onClick={() => onOpenRows(data.rowIds, `Показаны стыки сварщика ${data.stamp}: ${data.rowIds.length}.`)}><ArrowUpRight className="h-4 w-4" /></button> : null}
      </div>,
    }, metric('Всего', 'total', 'fTotal', 'sTotal'), metric('Годен', 'good', 'fGood', 'sGood'),
      metric('Ожидает заявку', 'waitingRequest', 'fWaitingRequest', 'sWaitingRequest'),
      metric('Ожидает НК', 'waitingControl', 'fWaitingControl', 'sWaitingControl'),
      metric('Не годен', 'rejected', 'fRejected', 'sRejected'), {
        colId: 'defect', headerName: '% брака', minWidth: 135, initialFlex: 1, cellClass: 'statistics-cell statistics-number',
        valueGetter: ({ data }) => data?.defectPercent,
        cellRenderer: ({ data }: ICellRendererParams<WelderStatisticsRow>) => data && <div>{formatPercent(data.defectPercent)} <span className="text-xs text-slate-400">из {formatWelderStatisticValue(data.good + data.rejected, unit)}</span></div>,
      }] satisfies ColDef<WelderStatisticsRow>[]).map(column => ({ ...column, sortable: false }))
  }, [expandedStamps, jointFilter, onOpenRows, onToggle, unit])
  const detail = useMemo(() => ({ data }: ICellRendererParams<WelderStatisticsRow>) => data &&
    <div className="statistics-detail"><WelderStatisticsDetails row={data} jointFilter={jointFilter} onOpenRows={onOpenRows} unit={unit} /></div>,
    [jointFilter, onOpenRows, unit])
  return <div data-statistics-grid="welders">
    <ReadOnlyGrid label="Отчет по сварщикам" filterLocation="gridFilters" columnFilters onDisplayedRowsChange={onRowsChange} pageScroll rowData={rows} columnDefs={columns}
      getRowId={welderGridRowId} rowHeight={76} masterDetail detailCellRenderer={detail} expandedIds={expandedStamps}
      onRowClicked={({ data, node, event }) => { if (!node.detail && data && event?.target instanceof Element && !event.target.closest('button, a, .statistics-detail')) onToggle(data.stamp) }} />
  </div>
}

function WelderStatisticsDetails({ jointFilter, onOpenRows, row, unit }: { jointFilter: WelderStatisticsJointFilter; onOpenRows?: StatisticsPageProps['onOpenWeldRowIds']; row: WelderStatisticsRow; unit: StatisticsUnit }) {
  const unitLabel = unit === 'joints' ? 'стыков' : 'WDI'
  const unitDescription = unit === 'joints' ? 'в стыках' : 'в дюймах (WDI)'
  const maxDaily = Math.max(1, ...row.daily.map((bucket) => bucket.total))
  const activeDays = row.daily.length
  const averagePerActiveDay = activeDays > 0 ? row.total / activeDays : 0
  const controlled = row.good + row.rejected

  return (
    <div className="rounded-md border border-sky-200 bg-white shadow-sm">
      <div className="grid gap-3 border-b border-slate-100 p-3 xl:grid-cols-[0.72fr_1.28fr]">
        <section>
          <div className="mb-2 text-xs font-semibold uppercase text-slate-400">Выработка</div>
          <div className="grid grid-cols-2 gap-2">
            <WelderSummaryCard label={`В смену, ${unitLabel}`} value={formatWelderStatisticValue(averagePerActiveDay, unit)} detail={activeDays > 0 ? `${activeDays} дн. работы` : 'нет дней работы'} />
            <WelderSummaryCard label="Всего" value={formatWelderStatisticValue(row.total, unit)} f={row.fTotal} groupMetric="total" groups={row.materialGroups} s={row.sTotal} jointFilter={jointFilter} unit={unit} />
          </div>
        </section>
        <section>
          <div className="mb-2 text-xs font-semibold uppercase text-slate-400">Качество и очередь</div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
            <WelderSummaryCard accent="green" label="Годен" value={formatWelderStatisticValue(row.good, unit)} f={row.fGood} groupMetric="good" groups={row.materialGroups} s={row.sGood} jointFilter={jointFilter} unit={unit} />
            <WelderSummaryCard accent="blue" label="Без заявки" value={formatWelderStatisticValue(row.waitingRequest, unit)} f={row.fWaitingRequest} groupMetric="waitingRequest" groups={row.materialGroups} s={row.sWaitingRequest} jointFilter={jointFilter} unit={unit} />
            <WelderSummaryCard accent="indigo" label="Ожидает НК" value={formatWelderStatisticValue(row.waitingControl, unit)} f={row.fWaitingControl} groupMetric="waitingControl" groups={row.materialGroups} s={row.sWaitingControl} jointFilter={jointFilter} unit={unit} />
            <WelderSummaryCard accent="rose" label="Не годен" value={formatWelderStatisticValue(row.rejected, unit)} f={row.fRejected} groupMetric="rejected" groups={row.materialGroups} s={row.sRejected} jointFilter={jointFilter} unit={unit} />
            <WelderSummaryCard align="center" label="% брака" value={formatPercent(row.defectPercent)} detail={`из ${formatWelderStatisticValue(controlled, unit)}`} style={getDefectCardStyle(row.defectPercent)} />
          </div>
        </section>
      </div>
      <div className="bg-sky-50/25 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div><div className="text-sm font-semibold text-slate-900">Динамика по дням</div><div className="text-xs text-slate-500">Фактическое клеймо {row.stamp}, {unitDescription}. Нажмите на день, чтобы открыть стыки.</div></div>
          <span className="rounded-md border border-sky-100 bg-white px-2 py-1 text-xs font-medium text-sky-800">{formatWelderStatisticValue(row.total, unit)} {unitLabel}</span>
        </div>
        {row.daily.length > 0 ? (
          <StatisticsTimeline label={`Динамика сварщика ${row.stamp} по дням`} className="pb-1">
            <div className="flex min-w-max items-end gap-2 rounded-md border border-slate-100 bg-white/80 px-3 py-3">
              {row.daily.map((bucket) => {
                const height = Math.max(12, (bucket.total / maxDaily) * 92)
                const title = `${formatDisplayDate(bucket.date)}: ${formatWelderStatisticValue(bucket.total, unit)} ${unitLabel}; стыков ${bucket.joints}`
                const content = <><div className="flex h-24 w-8 items-end rounded-md border border-sky-100 bg-white px-1"><div className="w-full rounded-t bg-sky-300 shadow-sm" style={{ height }} /></div><div className="text-[11px] font-semibold leading-3 text-slate-700">{formatDisplayDate(bucket.date).slice(0, 5)}</div><div className="text-[11px] leading-3 text-sky-700">{formatWelderStatisticValue(bucket.total, unit)}</div></>
                return onOpenRows && bucket.rowIds.length > 0 ? (
                  <button type="button" key={bucket.date} className="grid w-12 justify-items-center gap-1 rounded py-1 hover:bg-sky-50" title={`${title}. Открыть стыки`} onClick={() => onOpenRows(bucket.rowIds, `Показаны стыки сварщика ${row.stamp} за ${formatDisplayDate(bucket.date)}: ${bucket.rowIds.length}.`)}>{content}</button>
                ) : <div key={bucket.date} className="grid w-12 justify-items-center gap-1" title={title}>{content}</div>
              })}
            </div>
          </StatisticsTimeline>
        ) : <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">По дням нет данных для выбранного периода.</div>}
      </div>
    </div>
  )
}

function WelderSummaryCard({
  accent = 'slate',
  align = 'left',
  detail,
  f,
  groupMetric,
  groups,
  jointFilter,
  label,
  s,
  style,
  unit,
  value,
}: {
  accent?: 'slate' | 'green' | 'blue' | 'indigo' | 'rose'
  align?: 'left' | 'center'
  detail?: string
  f?: number
  groupMetric?: keyof Pick<WelderStatisticsRow['materialGroups'][number], 'total' | 'good' | 'waitingRequest' | 'waitingControl' | 'rejected'>
  groups?: WelderStatisticsRow['materialGroups']
  jointFilter?: WelderStatisticsJointFilter
  label: string
  s?: number
  style?: CSSProperties
  unit?: StatisticsUnit
  value: string
}) {
  const accentClass = {
    slate: 'border-slate-200 bg-slate-50/85 text-slate-900',
    green: 'border-emerald-100 bg-emerald-50/55 text-emerald-900',
    blue: 'border-sky-100 bg-sky-50/60 text-sky-900',
    indigo: 'border-indigo-100 bg-indigo-50/55 text-indigo-900',
    rose: 'border-rose-100 bg-rose-50/55 text-rose-900',
  }[accent]
  const groupDetails =
    groups && groupMetric
      ? groups
          .map((group) => ({ key: group.key, value: group[groupMetric] }))
          .filter((group) => group.value > 0)
          .sort((left, right) => right.value - left.value || left.key.localeCompare(right.key, 'ru', { numeric: true }))
      : []
  const visibleGroups = groupDetails.slice(0, 2)
  const hiddenGroups = Math.max(0, groupDetails.length - visibleGroups.length)
  const groupUnitLabel = unit === 'joints' ? 'ст.' : 'WDI'

  return (
    <div
      className={cn(
        'min-h-[72px] rounded-md border px-2.5 py-2 shadow-sm',
        align === 'center' ? 'flex flex-col items-center justify-center text-center' : '',
        accentClass,
      )}
      style={style}
    >
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 text-base font-semibold leading-none">{value}</div>
      {detail ? <div className="mt-1 text-[11px] font-medium leading-4 text-slate-500">{detail}</div> : null}
      {jointFilter === 'all' && typeof f === 'number' && typeof s === 'number' && unit ? (
        <div className="mt-2 grid grid-cols-2 gap-1">
          <span className="flex items-center justify-between gap-1 rounded border border-slate-200/80 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-500 shadow-[0_1px_0_rgba(15,23,42,0.03)]">
            <span className="text-slate-500">F</span>
            <span className="tabular-nums text-slate-800">{formatWelderStatisticValue(f, unit)}</span>
          </span>
          <span className="flex items-center justify-between gap-1 rounded border border-slate-200/80 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-500 shadow-[0_1px_0_rgba(15,23,42,0.03)]">
            <span className="text-slate-500">S</span>
            <span className="tabular-nums text-slate-800">{formatWelderStatisticValue(s, unit)}</span>
          </span>
        </div>
      ) : null}
      {visibleGroups.length > 0 ? (
        <div className="mt-2 grid gap-1" title={WELDER_GROUP_BREAKDOWN_TOOLTIP}>
          {visibleGroups.map((group) => (
            <div
              key={group.key}
              className="flex min-w-0 items-center justify-between gap-2 rounded border border-slate-200/80 bg-white px-1.5 py-0.5 text-[10.5px] leading-4 text-slate-500 shadow-[0_1px_0_rgba(15,23,42,0.03)]"
            >
              <span className="min-w-0 truncate font-semibold text-slate-800">{group.key}</span>
              <span className="shrink-0 tabular-nums text-slate-700">
                {formatWelderStatisticValue(group.value, unit ?? 'joints')} {groupUnitLabel}
              </span>
            </div>
          ))}
          {hiddenGroups > 0 ? (
            <div className="rounded border border-slate-200/80 bg-white px-1.5 py-0.5 text-[10.5px] font-medium leading-4 text-slate-500">
              еще {hiddenGroups}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function getDefectCardStyle(defectPercent: number): CSSProperties {
  const clamped = Math.max(0, Math.min(25, defectPercent))
  const ratio = clamped <= 4 ? 0 : (clamped - 4) / 21
  const hue = ratio < 0.5 ? 145 - ratio * 2 * 95 : 50 - (ratio - 0.5) * 2 * 50
  return {
    backgroundColor: `hsl(${hue} 82% 96%)`,
    borderColor: `hsl(${hue} 72% 84%)`,
  }
}

function WelderValueWithSplit({
  f,
  jointFilter,
  s,
  total,
  unit,
}: {
  f: number
  jointFilter: WelderStatisticsJointFilter
  s: number
  total: number
  unit: StatisticsUnit
}) {
  return (
    <div className="flex flex-col items-end gap-1">
      <span>{formatWelderStatisticValue(total, unit)}</span>
      {jointFilter === 'all' ? (
        <span className="flex flex-wrap justify-end gap-1 text-[11px] font-normal text-slate-500">
          <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5">F: {formatWelderStatisticValue(f, unit)}</span>
          <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5">S: {formatWelderStatisticValue(s, unit)}</span>
        </span>
      ) : null}
    </div>
  )
}

function LineSummaryPanel({
  onOpenRows,
  summary,
  sourceRows,
  onRowsChange,
  unit,
}: {
  onOpenRows?: StatisticsPageProps['onOpenWeldRowIds']
  summary: LineSummary
  sourceRows: LineSummaryRow[]
  onRowsChange: (rows: LineSummaryRow[]) => void
  unit: StatisticsUnit
}) {
  const coverage = summarizeLineCoverage(summary.rows)
  const completedLines = summary.rows.filter((row) => coverage.completedLineKeys.has(row.lineKey))
  const remainingLines = summary.rows.filter((row) => !coverage.completedLineKeys.has(row.lineKey))
  const completedLineGroups = completedLines.map((row) => row.rowIds)
  const remainingGroups = remainingLines.map((row) => row.remainingRowIds)
  const completedGroups = summary.rows.map((row) => row.completedRowIds)

  return (
    <div className="space-y-4">
      <div className="grid grid-flow-col auto-cols-[minmax(170px,1fr)] gap-3 overflow-x-auto pb-1" aria-label="Итоги полинейной сводки">
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={Gauge}
          label="Линий всего"
          value={String(coverage.lines)}
          detail="Количество линий в выбранном срезе"
          accent="slate"
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={ClipboardCheck}
          label="Сварено полностью"
          value={String(coverage.completedLines)}
          detail="По датам сварки, без оценки годности НК"
          accent="green"
          actionTitle="Открыть стыки сваренных линий"
          onClick={statisticGroupAction(onOpenRows, completedLineGroups, 'Показаны стыки полностью сваренных линий', 'lines-complete')}
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={TimerReset}
          label="Линий с остатком"
          value={String(coverage.lines - coverage.completedLines)}
          detail="Требуют завершения сварки"
          accent="amber"
          actionTitle="Открыть незаваренные стыки этих линий"
          onClick={statisticGroupAction(onOpenRows, remainingGroups, 'Показан текущий остаток по линиям', 'lines-remaining')}
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={TimerReset}
          label="Общий остаток"
          value={formatStatisticValue(summary.remaining, unit)}
          detail={`Из общего объема ${formatStatisticValue(summary.total, unit)}`}
          accent="amber"
          actionTitle="Открыть текущий остаток"
          onClick={statisticGroupAction(onOpenRows, remainingGroups, 'Показан текущий остаток по линиям', 'lines-remaining')}
        />
        <MetricCard
          compact
          wrapDetail
          wrapLabel
          icon={LineChart}
          label="Выполнено"
          value={formatPercent(summary.total > 0 ? (summary.completed / summary.total) * 100 : 0)}
          detail={`${formatStatisticValue(summary.completed, unit)} из ${formatStatisticValue(summary.total, unit)}`}
          accent="blue"
          actionTitle="Открыть выполненные стыки"
          onClick={statisticGroupAction(onOpenRows, completedGroups, 'Показаны выполненные стыки по линиям', 'lines-welded')}
        />
        <MetricCard compact wrapDetail wrapLabel icon={FileText} label="Линий с PDF"
          value={coverage.lines ? formatSchemeCoveragePercent(coverage.pdfLines / coverage.lines * 100) : '—'}
          detail={`${coverage.pdfLines} из ${coverage.lines} линий`} accent="indigo" />
        <MetricCard compact wrapDetail wrapLabel icon={MapPin} label="Стыков на схемах"
          value={coverage.total ? formatSchemeCoveragePercent(coverage.placed / coverage.total * 100) : '—'}
          detail={`${coverage.placed} из ${coverage.total} стыков`} accent="blue" />
      </div>
      {unit === 'wdi' ? <p className="text-xs text-slate-500">WDI относится к F/S; ОП учитываются в режиме «Стыки». «Состав» и показатели схем всегда показаны в физических стыках.</p> : null}

      <Panel
        title="Полинейная сводка"
        subtitle="Список линий по проекту/шифру. Каждое физическое соединение учитывается один раз по актуальному продолжению; выполнение определяется датой сварки независимо от результата контроля."
      >
        {sourceRows.length > 0 ? (
          <LineSummaryGrid onOpenRows={onOpenRows} rows={sourceRows} onRowsChange={onRowsChange} unit={unit} />
        ) : (
          <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 p-6 text-sm text-slate-500">
            В выбранном срезе нет актуальных линий для сводки.
          </div>
        )}
      </Panel>
    </div>
  )
}

const lineGridRowId = ({ data }: { data: LineSummaryRow }) => data.key
const lineCompositionTypes = [
  { key: 'f', label: 'F', color: 'border-sky-200 bg-sky-50 text-sky-700' },
  { key: 's', label: 'S', color: 'border-violet-200 bg-violet-50 text-violet-700' },
  { key: 'op', label: 'ОП', color: 'border-amber-200 bg-amber-50 text-amber-800' },
] as const
const visibleLineComposition = (row: LineSummaryRow) => lineCompositionTypes.filter(({ key }) =>
  row.composition[key].total > 0 || row.composition[key].completed > 0)

function LineSummaryGrid({ onOpenRows, rows, onRowsChange, unit }: {
  onOpenRows?: StatisticsPageProps['onOpenWeldRowIds']
  rows: LineSummaryRow[]
  onRowsChange: (rows: LineSummaryRow[]) => void
  unit: StatisticsUnit
}) {
  const columns = useMemo<ColDef<LineSummaryRow>[]>(() => ([
    { field: 'projectTitle', headerName: 'Проект', initialFlex: 1, minWidth: 145 },
    { field: 'subtitleCode', headerName: 'Шифр', initialFlex: 1, minWidth: 145 },
    { field: 'line', headerName: 'Линия', initialFlex: 1.3, minWidth: 190,
      cellRenderer: ({ data }: ICellRendererParams<LineSummaryRow>) => data && <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 break-words font-semibold">{data.line}</span>
        {onOpenRows && data.rowIds.length > 0 ? <button type="button" className="shrink-0 rounded p-1 text-sky-600 hover:bg-sky-50" title={`Открыть стыки линии ${data.line}`} onClick={() => onOpenRows(data.rowIds, `Показаны стыки линии ${data.line}: ${data.rowIds.length}.`)}><ArrowUpRight className="h-4 w-4" /></button> : null}
      </div>,
    },
    { field: 'groupName', headerName: 'Группа', headerTooltip: 'Группа трубопровода', minWidth: 110, initialFlex: .6 },
    { field: 'category', headerName: 'Категория', headerTooltip: 'Категория трубопровода', minWidth: 110, initialFlex: .6 },
    { field: 'weldControlPercent', headerName: 'Контроль, %', headerTooltip: 'Контроль швов, %', minWidth: 115, initialFlex: .6 },
    { colId: 'completed', headerName: `Выполнение, ${unit === 'joints' ? 'стыки' : 'WDI'}`, minWidth: 220, initialFlex: 1.3,
      valueGetter: ({ data }) => data?.completed,
      cellRenderer: ({ data }: ICellRendererParams<LineSummaryRow>) => data && <LineCompletionCell row={data} unit={unit} /> },
    { colId: 'composition', headerName: 'Состав', minWidth: 175, initialFlex: 1,
      headerTooltip: 'F / S / ОП: сварено / всего, в физических стыках, независимо от выбранной единицы.',
      valueGetter: ({ data }) => data ? formatLineComposition(data) : '',
      cellRenderer: ({ data }: ICellRendererParams<LineSummaryRow>) => data && <div className="flex flex-wrap gap-1 py-1 text-xs text-slate-600">
        {visibleLineComposition(data).map(({ key, label, color }) => <span key={key} className={`rounded border px-1.5 py-0.5 whitespace-nowrap tabular-nums ${color}`}>{label} {data.composition[key].completed}/{data.composition[key].total}</span>)}
        {visibleLineComposition(data).length === 0 ? <span className="text-slate-400">—</span> : null}
      </div> },
    { colId: 'remaining', headerName: `Остаток ${unit === 'joints' ? 'стыки' : 'WDI'}`, minWidth: 150, initialFlex: 1,
      valueGetter: ({ data }) => data?.remaining,
      valueFormatter: ({ value }) => formatStatisticValue(Number(value ?? 0), unit) },
    { colId: 'schemePercent', headerName: '% на схеме', minWidth: 115, initialFlex: .6,
      headerTooltip: 'Действующие физические стыки на основном PDF / все действующие физические стыки линии. Вся линия, включая ОП; архивные и серые исторические точки исключены.',
      valueGetter: ({ data }) => data ? lineSchemePercent(data) : null,
      valueFormatter: ({ value }) => formatSchemeCoveragePercent(value),
      cellRenderer: ({ value }: ICellRendererParams<LineSummaryRow, number | null>) => <LineSchemeProgressCell percent={value ?? null} /> },
  ] satisfies ColDef<LineSummaryRow>[]).map(column => ({ ...column, cellClass: 'statistics-cell', wrapText: true, autoHeight: true })), [onOpenRows, unit])
  return <div data-statistics-grid="lines">
    <ReadOnlyGrid label="Полинейная сводка" filterLocation="gridFilters" columnFilters onDisplayedRowsChange={onRowsChange} pageScroll rowData={rows} columnDefs={columns} rowHeight={76} getRowId={lineGridRowId} />
  </div>
}

function formatLineComposition(row: LineSummaryRow) {
  return visibleLineComposition(row).map(({ key, label }) => `${label} ${row.composition[key].completed}/${row.composition[key].total}`).join(' · ') || '—'
}

function LineSchemeProgressCell({ percent }: { percent: number | null }) {
  if (percent == null) return <span className="block text-right text-slate-400">—</span>
  return <div className="ml-auto w-full max-w-[140px]">
    <div className="text-right text-xs tabular-nums text-slate-600">{formatSchemeCoveragePercent(percent)}</div>
    <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-sky-300" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} /></div>
  </div>
}

function LineCompletionCell({ row, unit }: { row: LineSummaryRow; unit: StatisticsUnit }) {
  const percent = row.total > 0 ? (row.completed / row.total) * 100 : 0
  return (
    <div className="ml-auto w-full max-w-[240px]">
      <div className="flex items-center justify-end gap-2 text-xs tabular-nums text-slate-500"><strong className="text-slate-800">{formatStatisticValue(row.completed, unit)} / {formatStatisticValue(row.total, unit)}</strong><span>{formatPercent(percent)}</span></div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-sky-300" style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} /></div>
    </div>
  )
}

type StatisticsPrintableReportInput = {
  supportSummary: SupportStatisticsSummary
  activeTab: StatisticsTab
  dynamics: WeldingDynamicsSummary
  dynamicsTableGrouping: WeldingDynamicsTableGrouping
  jointFilter: WelderStatisticsJointFilter
  lineSummary: LineSummary
  lnkMethods: StatisticsMethodSummary[]
  periodLabel: string
  periodDescription: string
  scopeLabel: string
  summary: StatisticsSummary
  unofficialCount: number
  unofficialValue: number
  unit: StatisticsUnit
  welderSummary: WelderStatisticsSummary
}

function buildStatisticsPrintableReport(input: StatisticsPrintableReportInput): PrintableReport {
  if (input.activeTab === 'supports') return buildSupportStatisticsReport(input.supportSummary, input.periodLabel, input.scopeLabel)
  const {
    activeTab,
    dynamics,
    dynamicsTableGrouping,
    jointFilter,
    lineSummary,
    lnkMethods,
    periodLabel,
    periodDescription,
    scopeLabel,
    summary,
    unofficialCount,
    unofficialValue,
    unit,
    welderSummary,
  } = input
  const unitLabel = unit === 'wdi' ? 'WDI' : 'стыки'
  const baseMeta = [
    { label: 'Срез', value: scopeLabel },
    { label: 'Период', value: activeTab === 'lineSummary' ? 'Текущие данные' : periodLabel },
    { label: 'Единица', value: unitLabel },
  ]

  if (activeTab === 'general') {
    const jointTypeTable = buildWeldingDynamicsJointTypeTable(
      dynamics,
      jointFilter,
      unit,
      dynamicsTableGrouping,
    )
    const statusRows: Array<[string, number]> = [
      ['Годен', summary.good],
      ['Не годен', summary.rejected],
      ['Годен по дублю', summary.duplicateGood],
      ['Не годен по дублю', summary.duplicateRejected],
      ['Ожидает заявку', summary.waitingRequest],
      ['Ожидает НК', summary.waitingControl],
      ['Ожидает ремонт', summary.waitingRepair],
      ['Ожидает сварку', summary.waitingWeld],
    ]
    return {
      title: 'Статистика сварки',
      subtitle: periodDescription,
      meta: [...baseMeta, { label: 'Тип стыка', value: getJointFilterLabel(jointFilter) }],
      metrics: [
        {
          label: 'Сварено за период',
          value: formatGeneralStatisticValue(summary.welded, unit),
          detail: formatGeneralRejectedDetail(summary, unit),
          tone: 'blue',
        },
        {
          label: 'Годность',
          value: summary.good + summary.rejected > 0 ? formatPercent(summary.qualityPercent) : '—',
          detail: summary.good + summary.rejected > 0
            ? `${formatGeneralStatisticValue(summary.good, unit)} годен · ${formatGeneralStatisticValue(summary.rejected, unit)} не годен`
            : 'Нет результатов для расчета годности',
          tone: 'green',
        },
        {
          label: `В смену, ${unitLabel}`,
          value: formatAverageStatisticValue(dynamics.periodDays > 0 ? dynamics.totalValue / dynamics.periodDays : 0),
          detail: `${formatGeneralStatisticValue(dynamics.totalValue, unit)} за ${dynamics.periodDays} дн.`,
          tone: 'amber',
        },
        {
          label: 'Количество сварщиков',
          value: String(dynamics.totalWelders),
          detail: 'Уникальные фактические клейма за период',
          tone: 'blue',
        },
        {
          label: getAveragePerWelderShiftLabel(unit),
          value: formatValuePerWelderShift(dynamics.averageValuePerWelderShift, dynamics.welderShiftCount),
          detail: `Среднее число сварщиков в смену: ${formatAverageStatisticValue(dynamics.averageWeldersPerShift)}`,
          tone: 'slate',
        },
        {
          label: 'Ремонтов выполнено',
          value: formatGeneralStatisticValue(summary.completedRepairs, unit),
          detail: 'Учтённые соединения после ремонта или переварки, без повторного объёма',
          tone: 'slate',
        },
      ],
      charts: [
        {
          title: 'Динамика сварки',
          subtitle: `Общий объем по периодам, ${unitLabel}; в подписи указано число сварщиков по фактическим клеймам. Иерархия проектов и групп материалов приведена ниже.`,
          valueLabel: unitLabel,
          items: dynamics.buckets.map((bucket) => ({
            label: bucket.shortLabel,
            value: bucket.value,
            detail: `${bucket.welderCount} св. · ${bucket.welderShiftCount > 0 ? `${formatAverageStatisticValue(bucket.valuePerWelderShift)} ${unitLabel}/св.` : '—'}`,
          })),
        },
      ],
      tables: [
        ...(jointTypeTable ? [jointTypeTable] : []),
        ...(!jointTypeTable && dynamics.materialGroups.length > 0
          ? [{
              title: 'Группы материалов за период',
              columns: ['Группа материалов', unitLabel, 'Доля'],
              numericColumns: [1, 2],
              rows: dynamics.materialGroups.map((group) => [
                group.label,
                formatGeneralStatisticValue(group.value, unit),
                formatPercent(dynamics.totalValue > 0 ? (group.value / dynamics.totalValue) * 100 : 0),
              ]),
            }]
          : []),
        {
          title: 'Состояние стыков',
          columns: ['Состояние', unitLabel, 'Доля'],
          numericColumns: [1, 2],
          rows: statusRows.map(([label, value]) => [
            label,
            formatGeneralStatisticValue(value, unit),
            formatPercent(summary.totalRows > 0 ? (value / summary.totalRows) * 100 : 0),
          ]),
        },
        {
          title: 'Текущий остаток вне выбранного периода',
          columns: ['Состояние', unitLabel],
          numericColumns: [1],
          rows: [
            ['Всего в остатке', formatGeneralStatisticValue(summary.backlogTotal, unit)],
            ['Ожидает сварку', formatGeneralStatisticValue(summary.backlogWaitingWeld, unit)],
            ['Ожидает ремонт', formatGeneralStatisticValue(summary.backlogWaitingRepair, unit)],
          ],
        },
      ],
    }
  }

  if (activeTab === 'lnk') {
    return {
      title: 'Статистика ЛНК',
      subtitle: 'Заявки, заключения, результаты и текущие очереди по видам неразрушающего контроля.',
      meta: [...baseMeta, { label: 'Расчет', value: periodDescription }],
      metrics: [
        {
          label: 'Заявки ЛНК',
          value: formatPercent(summary.lnkRequestCoveragePercent),
          detail: `${summary.lnkCreatedRequests} из ${summary.lnkRequiredRequests} требуемых контролей`,
          tone: 'blue',
        },
        {
          label: 'Заключения ЛНК',
          value: formatPercent(summary.lnkClosurePercent),
          detail: `${formatStatisticValue(summary.lnkClosed, unit)} из ${formatStatisticValue(summary.lnkRequests, unit)} заявок`,
          tone: 'blue',
        },
        { label: 'Без заявки', value: formatStatisticValue(lnkMethods.reduce((total, method) => total + method.waitingRequest, 0), unit), detail: 'Требуемые позиции без заявки', tone: 'amber' },
        { label: 'Ожидает заключение', value: formatStatisticValue(lnkMethods.reduce((total, method) => total + method.waitingControl, 0), unit), detail: 'Заявки без результата', tone: 'blue' },
        { label: 'Не годен', value: formatStatisticValue(lnkMethods.reduce((total, method) => total + method.rejected, 0), unit), detail: 'Ремонт или вырез', tone: 'amber' },
        {
          label: 'Неофициальные стыки',
          value: String(unofficialCount),
          detail: `${formatStatisticValue(unofficialValue, unit)} в выбранной единице`,
          tone: 'slate',
        },
      ],
      charts: [
        {
          title: 'Закрытие заявок по видам контроля',
          valueLabel: unitLabel,
          items: lnkMethods.map((method) => ({
            label: method.code,
            value: method.closed,
            detail: `из ${formatStatisticValue(method.requests, unit)}`,
          })),
        },
      ],
      tables: [
        {
          title: 'Лаборатория по видам контроля',
          columns: ['Вид', 'Заявлено', 'Требуется', 'Заявлено, %', 'Закрыто', 'Заявок', 'Всего результатов', 'Без заявки', 'Ожидает заключение', 'Годен', 'Не годен', 'Закрытие'],
          numericColumns: [1, 2, 3, 4, 5, 6, 11],
          rows: lnkMethods.map((method) => [
            method.code,
            String(method.createdRequests),
            String(method.requiredRequests),
            formatPercent(method.requestCoveragePercent),
            formatStatisticValue(method.closed, unit),
            formatStatisticValue(method.requests, unit),
            formatStatisticValue(method.totalClosed, unit),
            `${formatStatisticValue(method.waitingRequest, unit)} · ${formatOptionalPercent(getStatisticRatioPercent(method.rowIds.waitingRequest.length, method.requiredRequests))}`,
            `${formatStatisticValue(method.waitingControl, unit)} · ${formatOptionalPercent(getStatisticRatioPercent(method.waitingControl, method.requests))}`,
            `${formatStatisticValue(method.good, unit)} · ${formatOptionalPercent(getStatisticRatioPercent(method.goodFromClosedRequests, method.closed))}`,
            `${formatStatisticValue(method.rejected, unit)} · ${formatOptionalPercent(getStatisticRatioPercent(method.rejectedFromClosedRequests, method.closed))}`,
            formatPercent(method.closurePercent),
          ]),
        },
        {
          title: 'Состояние стыков за период',
          columns: ['Состояние', unitLabel],
          numericColumns: [1],
          rows: [
            ['Годен', formatStatisticValue(summary.good, unit)],
            ['Не годен', formatStatisticValue(summary.rejected, unit)],
            ['Годен по дублю', formatStatisticValue(summary.duplicateGood, unit)],
            ['Не годен по дублю', formatStatisticValue(summary.duplicateRejected, unit)],
            ['Ожидает заявку', formatStatisticValue(summary.waitingRequest, unit)],
            ['Ожидает НК', formatStatisticValue(summary.waitingControl, unit)],
            ['Ожидает ремонт', formatStatisticValue(summary.waitingRepair, unit)],
          ],
        },
      ],
    }
  }

  if (activeTab === 'psto') {
    const method = summary.pstoMethod
    const tvmtMethod = summary.tvmtMethod
    return {
      title: 'Статистика ПСТО',
      subtitle: 'Заявки, проведение ПСТО и ТВМТ по последнему циклу каждого стыка.',
      meta: [...baseMeta, { label: 'Расчет', value: periodDescription }],
      metrics: [
        {
          label: 'Заявки ПСТО',
          value: formatPercent(summary.pstoRequestCoveragePercent),
          detail: `${summary.pstoCreatedRequests} из ${summary.pstoRequiredRequests} требуемых обработок`,
          tone: 'blue',
        },
        {
          label: 'Заключения ПСТО',
          value: formatPercent(summary.pstoClosurePercent),
          detail: `${formatStatisticValue(summary.pstoClosed, unit)} из ${formatStatisticValue(summary.pstoRequests, unit)} заявок`,
          tone: 'green',
        },
        { label: 'Без заявки', value: formatStatisticValue(method.waitingRequest, unit), detail: 'Требуемые позиции без заявки', tone: 'amber' },
        { label: 'Ожидает ПСТО', value: formatStatisticValue(method.waitingControl, unit), detail: 'Заявки без проведения', tone: 'blue' },
        { label: 'Проведено', value: formatStatisticValue(method.good, unit), detail: 'Заключения за выбранный период', tone: 'green' },
        {
          label: 'Заявки ТВМТ',
          value: formatPercent(tvmtMethod.requestCoveragePercent),
          detail: `${tvmtMethod.createdRequests} из ${tvmtMethod.requiredRequests} требуемых позиций`,
          tone: 'blue',
        },
        {
          label: 'Заключения ТВМТ',
          value: formatPercent(tvmtMethod.closurePercent),
          detail: `${formatStatisticValue(tvmtMethod.closed, unit)} из ${formatStatisticValue(tvmtMethod.requests, unit)} заявок`,
          tone: 'green',
        },
        { label: 'Негодная ТВМТ', value: formatStatisticValue(tvmtMethod.rejected, unit), detail: 'Результат последнего цикла; на действующей линии требуется повторная ПСТО', tone: 'amber' },
        {
          label: 'Неофициальные стыки',
          value: String(unofficialCount),
          detail: `${formatStatisticValue(unofficialValue, unit)} в выбранной единице`,
          tone: 'slate',
        },
      ],
      tables: [
        {
          title: 'ПСТО по этапам',
          columns: ['Требуется', 'Заявлено', 'Заявлено, %', 'Заявок', 'Закрыто', 'Всего заключений', 'Без заявки', 'Ожидает ПСТО', 'Проведено', 'Закрытие'],
          numericColumns: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
          rows: [[
            String(method.requiredRequests),
            String(method.createdRequests),
            formatPercent(method.requestCoveragePercent),
            formatStatisticValue(method.requests, unit),
            formatStatisticValue(method.closed, unit),
            formatStatisticValue(method.totalClosed, unit),
            formatStatisticValue(method.waitingRequest, unit),
            formatStatisticValue(method.waitingControl, unit),
            formatStatisticValue(method.good, unit),
            formatPercent(method.closurePercent),
          ]],
        },
        {
          title: 'ТВМТ последнего цикла',
          columns: ['Требуется', 'Заявлено', 'Заявлено, %', 'Заявок', 'Закрыто', 'Без заявки', 'Ожидает ТВМТ', 'Годен', 'Не годен', 'Закрытие'],
          numericColumns: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
          rows: [[
            String(tvmtMethod.requiredRequests),
            String(tvmtMethod.createdRequests),
            formatPercent(tvmtMethod.requestCoveragePercent),
            formatStatisticValue(tvmtMethod.requests, unit),
            formatStatisticValue(tvmtMethod.closed, unit),
            formatStatisticValue(tvmtMethod.waitingRequest, unit),
            formatStatisticValue(tvmtMethod.waitingControl, unit),
            formatStatisticValue(tvmtMethod.good, unit),
            formatStatisticValue(tvmtMethod.rejected, unit),
            formatPercent(tvmtMethod.closurePercent),
          ]],
        },
        {
          title: 'Состояние стыков за период',
          columns: ['Состояние', unitLabel],
          numericColumns: [1],
          rows: [
            ['Годен', formatStatisticValue(summary.good, unit)],
            ['Не годен', formatStatisticValue(summary.rejected, unit)],
            ['Годен по дублю', formatStatisticValue(summary.duplicateGood, unit)],
            ['Не годен по дублю', formatStatisticValue(summary.duplicateRejected, unit)],
            ['Ожидает заявку', formatStatisticValue(summary.waitingRequest, unit)],
            ['Ожидает НК', formatStatisticValue(summary.waitingControl, unit)],
            ['Ожидает ремонт', formatStatisticValue(summary.waitingRepair, unit)],
          ],
        },
      ],
    }
  }

  if (activeTab === 'welders') {
    const controlled = welderSummary.good + welderSummary.rejected
    return {
      title: 'Статистика сварщиков',
      subtitle: 'Расчет выполнен по фактическим клеймам: один уникальный сварщик получает 100% объёма, два разных — по 50%.',
      meta: [...baseMeta, { label: 'Тип стыка', value: getJointFilterLabel(jointFilter) }],
      metrics: [
        { label: 'Сварщиков', value: String(welderSummary.totalWelders), detail: 'Уникальные фактические клейма', tone: 'blue' },
        {
          label: 'Всего работ',
          value: formatWelderStatisticValue(welderSummary.total, unit),
          detail: unitLabel,
          tone: 'slate',
        },
        {
          label: 'Годен',
          value: formatWelderStatisticValue(welderSummary.good, unit),
          detail: `Ожидает заявку ${formatWelderStatisticValue(welderSummary.waitingRequest, unit)}`,
          tone: 'green',
        },
        {
          label: 'Проконтролировано',
          value: formatWelderStatisticValue(controlled, unit),
          detail: 'Годные + негодные',
          tone: 'blue',
        },
        {
          label: '% брака',
          value: formatPercent(welderSummary.defectPercent),
          detail: `${formatWelderStatisticValue(welderSummary.rejected, unit)} не годен`,
          tone: welderSummary.defectPercent > 25 ? 'rose' : welderSummary.defectPercent >= 5 ? 'amber' : 'green',
        },
      ],
      charts: [
        {
          title: 'Объем по сварщикам',
          subtitle: `Первые ${Math.min(24, welderSummary.rows.length)} сварщика по расчетному объему.`,
          valueLabel: unitLabel,
          items: [...welderSummary.rows]
            .sort((left, right) => right.total - left.total)
            .slice(0, 24)
            .map((row) => ({
              label: row.stamp,
              value: row.total,
              detail: row.welderName || '',
            })),
        },
      ],
      tables: [
        {
          title: 'Отчет по сварщикам',
          columns: ['Клеймо', 'ФИО', 'Всего', 'Годен', 'Ожидает заявку', 'Ожидает НК', 'Не годен', '% брака', 'Группы материалов'],
          numericColumns: [2, 3, 4, 5, 6, 7],
          rows: welderSummary.rows.map((row) => [
            row.stamp,
            row.welderName || '—',
            formatWelderStatisticValue(row.total, unit),
            formatWelderStatisticValue(row.good, unit),
            formatWelderStatisticValue(row.waitingRequest, unit),
            formatWelderStatisticValue(row.waitingControl, unit),
            formatWelderStatisticValue(row.rejected, unit),
            formatPercent(row.defectPercent),
            row.materialGroups
              .map((group) => `${group.key}: ${formatWelderStatisticValue(group.total, unit)}`)
              .join('; ') || '—',
          ]),
        },
      ],
    }
  }

  if (activeTab === 'lineSummary') {
    const coverage = summarizeLineCoverage(lineSummary.rows)
    return {
      title: 'Полинейная сводка',
      subtitle: 'Актуальный объем, выполнение и остаток по проектам, шифрам и линиям.',
      meta: baseMeta,
      metrics: [
        { label: 'Линий', value: String(coverage.lines), detail: 'В текущем срезе', tone: 'slate' },
        { label: `Всего, ${unitLabel}`, value: formatStatisticValue(lineSummary.total, unit), tone: 'blue' },
        {
          label: 'Выполнено',
          value: formatPercent(lineSummary.total > 0 ? (lineSummary.completed / lineSummary.total) * 100 : 0),
          detail: `${formatStatisticValue(lineSummary.completed, unit)} из ${formatStatisticValue(lineSummary.total, unit)}`,
          tone: 'green',
        },
        { label: `Остаток, ${unitLabel}`, value: formatStatisticValue(lineSummary.remaining, unit), tone: 'amber' },
        { label: 'Линий с PDF', value: coverage.lines ? formatSchemeCoveragePercent(coverage.pdfLines / coverage.lines * 100) : '—', detail: `${coverage.pdfLines} из ${coverage.lines} линий`, tone: 'slate' },
        { label: 'Стыков на схемах', value: coverage.total ? formatSchemeCoveragePercent(coverage.placed / coverage.total * 100) : '—', detail: `${coverage.placed} из ${coverage.total} стыков`, tone: 'blue' },
      ],
      charts: [
        {
          title: 'Выполнение по линиям',
          subtitle: `Первые ${Math.min(24, lineSummary.rows.length)} линии по общему объему.`,
          valueLabel: unitLabel,
          items: [...lineSummary.rows]
            .sort((left, right) => right.total - left.total)
            .slice(0, 24)
            .map((row) => ({
              label: row.line,
              value: row.completed,
              detail: `из ${formatStatisticValue(row.total, unit)}`,
            })),
        },
      ],
      tables: [
        {
          title: 'Линии',
          columns: ['Проект', 'Шифр', 'Линия', 'Группа трубопровода', 'Категория трубопровода', 'Контроль, %', 'Всего', 'Выполнено', 'Состав, сварено/всего (стыки)', 'Остаток', '% на схеме'],
          numericColumns: [5, 6, 7, 9, 10],
          rows: lineSummary.rows.map((row) => [
            row.projectTitle,
            row.subtitleCode,
            row.line,
            row.groupName,
            row.category,
            row.weldControlPercent,
            formatStatisticValue(row.total, unit),
            formatStatisticValue(row.completed, unit),
            formatLineComposition(row),
            formatStatisticValue(row.remaining, unit),
            formatSchemeCoveragePercent(lineSchemePercent(row)),
          ]),
        },
      ],
    }
  }

  throw new Error('Неизвестный раздел статистики.')
}

function getJointFilterLabel(filter: WelderStatisticsJointFilter) {
  return jointFilterOptions.find(([value]) => value === filter)?.[1] ?? 'Все'
}

function getStatisticsPeriodLabel(allPeriod: boolean, from: string, to: string) {
  if (allPeriod || (!from && !to)) return 'За весь период'
  if (from && to) return `${formatDisplayDate(from)} - ${formatDisplayDate(to)}`
  if (from) return `С ${formatDisplayDate(from)}`
  return `По ${formatDisplayDate(to)}`
}

function segmentButtonClass(active: boolean) {
  return cn(
    'inline-flex items-center justify-center rounded-md px-3 text-sm font-medium transition-colors',
    active ? 'bg-sky-50 text-sky-800 ring-1 ring-inset ring-sky-200' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-700',
  )
}

function getWeldingDynamicsBucketText(bucketUnitLabel: string) {
  if (bucketUnitLabel === 'день') return 'по дням'
  if (bucketUnitLabel === 'неделя') return 'по неделям'
  if (bucketUnitLabel === 'месяц') return 'по месяцам'
  if (bucketUnitLabel === 'квартал') return 'по кварталам'
  return 'по годам'
}

// Welder totals are contributions: two participants each own half a joint.
function formatWelderStatisticValue(value: number, unit: StatisticsUnit) {
  return unit === 'joints' ? formatAverageStatisticValue(value) : formatStatisticValue(value, unit)
}

const averageStatisticFormatter = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

function formatAverageStatisticValue(value: number) {
  return averageStatisticFormatter.format(Number.isFinite(value) ? value : 0)
}

function formatValuePerWelderShift(value: number, welderShiftCount: number) {
  return welderShiftCount > 0 ? formatAverageStatisticValue(value) : '—'
}

function getAveragePerWelderShiftLabel(unit: StatisticsUnit) {
  return unit === 'wdi'
    ? 'Средний WDI на сварщика в смену'
    : 'Среднее количество стыков на сварщика в смену'
}

function getScopeLabel(
  projects: string[],
  selectedSubtitles: string[],
  projectOptions: Array<{ value: string; label: string }>,
  subtitleOptions: Array<{ value: string; label: string }>,
) {
  if (!projects.length && selectedSubtitles.length === 0) return 'все проекты и шифры'
  const parts = []
  function selectedLabels(values: string[], options: Array<{ value: string; label: string }>) {
    if (values.length === 1) return options.find(option => option.value === values[0])?.label ?? values[0]
    const labels = new Map(options.map(option => [option.value, option.label]))
    return values.map(value => labels.get(value) ?? value).join(', ')
  }
  if (projects.length) parts.push(`${projects.length === 1 ? 'проект' : 'проекты'} ${selectedLabels(projects, projectOptions)}`)
  if (selectedSubtitles.length) parts.push(`шифры ${selectedLabels(selectedSubtitles, subtitleOptions)}`)
  return parts.join(' · ')
}
