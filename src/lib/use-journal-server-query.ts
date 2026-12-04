import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { readJournalGrid, readJournalGridBlocks, getJournalReportSummary } from '@/server/journal-grid-api'
import { type WeldReportSummaryResult, type WeldSort } from '@/server/weld-read-api'
import { REPORT_QUICK_SEARCH_DELAY_MS, splitReportQuickSearch } from './report-quick-search'
import { subscribeWeldPageRefresh } from './weld-page-refresh'
import type { JournalSelectionSnapshot } from './journal-selection-summary'
import type { WeldRow } from './dispatcher-types'
import { journalReport, type JournalGridRequest, type JournalGridResult, type JournalRevision } from './journal-server-grid'
import { isJournalRevisionError, journalReadErrorMessage, JOURNAL_CHANGED_MESSAGE } from './journal-read-error'
import { journalBlockKey } from './journal-refresh-blocks'
import { createJournalLeafCache } from './journal-leaf-cache'

export type JournalServerSource = {
  report?: JournalGridRequest['report']
  identity: string
  viewIdentity?: string
  updatesAvailable?: boolean
  revisionExpired?: boolean
  getSnapshot?: () => JournalSelectionSnapshot | undefined
  columnFilters: Record<string, string>
  sort: WeldSort | null
  load: (request: Pick<JournalGridRequest, 'groupBy' | 'route' | 'start' | 'end'>, signal?: AbortSignal) => Promise<JournalGridResult>
  loadBlocks?: (groupBy: JournalGridRequest['groupBy'], blocks: import('./journal-server-grid').JournalGridBlock[], signal?: AbortSignal) => Promise<JournalGridResult[]>
  rowsChanged: (rows: WeldRow[]) => void
  error?: Error | null
  retry?: () => void
  recoverRevision?: (error: unknown) => boolean
}

// Keep this callback outside the hook's shared closure context. Otherwise its
// filter lifetime and refetch's report lifetime can retain one another across
// renders, along with old row arrays. Each source still owns its original filters.
function createSnapshotReader(revision: { current: { value?: JournalRevision } | null }, columnFilters: Record<string, string>) {
  return (): JournalSelectionSnapshot | undefined => revision.current?.value === undefined
    ? undefined : { revision: revision.current.value, columnFilters }
}

export function useJournalServerQuery(options: { report?: JournalGridRequest['report']; enabled: boolean; columnFilters: Record<string, string>; sort: WeldSort | null }) {
  const report = journalReport(options.report)
  const client = useQueryClient()
  const [generation, setGeneration] = useState(0)
  const [visit, setVisit] = useState({ report, enabled: options.enabled, id: 0 })
  // A remounted grid is a new view, even if its filters match the last visit.
  // Adjust before children commit so neither cached rows nor late replies from
  // the previous visit can mark this grid ready or pin it to an expired revision.
  if (visit.report !== report || visit.enabled !== options.enabled) {
    setVisit({ report, enabled: options.enabled, id: visit.id + 1 })
  }
  const [state, setState] = useState<{ identity: string; rows: WeldRow[]; ready: boolean; modelPending?: boolean; error: Error | null; summary?: WeldReportSummaryResult; summaryError?: Error }>({ identity: '', rows: [], ready: false, error: null })
  const filters = useMemo(() => JSON.stringify(Object.fromEntries(Object.entries(options.columnFilters).filter(([, value]) => value.trim()).sort(([a], [b]) => a.localeCompare(b)))), [options.columnFilters])
  // User selection changes invalidate output; background row refreshes do not
  // invalidate an independently prepared, coherent report snapshot.
  const selectionIdentity = useMemo(() => JSON.stringify([report, options.enabled, filters, options.sort]), [report, options.enabled, filters, options.sort])
  const requestedIdentity = useMemo(() => JSON.stringify([report, options.enabled, filters, options.sort, visit.id, generation]), [report, options.enabled, filters, options.sort, visit.id, generation])
  // Only typing waits. Checkbox filters, sort and explicit refresh apply now,
  // also committing any search draft already typed by the user.
  const immediate = useMemo(() => JSON.stringify([report, options.enabled, Object.entries(options.columnFilters).filter(([key, value]) => key !== 'search' && value.trim()).sort(([a], [b]) => a.localeCompare(b)), options.sort, visit.id, generation]), [report, options.enabled, options.columnFilters, options.sort, visit.id, generation])
  const [applied, setApplied] = useState({ immediate, identity: requestedIdentity })
  useEffect(() => {
    const timer = setTimeout(() => setApplied({ immediate, identity: requestedIdentity }), applied.immediate === immediate ? REPORT_QUICK_SEARCH_DELAY_MS : 0)
    return () => clearTimeout(timer)
  }, [requestedIdentity, immediate, applied.immediate])
  const identity = applied.immediate === immediate ? applied.identity : requestedIdentity
  const current = useRef(requestedIdentity); current.current = requestedIdentity
  const installed = useRef('')
  const [notice, setNotice] = useState({ identity: '', expired: false })
  const expired = useRef('')
  const revision = useRef<{ identity: string; value?: JournalRevision; total?: number } | null>(null)
  const leafCache = useRef(createJournalLeafCache())
  const summaryRequest = useRef<{ key: string; promise: Promise<WeldReportSummaryResult> } | null>(null)
  const columnFilters = useMemo<Record<string, string>>(() => JSON.parse(filters), [filters])
  const automaticRetry = useRef('')
  const recovering = useRef<string | null>(null)
  // Installing the replacement root may precede the failed viewport block.
  // Keep the retry spent until that particular read succeeds, even if a writer
  // changes the database again between the root and the next scroll request.
  const pendingBlockRetry = useRef<{ view: string; blocks: Set<string> } | null>(null)
  const markExpired = useCallback((scope: string) => {
    expired.current = scope
    setNotice(previous => previous.identity === scope && previous.expired ? previous : { identity: scope, expired: true })
  }, [])
  const recoverRevision = useCallback((error: unknown, demand?: { view: string; blocks: string[] }) => {
    if (!isJournalRevisionError(error)) return false
    leafCache.current.clear()
    // Several blocks/counters can reject the same expired view together.
    if (identity !== current.current || recovering.current === identity) return true
    if (installed.current === identity && !demand) {
      // Even a footer counter can discover a newer database revision. Keep the
      // installed rows and editable cards; refuse only reads pinned to this
      // expired positional snapshot until the user chooses to refresh it.
      markExpired(identity)
      return true
    }
    const retryKey = JSON.stringify([report, filters, options.sort, visit.id])
    const pending = pendingBlockRetry.current
    if (automaticRetry.current === retryKey || demand && pending?.view === demand.view && demand.blocks.some(key => pending.blocks.has(key))) {
      setState(previous => ({ ...previous, identity, ready: false, modelPending: false, error: new Error(JOURNAL_CHANGED_MESSAGE) }))
      return true
    }
    if (demand) pendingBlockRetry.current = { view: demand.view, blocks: new Set(demand.blocks) }
    automaticRetry.current = retryKey
    recovering.current = identity
    setState(previous => ({ ...previous, ready: false, modelPending: false }))
    setGeneration(value => value + 1)
    return true
  }, [identity, report, filters, options.sort, visit.id, markExpired])
  const refetch = useCallback(async (refreshDispatcher = true) => {
    leafCache.current.clear()
    automaticRetry.current = ''
    pendingBlockRetry.current = null
    expired.current = ''
    setNotice({ identity: '', expired: false })
    summaryRequest.current = null
    // A saved joint can change facet values/counts immediately. Only refresh
    // open roots; closed popups stay lazy and revision-pinned match pages are
    // replaced by their new key when the first page receives a new revision.
    const facets = { queryKey: ['weld-column-filter-options', report],
      predicate: (query: { queryKey: readonly unknown[] }) => query.queryKey[5] !== 'matches' }
    void client.cancelQueries(facets)
    void client.invalidateQueries(facets)
    if (refreshDispatcher) void client.invalidateQueries({ queryKey: ['dispatcher-task-snapshot'] }, { cancelRefetch: false })
    setGeneration(value => value + 1)
    return true
  }, [client, report])
  useEffect(() => {
    if (!options.enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const unsubscribe = subscribeWeldPageRefresh(client, event => {
      if (event?.reason === 'background') {
        leafCache.current.clear()
        if (installed.current !== current.current) return
        // Dispatcher and journal use independent revision counters. A changed
        // dispatcher publication is a notification, never a comparable row version.
        setNotice(previous => previous.identity === current.current ? previous : { identity: current.current, expired: false })
        return
      }
      // Coalesce the reads, but disable actions on the saved row version now.
      // Otherwise a fast second command can open a menu during the debounce
      // and lose it when the replacement block arrives.
      leafCache.current.clear()
      setState(previous => previous.ready || previous.modelPending ? { ...previous, ready: false, modelPending: false } : previous)
      clearTimeout(timer); timer = setTimeout(() => { void refetch(false) }, 80)
    })
    return () => { unsubscribe(); clearTimeout(timer) }
  }, [client, options.enabled, refetch])
  const loadSummary = useCallback(async (scope: string, version?: JournalRevision) => {
    const key = JSON.stringify([report, filters, version])
    if (summaryRequest.current?.key !== key) summaryRequest.current = {
      key, promise: getJournalReportSummary({ data: { report, ...splitReportQuickSearch(columnFilters), revision: version } }),
    }
    const pending = summaryRequest.current
    try {
      const summary = await pending.promise
      if (current.current === scope && summaryRequest.current === pending) setState(previous => previous.summary === summary && !previous.summaryError ? previous : ({ ...previous, summary, summaryError: undefined }))
    } catch (error) {
      if (current.current === scope && summaryRequest.current === pending && isJournalRevisionError(error)) {
        // The row response is coherent even if the counter expires before AG
        // paints it. Never spend the viewport retry or reject those rows here.
        leafCache.current.clear()
        markExpired(scope)
      }
      if (current.current === scope && summaryRequest.current === pending) setState(previous => ({ ...previous, summaryError: new Error(journalReadErrorMessage(error)) }))
    }
  }, [report, columnFilters, filters, markExpired])
  const loadRequests = useCallback(async (requests: Pick<JournalGridRequest, 'groupBy' | 'route' | 'start' | 'end'>[], batch: boolean, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const request = requests[0]
    const scope = identity
    const revisionScope = JSON.stringify([scope, request.groupBy])
    if (!options.enabled || scope !== current.current || recovering.current === scope) throw new DOMException('Выборка журнала обновляется.', 'AbortError')
    // Claim the grouping when the request starts, not when its reply arrives.
    // A late reply from the replaced grouping must not repin the current view.
    if (revision.current?.identity !== revisionScope) {
      leafCache.current.clear()
      revision.current = { identity: revisionScope }
      expired.current = ''
      setNotice(previous => previous.identity ? { identity: '', expired: false } : previous)
    }
    // A cached grid block may also carry AG row nodes with circular parents.
    // Only its server coordinates identify a read or belong in the transport.
    const blocks = requests.map(({ route, start, end }) => ({ route, start, end }))
    const demandView = JSON.stringify([selectionIdentity, visit.id, request.groupBy])
    const activeRevision = revision.current
    const cacheGeneration = leafCache.current.generation
    try {
      if (expired.current === scope) throw new Error(JOURNAL_CHANGED_MESSAGE)
      const key = JSON.stringify([request.route, request.start, request.end])
      const cached = !batch && request.groupBy.length && request.route.length === request.groupBy.length
        ? leafCache.current.get(key) : undefined
      const results = cached && cached.revision === activeRevision.value ? [cached] : batch
        ? await readJournalGridBlocks({ data: { report, columnFilters, sort: options.sort, groupBy: request.groupBy,
          blocks, revision: activeRevision.value }, signal })
        : [await readJournalGrid({ data: { ...request, report, columnFilters, sort: options.sort,
          revision: activeRevision.value }, signal })]
      const result = results[0]
      if (!result || results.length !== requests.length || results.some(value => value.revision !== result.revision)) {
        throw new Error('Не удалось получить согласованные блоки таблицы. Повторите загрузку.')
      }
      if (scope !== current.current || signal?.aborted || revision.current !== activeRevision || recovering.current === scope) throw new DOMException('Загрузка отменена: выборка изменилась.', 'AbortError')
      if (activeRevision.value !== undefined && activeRevision.value !== result.revision) throw new Error(JOURNAL_CHANGED_MESSAGE)
      // AG retries any unfilled positions after a successful block. Reject an
      // inconsistent page before handing it to the grid or caching it.
      if (results.some((page, index) => {
        const { start, end } = requests[index]
        return page.rows.length !== Math.max(0, Math.min(end, page.rowCount) - start)
      })) throw new Error('Количество строк не совпадает с размером выборки. Повторите загрузку таблицы.')
      const pending = pendingBlockRetry.current
      if (pending?.view === demandView) {
        for (const block of blocks) pending.blocks.delete(journalBlockKey(block))
        if (!pending.blocks.size) pendingBlockRetry.current = null
      }
      activeRevision.value = result.revision
      if (!request.groupBy.length) activeRevision.total = result.rowCount
      requests.forEach((part, index) => {
        if (leafCache.current.generation === cacheGeneration && part.groupBy.length && part.route.length === part.groupBy.length) {
          leafCache.current.set(JSON.stringify([part.route, part.start, part.end]), results[index])
        }
      })
      // A successful neighbouring block must not hide an unresolved failure.
      // The response is not yet installed in AG Grid. Keep actions disabled
      // until rowsChanged publishes the committed model, including empty groups.
      setState(previous => previous.identity === scope ? previous : { rows: [], identity: scope, ready: false, modelPending: true, error: null })
      void loadSummary(scope, result.revision)
      return results
    } catch (error) {
      if (revision.current !== activeRevision || scope !== current.current || signal?.aborted || recovering.current === scope) throw new DOMException('Загрузка отменена: выборка изменилась.', 'AbortError')
      if (scope === current.current && !signal?.aborted) {
        if (recoverRevision(error, { view: demandView, blocks: blocks.map(journalBlockKey) })) {
          if (recovering.current === scope) throw new DOMException('Обновление версии журнала', 'AbortError')
          throw error
        }
        setState(previous => ({ ...previous, identity: scope, ready: false, error: new Error(journalReadErrorMessage(error)) }))
      }
      throw error
    }
  }, [report, identity, selectionIdentity, visit.id, options.enabled, options.sort, columnFilters, loadSummary, recoverRevision])
  const load = useCallback<JournalServerSource['load']>(async (request, signal) => (await loadRequests([request], false, signal))[0], [loadRequests])
  const loadBlocks = useCallback<NonNullable<JournalServerSource['loadBlocks']>>((groupBy, blocks, signal) =>
    loadRequests(blocks.map(block => ({ ...block, groupBy })), true, signal), [loadRequests])
  const rowsChanged = useCallback((rows: WeldRow[]) => {
    if (current.current !== identity || recovering.current === identity) return
    setState(previous => {
      if (previous.identity === identity && !previous.error && (previous.ready || previous.modelPending)) installed.current = identity
      return previous.identity !== identity || previous.error || !previous.ready && !previous.modelPending
      || previous.ready && previous.rows.length === rows.length && previous.rows.every((row, index) => row === rows[index])
      ? previous : { ...previous, rows, ready: true, modelPending: false }
    })
  }, [identity])
  const error = state.identity === requestedIdentity ? state.error : null
  const summaryError = state.identity === requestedIdentity ? state.summaryError : undefined
  // Only an installed, healthy replacement completes a recovery episode.
  useEffect(() => {
    if (state.identity === identity && state.ready && !state.error && recovering.current !== identity) {
      automaticRetry.current = ''; recovering.current = null
    }
  }, [identity, state.identity, state.ready, state.error])
  const updatesAvailable = notice.identity === requestedIdentity
  const revisionExpired = updatesAvailable && notice.expired
  const getSnapshot = useMemo(() => createSnapshotReader(revision, columnFilters), [revision, columnFilters])
  const source = useMemo<JournalServerSource>(() => ({ report, identity, getSnapshot, viewIdentity: selectionIdentity, updatesAvailable, revisionExpired, columnFilters, sort: options.sort, load, loadBlocks, rowsChanged, error, retry: () => { void refetch() }, recoverRevision }), [report, identity, getSnapshot, selectionIdentity, updatesAvailable, revisionExpired, columnFilters, options.sort, load, loadBlocks, rowsChanged, error, refetch, recoverRevision])
  const ready = options.enabled && identity === requestedIdentity && state.identity === identity && state.ready
  return {
    source, rows: ready ? state.rows : [], rowsReady: ready, requestedIdentity, selectionIdentity,
    // Ungrouped pages already include the exact full filtered count at their revision.
    totalCount: ready ? state.summary?.total ?? revision.current?.total : undefined,
    acceptedWdiTotal: ready ? state.summary?.acceptedWdiTotal : undefined,
    availableRequestCount: ready ? state.summary?.availableRequestCount : undefined,
    summaryStatus: (error || summaryError ? 'error' : ready && state.summary ? 'ready' : 'pending') as 'error' | 'ready' | 'pending',
    summaryError,
    retrySummary: () => {
      if (expired.current === identity) { void refetch(false); return }
      summaryRequest.current = null
      void loadSummary(identity, revision.current?.value)
    },
    isFetching: !ready, isLoading: options.enabled && !ready, error, refetch,
  }
}
