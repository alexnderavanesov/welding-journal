import { type Dispatch, type SetStateAction, useCallback, useRef, useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { getAppReportPath } from './app-report-routes'
import { ROW_ID_LIST_FILTER_KEY } from './report-hidden-filters'
import { REPORT_QUICK_SEARCH_DELAY_MS } from './report-quick-search'
import { useWorkspaceQueryValue, useWorkspaceUpdate } from './workspace-navigation'
import type { ActiveReport } from './home-state'

type Filters = Record<string, string>
export type ChangeReport = (report: ActiveReport, targetFilters?: () => string | null, screen?: Record<string, string>) => void

export function encodeReportFilters(filters: Filters) {
  const entries = Object.entries(filters).filter(([key, value]) => key !== ROW_ID_LIST_FILTER_KEY && value !== '')
  return entries.length ? JSON.stringify(Object.fromEntries(entries)) : null
}

export function decodeReportFilters(raw: string | null): Filters {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([k, v]) =>
      k !== ROW_ID_LIST_FILTER_KEY && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k) && !Object.hasOwn(Object.prototype, k) && typeof v === 'string'))
  } catch { return {} }
}

function useTableFilters(report: ActiveReport, active: ActiveReport) {
  const router = useRouter({ warn: false })
  const update = useWorkspaceUpdate()
  const address = useWorkspaceQueryValue('filters', getAppReportPath(report))
  const raw = router && active === report ? address : undefined
  const [state, setState] = useState(() => ({ observed: raw, filters: decodeReportFilters(raw ?? null) }))
  // Inactive reports retain their most recent filters for direct transitions
  // from other reports. A shared URL takes effect before the first grid query.
  let visible = state.filters
  if (state.observed !== raw) {
    if (raw !== undefined) {
      visible = decodeReportFilters(raw)
      if (state.filters[ROW_ID_LIST_FILTER_KEY]) visible[ROW_ID_LIST_FILTER_KEY] = state.filters[ROW_ID_LIST_FILTER_KEY]
    }
    setState({ observed: raw, filters: visible })
  }
  const latest = useRef(visible)
  latest.current = visible
  const lastSearch = useRef<{ value?: string; at: number } | null>(null)
  const setFilters = useCallback<Dispatch<SetStateAction<Filters>>>(action => {
    const previous = latest.current
    const next = typeof action === 'function' ? action(previous) : action
    if (next === previous || (Object.keys(previous).length === Object.keys(next).length &&
        Object.keys(next).every(key => next[key] === previous[key]))) return
    latest.current = next
    setState(current => ({ ...current, filters: next }))
    if (router?.history.location.pathname !== getAppReportPath(report)) return
    const encoded = encodeReportFilters(next)
    const changingSearch = next.search !== previous.search
    // Coalesce consecutive keystrokes into one Back step. The input itself
    // and the existing server-side filtering debounce retain their timing.
    const now = Date.now()
    const burst = lastSearch.current
    const replace = Boolean(changingSearch && next.search && burst && burst.value === previous.search &&
      now - burst.at < REPORT_QUICK_SEARCH_DELAY_MS)
    lastSearch.current = changingSearch && next.search ? { value: next.search, at: now } : null
    update({ filters: encoded }, { replace })
  }, [report, router, update])
  return { filters: visible, setFilters, latest }
}

export function useReportFilterState(options: { activeReport?: ActiveReport; onActiveReportChange?: ChangeReport } = {}) {
  const router = useRouter({ warn: false })
  const [internalActiveReport, setInternalActiveReport] = useState<ActiveReport>('weldingJournal')
  const activeReport = options.activeReport ?? internalActiveReport
  const journal = useTableFilters('weldingJournal', activeReport)
  const psto = useTableFilters('heatTreatment', activeReport)
  const lnk = useTableFilters('lnk', activeReport)
  const { latest: journalFilters } = journal, { latest: pstoFilters } = psto, { latest: lnkFilters } = lnk
  const setActiveReport = useCallback((value: SetStateAction<ActiveReport>, screen?: Record<string, string>) => {
    const nextReport = typeof value === 'function' ? value(activeReport) : value
    if (options.activeReport === undefined) setInternalActiveReport(nextReport)
    if (nextReport === activeReport) return
    const target = nextReport === 'weldingJournal' ? journalFilters : nextReport === 'heatTreatment' ? pstoFilters : nextReport === 'lnk' ? lnkFilters : null
    if (target && router) options.onActiveReportChange?.(nextReport, () => encodeReportFilters(target.current), screen)
    else if (screen) options.onActiveReportChange?.(nextReport, undefined, screen)
    else options.onActiveReportChange?.(nextReport)
  }, [activeReport, options.activeReport, options.onActiveReportChange, journalFilters, pstoFilters, lnkFilters, router])
  const [navCollapsed, setNavCollapsed] = useState(false)
  return {
    activeReport, navCollapsed, setNavCollapsed, setActiveReport,
    columnFilters: journal.filters, setColumnFilters: journal.setFilters,
    heatTreatmentFilters: psto.filters, setHeatTreatmentFilters: psto.setFilters,
    lnkFilters: lnk.filters, setLnkFilters: lnk.setFilters,
  }
}
