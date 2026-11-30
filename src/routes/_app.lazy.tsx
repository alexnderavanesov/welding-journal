import { workspaceHref } from '@/lib/workspace-address'
import { createLazyFileRoute, useNavigate, useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect } from 'react'
import { HomePage } from '@/components/home-page'
import { getActiveReportFromPath, getAppReportPath } from '@/lib/app-report-routes'
import { getJournalSelectionTokenFromUrl } from '@/lib/journal-selection-handoff'
import { clearChunkReloadAttempt } from '@/lib/chunk-load-recovery'

// The router loads this screen once. A second React.lazy/Suspense around
// HomePage would add another fallback/retry before its data effects can start.
export const Route = createLazyFileRoute('/_app')({ component: AppRoute })

function AppRoute() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const journalSelectionToken = useRouterState({ select: (state) => getJournalSelectionTokenFromUrl(state.location.href) })
  const navigate = useNavigate()
  const activeReport = getActiveReportFromPath(pathname)
  const changeActiveReport = useCallback((report: Parameters<typeof getAppReportPath>[0], targetFilters?: () => string | null, screen?: Record<string, string>) => {
    // Some existing commands select the target rows after choosing the report.
    const to = getAppReportPath(report)
    if (!targetFilters && !screen) { void navigate({ to }); return }
    queueMicrotask(() => {
      const params = new URLSearchParams(screen)
      const filters = targetFilters?.()
      if (filters) params.set('filters', filters)
      void navigate({ href: workspaceHref(to, params) })
    })
  }, [navigate])

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      clearChunkReloadAttempt(pathname)
    }, 30_000)
    return () => window.clearTimeout(timeoutId)
  }, [pathname])

  return (
    <HomePage
      activeReport={activeReport}
      journalSelectionToken={activeReport === 'weldingJournal' ? journalSelectionToken : undefined}
      onActiveReportChange={changeActiveReport}
    />
  )
}
