import { useSearchHistory } from '@/lib/use-search-history'
import { useWorkspaceGridFilters } from '@/lib/use-workspace-grid-filters'
import { programLocationPatch } from '@/lib/line-program-location'
import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import { LineProgramDeleteDialog } from './line-program-delete-dialog'
import { useAccess } from '@/lib/security-context'
import type { FilterChangedEvent, GridApi } from 'ag-grid-community'
import { ProgramViewSettings } from './line-program-view-settings'
import { useProgramStickyHeaders } from './line-program-sticky-headers'
import { currentProgramTarget, revealProgramLine, revealProgramComposition } from './line-program-reveal'
import { PROGRAM_DEMAND_LABELS, SUPPORT_PROGRAM_DEMAND_LABELS } from '@/lib/line-program-labels'
import type { ProgramReportNavigation } from './line-program-context-menu'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Calculator, ListFilter, Plus, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LineProgramEditor } from './line-program-editor'
import { LineCalculation } from './line-program-calculation-view'
import { ProgramControlDetails } from './line-program-control-details'
import { ProgramDraftProvider } from './line-program-drafts'
import { ProgramOverviewGrid } from './line-program-overview-grid'
import { ProgramGridSessionProvider } from './line-program-grid-session'
import { useProgramScopeMenu, type ProgramScopeCommand, type ProgramScopeMenuEvent } from './line-program-scope-menu'
import { ProgramError, ProgramPagination, ProgramQuotaSummary, lineProgramQueryPolicy, programMetricLabelClass, programMetricValueClass, programMetricDetailClass } from './line-program-primitives'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { asSupportLineProgram, type LineProgramRecord, type LineProgramSaveRequest, type LineProgramTab } from '@/lib/line-program'
import { type LineProgramOverview } from '@/lib/line-program-overview'
import { type ProgramSelection } from '@/lib/line-program-workspace'
import type { PercentageLineNavigationRequest, PercentageLineNavigationOutcome } from '@/lib/percentage-line-navigation'
import { findLineProgram, getLineProgramPage, getLineProgramSection } from '@/server/line-program'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'
import { LineProgramReports, type LineProgramReportsHandle } from './line-program-reports'
import { LineProgramSectionCalculationDialog, type ProgramSectionDialogState } from './line-program-section-calculation-dialog'
import { PROGRAM_SECTION_METRICS, summarizeProgramSection, programSectionMetricSelection, type ProgramSectionMetric } from '@/lib/line-program-section-summary'

type Props = { onOpenReportRows?: ProgramReportNavigation; navigationRequest?: PercentageLineNavigationRequest | null; onNavigationHandled?: (id: number, outcome: PercentageLineNavigationOutcome) => void }
type Program = LineProgramRecord & { overview?: LineProgramOverview }
const EMPTY_PROGRAMS: Program[] = []
type Filter = 'all' | 'common' | 'pvk' | 'missing' | 'reduction' | 'excess' | 'additional' | 'configuration'
const filterNames: Record<Filter, string> = { all: 'Все линии', common: PROGRAM_DEMAND_LABELS.common, pvk: 'ПВК', missing: 'Есть НК к назначению', reduction: 'Есть возможное сокращение', excess: 'Есть лишний контроль', additional: 'Есть дополнительные стыки', configuration: 'Нужна настройка программы линии' }
const tabNames: LineProgramTab[] = ['lines', 'full', 'percentage', 'supports']
const emptyLine: LineProgramSaveRequest = { projectTitle: '', subtitleCode: '', line: '', category: null, groupName: null, weldControlPercent: null, pvkControlPercent: null }
const clearLineFocus = { lineId: null, lineView: null, ...programLocationPatch(), view: null, metric: null, panel: null, report: null, reportSelection: null, reportLine: null, reportStamp: null, totalsQ: null }
const programTab = (line: LineProgramRecord): LineProgramTab => line.family === 'supports' ? 'supports' : line.configurationIssue || line.weldControlPercent == null ? 'lines' : line.weldControlPercent === 100 ? 'full' : 'percentage'
function matches(line: Program, filter: Filter) {
  const o = line.overview
  if (filter === 'all') return true
  if (filter === 'configuration') return !!line.configurationIssue
  if (!o) return false
  if (filter === 'common' || filter === 'pvk') return !!(o[filter]?.required || o[filter]?.covered)
  if (filter === 'missing') return (o.common?.missing ?? 0) + (o.pvk?.missing ?? 0) > 0
  if (filter === 'reduction') return o.reducible > 0
  if (filter === 'excess') return (o.common?.excess ?? 0) + (o.pvk?.excess ?? 0) > 0
  return o[filter] > 0
}

export function LineProgramPage(props: Props) {
  return <ProgramDraftProvider><ProgramGridSessionProvider><LineProgramContent {...props} /></ProgramGridSessionProvider></ProgramDraftProvider>
}

function LineProgramContent({ navigationRequest, onNavigationHandled, onOpenReportRows }: Props) {
  const { can } = useAccess()
  const canEdit = can('lines.edit')
  const canExport = can('lines.export')
  const [deleting, setDeleting] = useState<LineProgramRecord | null>(null)
  const [overviewApi, setOverviewApi] = useState<GridApi | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  useProgramStickyHeaders(rootRef)
  const reportNavigationHandled = useStableEventCallback(onNavigationHandled)
  const { params, update } = useWorkspaceNavigation()
  const tab = tabNames.find(value => value === params.get('tab')) ?? 'lines'
  const search = (params.get('q') ?? '').slice(0, 200)
  const searchHistory = useSearchHistory(search)
  const focusId = Number(params.get('lineId'))
  const urlFocus = Number.isSafeInteger(focusId) && focusId > 0 ? focusId : null
  const setSearch = (value: string) => {
    update({ q: value.slice(0, 200) || null, ...clearLineFocus }, { replace: searchHistory.replace(value) })
  }
  const debouncedSearch = useDebouncedValue(search, 250)
  const filterKey = params.get('filter')
  const filter: Filter = filterKey && Object.hasOwn(filterNames, filterKey) ? filterKey as Filter : 'all'
  const [page, setPage] = useState(0)
  const [gridView, setGridView] = useState<{ source: Program[]; rows: Program[] } | null>(null)
  const [expanded, setExpanded] = useState(new Map<number, Program>())
  const [localEditor, setEditing] = useState<(LineProgramSaveRequest & Partial<Pick<LineProgramRecord, 'family' | 'inheritedWeldControlPercent' | 'inheritedPvkControlPercent'>>) | null>(null)
  const editing = canEdit && params.get('panel') === 'new-line' && tab === 'lines' ? emptyLine : canEdit && localEditor?.id ? localEditor : null
  const editingFilters = useRef<ReturnType<GridApi['getFilterModel']>>({})
  const edit = (value: LineProgramSaveRequest) => {
    editingFilters.current = structuredClone(overviewApi?.getFilterModel() ?? {})
    if (value.id) setEditing(value)
    else update({ panel: 'new-line' })
  }
  const [target, setTarget] = useState<{ id: number; selection: ProgramSelection } | null>(null)
  const [revealTarget, setRevealTarget] = useState<{ line: LineProgramRecord; filters: ReturnType<GridApi['getFilterModel']> } | null>(null)
  const [revealNotice, setRevealNotice] = useState('')
  const cancelledReveal = useRef<typeof revealTarget>(null)
  const [command, setCommand] = useState<{ lineId: number; value: ProgramScopeCommand } | null>(null)
  const metricKey = params.get('metric')
  const sectionMetric: ProgramSectionMetric | null = params.get('view') !== 'totals' ? null : metricKey && Object.hasOwn(PROGRAM_SECTION_METRICS, metricKey) ? metricKey as ProgramSectionMetric : 'common'
  const setSectionMetric = (metric: ProgramSectionMetric | null) => update({ view: metric ? 'totals' : null, metric, lineView: null, ...(!metric ? { totalsQ: null } : {}) })
  const [sectionReturn, setSectionReturn] = useState<{ lineId: number; state: ProgramSectionDialogState } | null>(null)
  const openSectionCalculation = (metric: ProgramSectionMetric) => { setSectionReturn(null); setSectionMetric(metric) }
  const reports = useRef<LineProgramReportsHandle>(null)
  const scopeMenu = useProgramScopeMenu(canExport ? request => reports.current?.open(request) : undefined)
  const client = useQueryClient()
  const needle = debouncedSearch.trim().slice(0, 200).toLocaleLowerCase('ru')
  const searchReady = search.trim().slice(0, 200).toLocaleLowerCase('ru') === needle
  const sectionKey = tab === 'lines' && !needle ? ['line-program', 'section'] : ['line-program', 'section', tab, needle]
  const pageKey = ['line-program', 'page', tab, needle, page]
  const cachedSection = client.getQueryState<Awaited<ReturnType<typeof getLineProgramSection>>>(sectionKey)
  const cachedPage = client.getQueryState<Awaited<ReturnType<typeof getLineProgramPage>>>(pageKey)
  const cachedPages = client.getQueriesData<Awaited<ReturnType<typeof getLineProgramPage>>>({ queryKey: ['line-program', 'page', tab, needle] })
  const latestPageRevision = Math.max(0, ...cachedPages.map(([, data]) => data?.revision ?? 0))
  const sectionBehindPage = !!cachedSection?.data && (cachedSection.data.revision ?? 0) < latestPageRevision
  const hasCachedSection = !!cachedSection?.data && !cachedSection.isInvalidated && !sectionBehindPage
  const pageQuery = useQuery({ queryKey: pageKey,
    queryFn: ({ signal }) => getLineProgramPage({ data: { tab, search: needle, page }, signal }),
    enabled: searchReady && !hasCachedSection && cachedPage?.status !== 'error', ...lineProgramQueryPolicy, retry: false, retryOnMount: false })
  const query = useQuery({ queryKey: sectionKey, queryFn: () => {
    // A freshly fetched first page can already contain the entire selection.
    // Previously visited or invalidated sections must still verify other users' edits.
    const first = pageQuery.data
    const section = client.getQueryState(sectionKey)
    const pageState = client.getQueryState(pageKey)
    if (!section?.data && !section?.isInvalidated && pageQuery.isFetchedAfterMount &&
      first && first.page === 0 && first.total === first.rows.length && first.revision >= latestPageRevision &&
      pageState?.data === first && !pageState.isInvalidated && pageState.fetchStatus === 'idle') {
      return { rows: first.rows, revision: first.revision }
    }
    return getLineProgramSection({ data: { tab, search: needle } })
  },
    enabled: searchReady && cachedSection?.status !== 'error' && (hasCachedSection || pageQuery.isSuccess && !pageQuery.isFetching), ...lineProgramQueryPolicy,
    // A new visit must see other users' saves even inside the 30-second cache
    // window. Keep cached rows while reading one fresh section; no extra page
    // request, polling or focus/reconnect refresh is needed for this return.
    refetchOnMount: 'always', retry: false, retryOnMount: false })
  // Never let a late response or debounce placeholder become a different search.
  // The full snapshot alone feeds derived filters, section totals and exports.
  const summaryReady = searchReady && hasCachedSection && !query.error
  useWorkspaceGridFilters(overviewApi, 'gridFilters', summaryReady)
  const pageBehind = !!pageQuery.data && (pageQuery.data.revision ?? 0) < latestPageRevision
  const pageReady = searchReady && !!pageQuery.data && !pageBehind && !pageQuery.error
  const lines = summaryReady ? query.data!.rows : EMPTY_PROGRAMS
  const filtered = useMemo(() => lines.filter(line => matches(line, filter)), [lines, filter])
  const actualPage = pageQuery.data?.page ?? 0
  // Native column filters/sorting must see every line before native pagination.
  const candidates = useMemo(() => summaryReady ? filtered : pageReady && filter === 'all' ? pageQuery.data!.rows : EMPTY_PROGRAMS, [summaryReady, filtered, pageReady, filter, pageQuery.data])
  useEffect(() => {
    // A newer page is evidence of a concurrent edit. Refresh only this active
    // summary; a failed refresh remains an explicit retry, never a polling loop.
    if (searchReady && sectionBehindPage && !query.isFetching && !query.error) void query.refetch()
  }, [searchReady, sectionBehindPage, query.isFetching, query.error, query.refetch])
  useEffect(() => {
    if (searchReady && !summaryReady && pageBehind && !pageQuery.isFetching && !pageQuery.error) void pageQuery.refetch()
  }, [searchReady, summaryReady, pageBehind, pageQuery.isFetching, pageQuery.error, pageQuery.refetch])
  const outside = useMemo(() => {
    if (!searchReady) return []
    const section = new Map(lines.map(line => [line.id, line]))
    const pageIds = new Set(candidates.map(line => line.id))
    // Keep expanded rows outside the current filter, but never keep a
    // former member after the complete, fresh section confirms its removal.
    return [...expanded.values()].filter(open => !pageIds.has(open.id) && (!summaryReady || section.has(open.id)))
      .map(open => section.get(open.id) ?? open)
  }, [searchReady, summaryReady, expanded, candidates, lines])
  useEffect(() => {
    if (!summaryReady) return
    const ids = new Set(lines.map(line => line.id))
    setExpanded(current => [...current.keys()].every(id => ids.has(id)) ? current : new Map([...current].filter(([id]) => ids.has(id))))
  }, [summaryReady, lines])
  const visible: Program[] = useMemo(() => outside.length ? [...outside, ...candidates] : candidates, [outside, candidates])
  useEffect(() => {
    if (!revealTarget || !overviewApi || overviewApi.isDestroyed()) return
    // SetFilter also emits filterChanged while validating refreshed values.
    // Only a UI edit should cancel the explicit navigation.
    const cancelForUserFilter = () => {
      cancelledReveal.current = revealTarget
      setRevealTarget(current => current === revealTarget ? null : current)
    }
    // AG 36's Apply/Reset buttons carry fromAction, but Reset does not emit
    // filterUiChanged. Handler validation carries neither UI event nor action.
    const cancelForFilterAction = (event: FilterChangedEvent & { fromAction?: string }) => {
      if (event.source === 'columnFilter' && (event.fromAction === 'reset' || event.fromAction === 'apply')) cancelForUserFilter()
    }
    overviewApi.addEventListener('filterChanged', cancelForFilterAction)
    overviewApi.addEventListener('filterUiChanged', cancelForUserFilter)
    overviewApi.addEventListener('filterModified', cancelForUserFilter)
    return () => {
      if (!overviewApi.isDestroyed()) {
        overviewApi.removeEventListener('filterChanged', cancelForFilterAction)
        overviewApi.removeEventListener('filterUiChanged', cancelForUserFilter)
        overviewApi.removeEventListener('filterModified', cancelForUserFilter)
      }
    }
  }, [revealTarget, overviewApi])
  useEffect(() => {
    if (!revealTarget || !overviewApi || overviewApi.isDestroyed() || !summaryReady) return
    let phase: 'ready' | 'restoring' | 'filtering' | 'done' = 'ready'
    let active = true
    const clearTarget = () => setRevealTarget(current => current === revealTarget ? null : current)
    const reveal = () => {
      if (!active || cancelledReveal.current === revealTarget || overviewApi.isDestroyed()) return
      if (phase === 'filtering') {
        // onFilterChanged applies the filter asynchronously. Inspect membership
        // only after its model update, before expanding any collapsed ancestors.
        phase = 'done'
        if (revealProgramLine(overviewApi, revealTarget.line)) clearTarget()
        else phase = 'ready'
        return
      }
      if (phase !== 'ready' || !currentProgramTarget(overviewApi, revealTarget.line)) return
      // Empty debounce/loading rows can make SetFilter forget selected values.
      // Restore the pre-navigation snapshot once against the ready rows.
      phase = 'restoring'
      const columns = new Set([...Object.keys(overviewApi.getFilterModel()), ...Object.keys(revealTarget.filters)])
      void Promise.all([...columns].map(column => overviewApi.setColumnFilterModel(column, revealTarget.filters[column] ?? null))).then(async () => {
        if (!active || cancelledReveal.current === revealTarget || overviewApi.isDestroyed()) return
        const cleared = await revealProgramComposition(overviewApi, [String(revealTarget.line.id)], () => active && cancelledReveal.current !== revealTarget)
        if (!active || cancelledReveal.current === revealTarget || overviewApi.isDestroyed()) return
        setRevealNotice(cleared.length ? `Для перехода к линии сняты мешающие фильтры: ${cleared.join(', ')}.` : '')
        phase = 'filtering'
        overviewApi.onFilterChanged()
      }).catch(error => {
        if (!active || cancelledReveal.current === revealTarget || overviewApi.isDestroyed()) return
        phase = 'done'
        clearTarget()
        console.error('Unable to restore line program filters', error)
      })
    }
    overviewApi.addEventListener('modelUpdated', reveal)
    reveal()
    return () => {
      active = false
      if (!overviewApi.isDestroyed()) {
        overviewApi.removeEventListener('modelUpdated', reveal)
      }
    }
  }, [revealTarget, overviewApi, searchReady, summaryReady, pageReady, pageQuery.isFetching, visible])
  const previousFocus = useRef<number | null>(null)
  const restoringFocus = useRef(false)
  const choose = (line: Program, selection?: ProgramSelection, reveal = false, filters?: ReturnType<GridApi['getFilterModel']>, patch?: Record<string, string | null>) => {
    if (!restoringFocus.current) {
      previousFocus.current = line.id
      update({ lineId: String(line.id), lineView: null, ...programLocationPatch(selection), ...patch })
    }
    setCommand(null)
    setRevealTarget(reveal ? { line, filters: structuredClone(filters ?? overviewApi?.getFilterModel() ?? {}) } : null)
    setExpanded(previous => new Map(previous).set(line.id, line)); setTarget(selection ? { id: line.id, selection } : null)
  }
  useEffect(() => {
    const previous = previousFocus.current
    if (previous === urlFocus) return
    if (urlFocus) {
      const row = (summaryReady ? lines : candidates).find(item => item.id === urlFocus)
      if (!row) return
      restoringFocus.current = true
      choose(row, undefined, true)
      restoringFocus.current = false
    } else if (previous !== null) {
      setExpanded(current => { const next = new Map(current); next.delete(previous); return next })
      setTarget(null); setRevealTarget(null)
    }
    previousFocus.current = urlFocus
  }, [urlFocus, lines, candidates, summaryReady, params])
  const collapseAll = () => { setExpanded(new Map()); setCommand(null); setRevealTarget(null) }
  const toggle = (line: Program) => {
    if (!expanded.has(line.id)) { choose(line); return }
    if (urlFocus === line.id) { previousFocus.current = null; update({ ...clearLineFocus }) }
    setExpanded(previous => { const next = new Map(previous); next.delete(line.id); return next })
    setRevealTarget(current => current?.line.id === line.id ? null : current)
    setCommand(current => current?.lineId === line.id ? null : current)
  }
  const requestCommand = (line: Program, action: ProgramScopeCommand['action'], selection: ProgramSelection = { slice: 'all' }, explain = false) => {
    choose(line, undefined, true, undefined, { lineView: action, view: null, metric: null, ...programLocationPatch(selection), explain: explain ? '1' : null })
    setCommand({ lineId: line.id, value: { action, selection, explain } })
  }
  useEffect(() => {
    if (!navigationRequest) return
    let active = true
    void findLineProgram({ data: navigationRequest }).then(storedLine => {
      const line = storedLine && navigationRequest.family === 'supports' ? asSupportLineProgram(storedLine) : storedLine
      if (!active) return
      if (line) {
        setCommand(null)
        setPage(0)
        // A joint target always opens the saved overview. Assignments are an
        // explicit action inside that overview, never a navigation side effect.
        choose(line, navigationRequest.jointId
          ? { slice: 'all', focusedJoint: navigationRequest.jointId, reveal: navigationRequest.id }
          : { stamp: navigationRequest.stamp || undefined, kind: navigationRequest.action === 'open-line' ? undefined : navigationRequest.demandKind ?? 'common', slice: 'all' }, true, undefined, { tab: programTab(line), q: line.line, filter: null, view: null, metric: null })
      }
      reportNavigationHandled(navigationRequest.id, line ? 'opened' : 'stale')
    }).catch(() => { if (active) reportNavigationHandled(navigationRequest.id, 'stale') })
    return () => { active = false }
  }, [navigationRequest, reportNavigationHandled])
  const totals = useMemo(() => summarizeProgramSection(lines), [lines])
  const missingFocusedLine = useMemo(() => !!urlFocus && summaryReady && !lines.some(line => line.id === urlFocus), [lines, urlFocus, summaryReady])
  const sectionContext = `${tab === 'lines' ? 'Все линии' : tab === 'full' ? '100%-ные линии' : tab === 'supports' ? 'Опоры' : 'Процентные линии'}${debouncedSearch.trim() ? ` · поиск: ${debouncedSearch.trim()}` : ''}`
  const filterName = tab === 'supports' && filter === 'common' ? SUPPORT_PROGRAM_DEMAND_LABELS.common : filterNames[filter]
  const reportContext = `${sectionContext} · ${filterName}`
  const reportRows = useMemo(() => {
    if (!gridView) return null
    // Immutable AG Grid rows emit no rowDataUpdated when only the containing
    // array changes. Its last filtered/sorted model still describes these rows.
    const source = gridView.source
    if (source !== visible && (source.length !== visible.length || source.some((row, i) => row !== visible[i]))) return null
    return gridView.rows
  }, [gridView, visible])
  const reportDisabled = !summaryReady || query.isFetching || reportRows === null
  const filteredCount = summaryReady ? filtered.length : '…'
  const filteredCountLabel = summaryReady ? `Линий: ${filtered.length}` : 'Идёт подсчёт линий'
  const filteredDescription = `${filterName} · ${summaryReady ? `линий: ${filtered.length}` : 'идёт подсчёт'}`
  const reportIds = useMemo(() => {
    if (!reportRows) return []
    const members = new Set(filtered.map(line => line.id))
    return reportRows.filter(line => members.has(line.id)).map(line => line.id)
  }, [reportRows, filtered])
  const selectFilter = (next: Filter) => { update({ ...clearLineFocus, filter: next === 'all' ? null : next }); setPage(0); collapseAll() }
  const openSectionMenu = (event: ProgramScopeMenuEvent) => scopeMenu.openSection(event, {
    description: sectionContext, onSelect: selectFilter, onCalculation: summaryReady ? openSectionCalculation : undefined,
    report: reportDisabled ? undefined : { ids: reportIds, context: reportContext },
  })
  return <div ref={rootRef} className="min-w-0 space-y-3 pb-4 lg:pb-6" data-testid="line-program" onContextMenu={openSectionMenu} onKeyDown={openSectionMenu}>
    <LineProgramReports canExport={canExport} family={tab === 'supports' ? 'supports' : undefined} ref={reports} ids={reportIds} context={reportContext} disabled={reportDisabled}>{summaryReady ? <Button variant="ghost" size="sm" className="h-10 gap-2" aria-label="Расчёт итогов раздела" aria-haspopup="dialog" disabled={query.isFetching} onClick={() => openSectionCalculation('common')}><Calculator className="h-4 w-4" />Расчёт итогов</Button> : null}</LineProgramReports>
    <div data-testid="line-program-toolbar" className="relative flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white py-1.5"><div className="flex max-w-full gap-1 overflow-x-auto rounded-md border border-slate-200 bg-white p-1">{([['lines', 'Все линии'], ['full', '100%-ные линии'], ['percentage', 'Процентные линии'], ['supports', 'Опоры']] as const).map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} className={`whitespace-nowrap rounded px-3 py-1.5 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500 ${tab === key ? 'bg-sky-50 text-sky-800' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'}`} onClick={tab === key ? undefined : () => { update({ ...clearLineFocus, tab: key, filter: null }); setPage(0); collapseAll() }}>{label}</button>)}</div>
      <div className={`flex min-w-0 flex-1 items-center justify-end gap-2 ${filter === 'all' ? 'basis-[28rem]' : 'basis-[44rem]'}`}>
        {tab === 'lines' && canEdit ? <Button className="shrink-0 gap-2" onClick={() => edit({ projectTitle: '', subtitleCode: '', line: '', category: null, groupName: null, weldControlPercent: null, pvkControlPercent: null })}><Plus className="h-4 w-4" />Новая линия</Button> : null}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {filter !== 'all' ? <div data-testid="line-program-filter" role="group" aria-label={filteredDescription} title={filteredDescription} className="flex h-10 min-w-0 max-w-[55%] items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 pl-2.5 pr-1 text-xs text-sky-800">
            <ListFilter aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /><span className="truncate font-medium">{filterName}</span><span className="shrink-0 rounded bg-white/80 px-1.5 py-0.5 font-semibold tabular-nums" aria-label={filteredCountLabel}>{filteredCount}</span>
            <button type="button" aria-label="Сбросить фильтр" title="Сбросить фильтр" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-sky-600 hover:bg-sky-100 hover:text-sky-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500" onClick={() => selectFilter('all')}><X aria-hidden="true" className="h-3.5 w-3.5" /></button>
          </div> : null}
          <div className="relative min-w-0 flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><Input className="h-10 bg-white pl-9 pr-9" aria-label="Поиск программы линий" placeholder="Линия, проект, шифр или клеймо" value={search} onBlur={searchHistory.finish} onChange={event => { setSearch(event.target.value); setPage(0); collapseAll() }} />{search ? <button type="button" aria-label="Очистить поиск линий" className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500" onClick={() => { setSearch(''); setPage(0); setRevealTarget(null) }}><X className="h-4 w-4" /></button> : null}</div><ProgramViewSettings api={overviewApi} />
        </div>
      </div>
    </div>
    {summaryReady ? <div className="grid grid-cols-1 gap-2 md:grid-cols-2 2xl:grid-cols-[minmax(15rem,1fr)_minmax(19rem,1.1fr)_minmax(24rem,1.1fr)]" aria-label="Итоги раздела" title={`Итоги всех линий раздела${debouncedSearch ? ' по поиску' : ''}, не только текущей страницы.`}>
      <div data-testid="program-count-metrics" className="grid min-w-0 grid-cols-2 min-[600px]:grid-cols-3 gap-2"><Metric metric="lines" label="Линий" value={lines.length} onClick={() => selectFilter('all')} /><Metric metric="joints" label="Учитываемых соединений" value={totals.joints} onClick={() => selectFilter('all')} /><Metric metric="stamps" label="Клейм в линиях" value={totals.stamps} onClick={() => selectFilter('all')} /></div>
      <ProgramQuotaSummary support={tab === 'supports'} fluid common={totals.common} pvk={totals.pvk} onCommon={() => selectFilter('common')} onPvk={() => selectFilter('pvk')} />
      <div data-testid="program-action-metrics" className={`grid min-w-0 grid-cols-2 gap-2 md:col-span-2 2xl:col-span-1 ${totals.issues ? 'sm:grid-cols-3' : ''}`}>
        <DeficitMetric support={tab === 'supports'} fluid common={totals.common} pvk={totals.pvk} onNeeded={() => selectFilter('missing')} /><ExcessMetric fluid reducible={totals.reducible} onReduction={() => selectFilter('reduction')} excess={totals.common.excess + totals.pvk.excess} additional={totals.additional} onExcess={() => selectFilter('excess')} onAdditional={() => selectFilter('additional')} onOpenMenu={openSectionMenu} />
        {totals.issues ? <button type="button" data-section-metric="configuration" className="flex min-h-20 min-w-0 flex-col justify-between rounded-lg border border-amber-200 bg-amber-50/40 px-3 py-2 text-left text-sm font-medium leading-[18px] text-amber-800 hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500" onClick={() => selectFilter('configuration')}>Нужна настройка: {totals.issues}<span className="text-sm font-normal leading-[18px] text-amber-700">СП-01</span></button> : null}
      </div>
    </div> : null}
    {missingFocusedLine ? <p role="status">Линия не найдена в выбранной вкладке и отборе.</p> : null}
    {revealNotice ? <p role="status" className="text-xs text-slate-600">{revealNotice}</p> : null}
    {missingFocusedLine ? <p role="status" className="px-3 py-2 text-sm text-slate-600">Выбранная линия недоступна в этом разделе или отборе.</p> : null}
    {sectionReturn && !sectionMetric ? <Button variant="outline" onClick={() => setSectionMetric(sectionReturn.state.metric)}>Вернуться к итогам раздела</Button> : null}
    {sectionMetric && summaryReady ? <LineProgramSectionCalculationDialog family={tab === 'supports' ? 'supports' : undefined} lines={lines} totals={totals} context={sectionContext} initialMetric={sectionMetric} initialState={sectionReturn?.state} onMetricChange={setSectionMetric} onClose={() => { setSectionMetric(null); setSectionReturn(null) }} onOpenLine={(line, metric, state) => { setSectionReturn({ lineId: line.id, state }); requestCommand(line, 'calculation', programSectionMetricSelection(metric), true) }} /> : null}
    {searchReady && !summaryReady && (query.error || pageQuery.error) ? <div className="flex items-center gap-3 rounded-lg border border-rose-100 bg-rose-50/40 px-3 py-2"><ProgramError error={(query.error || pageQuery.error)!} /><Button variant="ghost" size="sm" onClick={() => { if (pageQuery.error) void pageQuery.refetch(); else void query.refetch() }}>Повторить загрузку</Button></div> : null}
    {(!summaryReady || query.isFetching) && !query.error && !pageQuery.error ? <p role="status" className="rounded-lg border border-sky-100 bg-sky-50/40 px-3 py-2 text-sm text-slate-500">{pageReady && filter === 'all' ? 'Линии доступны. Рассчитываем итоги всего отбора…' : pageReady ? 'Рассчитываем все подходящие линии для выбранного фильтра…' : 'Загружаем найденные линии…'}</p> : null}
    {editing ? <LineProgramEditor key={editing.id ?? 'new'} value={editing} onClose={() => { setEditing(null); if (!editing.id) update({ panel: null }) }} onSaved={saved => { const line = tab === 'supports' ? asSupportLineProgram(saved) : saved; setEditing(null); setPage(0); choose(line, undefined, true, editingFilters.current, { tab: tab === 'lines' ? 'lines' : programTab(line), panel: null, q: line.line, filter: null }) }} /> : null}
    {outside.length > 0 ? <p className="text-xs text-sky-700">Открытые линии вне текущего отбора добавлены в список.</p> : null}
    <ProgramOverviewGrid complete={summaryReady} pagination={summaryReady ? { page, onChange: setPage, onNavigate: collapseAll } : undefined} onFilterRows={(rows, source) => setGridView({ source, rows })} family={tab === 'supports' ? 'supports' : undefined} onReady={setOverviewApi} rows={visible} expanded={expanded} onToggle={toggle} onAssignments={line => requestCommand(line, 'assignments')} onEdit={canEdit && (tab === 'lines' || tab === 'supports') ? line => edit(line) : undefined} onSelect={choose}
      onMenu={(event, line) => scopeMenu.open(event, {
      line, scope: { slice: 'all' }, expanded: expanded.has(line.id), onToggle: () => toggle(line),
      onAssignments: () => requestCommand(line, 'assignments'), onCalculation: (selection, explain) => requestCommand(line, 'calculation', selection, explain),
      onDelete: can('lines.delete') ? () => setDeleting(line) : undefined,
      onSelect: selection => choose(line, selection), onEdit: canEdit && (tab === 'lines' || tab === 'supports') ? () => edit(line) : undefined,
    })}
      renderDetail={line => <LineCalculation key={`${line.family ?? 'welds'}:${line.id}`} onOpenReportRows={onOpenReportRows} line={line} overview={line.overview} onEdit={canEdit && (tab === 'lines' || tab === 'supports') ? () => edit(line) : undefined} enabled={expanded.has(line.id)} targetSelection={target?.id === line.id ? target.selection : undefined}
        onCalculationClose={sectionReturn?.lineId === line.id ? () => setSectionMetric(sectionReturn.state.metric) : undefined}
        command={command?.lineId === line.id ? command.value : undefined} onCommandHandled={handled => setCommand(current => current?.value === handled ? null : current)} onOpenScopeMenu={scopeMenu.open} />} />
    {deleting ? <LineProgramDeleteDialog line={deleting} onClose={() => setDeleting(null)} onDeleted={id => { setDeleting(null); setExpanded(previous => { const next = new Map(previous); next.delete(id); return next }); setTarget(current => current?.id === id ? null : current); setCommand(current => current?.lineId === id ? null : current); setPage(0) }} /> : null}
    {scopeMenu.menu}
    {(summaryReady || pageReady && filter === 'all') && !visible.length ? <p className="rounded-xl border border-dashed p-10 text-center text-sm text-slate-500">Линии не найдены. Попробуйте изменить поиск или фильтр.</p> : null}
    {!summaryReady && pageReady && filter === 'all' ? <ProgramPagination page={actualPage} pageSize={30} total={pageQuery.data!.total} noun="линий" onChange={next => { setPage(next); collapseAll() }} /> : null}
  </div>
}

function Metric({ metric, label, value, onClick }: { metric: ProgramSectionMetric; label: string; value: number | string; onClick: () => void }) {
  return <button type="button" data-section-metric={metric} onClick={onClick} aria-label={`${label} ${value}`} className="flex min-h-20 min-w-0 w-full flex-col justify-between rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:border-sky-200 hover:bg-sky-50/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500"><span data-metric-label className={`${programMetricLabelClass} text-slate-500`}>{label}</span><strong data-metric-value className={`whitespace-nowrap ${programMetricValueClass} text-slate-700`}>{value}</strong></button>
}

function DeficitMetric({ common, pvk, onNeeded, fluid = false, support = false }: {
  common: { missing: number }; pvk: { missing: number }
  onNeeded: () => void; fluid?: boolean; support?: boolean
}) {
  const needed = common.missing + pvk.missing
  return <button type="button" data-testid="deficit-metric" data-section-metric="missing" aria-label={`К назначению ${needed}`} onClick={onNeeded} className={`flex min-h-20 ${fluid ? 'min-w-0 w-full' : 'w-64 shrink-0'} flex-col rounded-lg border px-3 py-2 text-left text-xs hover:border-amber-300 hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-500 ${needed ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200 bg-white'}`}>
    <span className="flex min-h-6 w-full shrink-0 items-baseline justify-between gap-2 font-medium text-slate-500"><span data-metric-label className={programMetricLabelClass}>К назначению</span><strong data-metric-value className={`${programMetricValueClass} text-slate-700`}>{needed}</strong></span>
    <span data-metric-detail className={`mt-0.5 shrink-0 ${programMetricDetailClass} text-slate-500`}><span className="whitespace-nowrap">{(support ? SUPPORT_PROGRAM_DEMAND_LABELS : PROGRAM_DEMAND_LABELS).common}: {common.missing}</span>{' · '}<span className="whitespace-nowrap">ПВК: {pvk.missing}</span></span>
  </button>
}

function ExcessMetric({ excess, reducible, additional, onExcess, onReduction, onAdditional, onOpenMenu, fluid = false }: {
  excess: number; reducible: number; additional: number
  onExcess: () => void; onReduction: () => void; onAdditional: () => void; onOpenMenu: (event: ProgramScopeMenuEvent) => void; fluid?: boolean
}) {
  return <div data-testid="excess-metric" role="group" aria-label="Лишний и дополнительный контроль" className={`flex min-h-20 ${fluid ? 'min-w-0 w-full' : 'w-64 shrink-0'} flex-col rounded-lg border p-1 ${excess ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200 bg-white'}`}>
    <div className="flex items-center gap-1">
      <button type="button" data-section-metric="excess" aria-label={`Лишнее ${excess}`} className={`flex min-h-7 min-w-0 flex-1 items-baseline justify-between gap-2 rounded-md px-2 text-left hover:bg-rose-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400 ${excess ? 'text-rose-700' : 'text-slate-600'}`} onClick={onExcess}><span data-metric-label className={programMetricLabelClass}>Лишнее</span><strong data-metric-value className={programMetricValueClass}>{excess}</strong></button>
      <ProgramControlDetails additional={additional} onAdditional={onAdditional} onOpenMenu={onOpenMenu} />
    </div>
    {reducible > 0 ? <button type="button" data-section-metric="reduction" aria-label={`Возможное сокращение ${reducible}`} title="Число жёлтых рамок: назначения «да», которые можно снять вместе без нарушения норм. Выполненных результатов и зависимой работы по этим методам нет; позиции имеющихся заявок удалятся при сохранении." onClick={onReduction} className={`mt-0.5 flex min-h-7 items-center justify-between gap-2 rounded px-2 text-left text-xs text-amber-800 hover:bg-amber-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 ${additional ? 'pr-10' : ''}`}><span>Возможное сокращение</span><span className="shrink-0 tabular-nums">{reducible}</span></button> : null}
  </div>
}
