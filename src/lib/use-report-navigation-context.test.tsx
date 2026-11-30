import { act, cleanup, renderHook } from '@testing-library/react'
import { createBrowserHistory } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ActiveReport } from '@/lib/home-state'
import { useReportNavigationContext } from '@/lib/use-report-navigation-context'
import { readHistoryIds, storeHistorySelection } from '@/lib/report-history-ids'
import { buildRowIdListFilters } from '@/lib/report-hidden-filters'
import { buildWeldColumnValueFilter } from '@/lib/weld-column-choice-filter'
import type { WeldFilters } from '@/server/weld-contracts'

type HookProps = {
  activeReport: ActiveReport
  columnFilters: WeldFilters
  heatTreatmentFilters: WeldFilters
  lnkFilters: WeldFilters
  selectedWeldingJournalIds: Set<number>
  selectedHeatTreatmentIds: Set<number>
  selectedLnkIds: Set<number>
}

function createHookProps(activeReport: ActiveReport, overrides: Partial<HookProps> = {}): HookProps {
  return {
    activeReport,
    columnFilters: {},
    heatTreatmentFilters: {},
    lnkFilters: {},
    selectedWeldingJournalIds: new Set(),
    selectedHeatTreatmentIds: new Set(),
    selectedLnkIds: new Set(),
    ...overrides,
  }
}

describe('useReportNavigationContext', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    window.sessionStorage.clear()
    window.history.replaceState({ __TSR_key: 'journal' }, '', '/journal')
    Object.defineProperties(window, {
      scrollX: { configurable: true, value: 0 },
      scrollY: { configurable: true, value: 0 },
    })
    document.documentElement.scrollLeft = 0
    document.documentElement.scrollTop = 0
    document.body.scrollLeft = 0
    document.body.scrollTop = 0
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 1
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it.each([
    ['weldingJournal', '/journal', 'setColumnFilters'],
    ['lnk', '/lnk', 'setLnkFilters'],
    ['heatTreatment', '/psto', 'setHeatTreatmentFilters'],
  ] as const)('restores the renamed history rule in saved %s filters without losing other context', (report, path, setter) => {
    const setters = {
      setColumnFilters: vi.fn(), setHeatTreatmentFilters: vi.fn(), setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(), setSelectedHeatTreatmentIds: vi.fn(), setSelectedLnkIds: vi.fn(),
    }
    window.history.replaceState({ __TSR_key: 'saved-rule' }, '', path)
    window.sessionStorage.setItem('welding-report-navigation:v1:saved-rule', JSON.stringify({
      version: 1, report,
      filters: { dispatcherTasks: buildWeldColumnValueFilter(['СП-12', 'СП-04']), line: 'СП-12' },
      selectedRowIds: [12, 14], scrollPosition: { left: 84, top: 420 },
    }))
    renderHook(() => useReportNavigationContext({ ...createHookProps(report), ...setters }))
    act(() => vi.runAllTimers())
    expect(setters[setter]).toHaveBeenCalledWith({
      dispatcherTasks: buildWeldColumnValueFilter(['СП-11', 'СП-04']), line: 'СП-12',
    })
    expect(setters[report === 'weldingJournal' ? 'setSelectedWeldingJournalIds' :
      report === 'lnk' ? 'setSelectedLnkIds' : 'setSelectedHeatTreatmentIds']).toHaveBeenCalledWith(new Set([12, 14]))
    expect(window.scrollTo).toHaveBeenCalledWith({ left: 84, top: 420, behavior: 'auto' })
  })

  it.each(['#system-rule-control-history', '#save-check-setting-controlHistoryProtection', '#unknown', ''])('honors a recognized settings rule link before a saved scroll offset: %s', hash => {
    const setters = {
      setColumnFilters: vi.fn(), setHeatTreatmentFilters: vi.fn(), setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(), setSelectedHeatTreatmentIds: vi.fn(), setSelectedLnkIds: vi.fn(),
    }
    window.history.replaceState({ __TSR_key: 'settings-rule' }, '', `/settings${hash}`)
    window.sessionStorage.setItem('welding-report-navigation:v1:settings-rule', JSON.stringify({
      version: 1, report: 'settings', filters: {}, selectedRowIds: [], scrollPosition: { left: 0, top: 420 },
    }))
    renderHook(() => useReportNavigationContext({ ...createHookProps('settings'), ...setters }))
    act(() => vi.runAllTimers())
    if (hash && hash !== '#unknown') expect(window.scrollTo).not.toHaveBeenCalled()
    else expect(window.scrollTo).toHaveBeenCalledWith({ left: 0, top: 420, behavior: 'auto' })
  })

  it('restores report filters, selection, and scroll on browser Back and Forward entries', () => {
    const setters = {
      setColumnFilters: vi.fn(),
      setHeatTreatmentFilters: vi.fn(),
      setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(),
      setSelectedHeatTreatmentIds: vi.fn(),
      setSelectedLnkIds: vi.fn(),
    }
    const journalProps = createHookProps('weldingJournal', {
      columnFilters: { line: '330-D01', projectTitle: 'Риформинг' },
      selectedWeldingJournalIds: new Set([12, 14]),
    })
    Object.defineProperties(window, {
      scrollX: { configurable: true, value: 84 },
      scrollY: { configurable: true, value: 420 },
    })
    const { result, rerender } = renderHook(
      (props: HookProps) => useReportNavigationContext({ ...props, ...setters }),
      { initialProps: journalProps },
    )

    act(() => result.current.captureReportContext('lnk'))
    const journalHistoryState = window.history.state

    Object.defineProperties(window, {
      scrollX: { configurable: true, value: 0 },
      scrollY: { configurable: true, value: 0 },
    })
    act(() => window.history.pushState({ __TSR_key: 'lnk' }, '', '/lnk'))
    const lnkProps = createHookProps('lnk', {
      lnkFilters: { line: '330-D02' },
      selectedLnkIds: new Set([21]),
    })
    rerender(lnkProps)
    act(() => vi.runAllTimers())
    const lnkHistoryState = window.history.state
    vi.clearAllMocks()

    act(() => window.history.replaceState(journalHistoryState, '', '/journal'))
    rerender(createHookProps('weldingJournal'))
    act(() => vi.runAllTimers())

    expect(setters.setColumnFilters).toHaveBeenCalledWith({ line: '330-D01', projectTitle: 'Риформинг' })
    expect(setters.setSelectedWeldingJournalIds).toHaveBeenCalledWith(new Set([12, 14]))
    expect(window.scrollTo).toHaveBeenCalledWith({ left: 84, top: 420, behavior: 'auto' })

    vi.clearAllMocks()
    act(() => window.history.replaceState(lnkHistoryState, '', '/lnk'))
    rerender(createHookProps('lnk'))
    act(() => vi.runAllTimers())

    expect(setters.setLnkFilters).toHaveBeenCalledWith({ line: '330-D02' })
    expect(setters.setSelectedLnkIds).toHaveBeenCalledWith(new Set([21]))
  })

  it('does not restore a copied snapshot that belongs to another report', () => {
    const setters = {
      setColumnFilters: vi.fn(),
      setHeatTreatmentFilters: vi.fn(),
      setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(),
      setSelectedHeatTreatmentIds: vi.fn(),
      setSelectedLnkIds: vi.fn(),
    }
    const { result, rerender } = renderHook(
      (props: HookProps) => useReportNavigationContext({ ...props, ...setters }),
      {
        initialProps: createHookProps('weldingJournal', {
          columnFilters: { line: 'source-line' },
          selectedWeldingJournalIds: new Set([5]),
        }),
      },
    )

    act(() => result.current.captureReportContext('lnk'))
    const copiedSourceState = window.history.state
    vi.clearAllMocks()

    act(() => window.history.pushState({ ...copiedSourceState, __TSR_key: 'lnk' }, '', '/lnk'))
    rerender(createHookProps('lnk', {
      lnkFilters: { line: 'target-line' },
      selectedLnkIds: new Set([8]),
    }))

    expect(setters.setColumnFilters).not.toHaveBeenCalled()
    expect(setters.setLnkFilters).not.toHaveBeenCalled()

    const targetHistoryState = window.history.state
    act(() => window.history.pushState({}, '', '/documents'))
    rerender(createHookProps('documents'))
    vi.clearAllMocks()

    act(() => window.history.replaceState(targetHistoryState, '', '/lnk'))
    rerender(createHookProps('lnk'))
    act(() => vi.runAllTimers())

    expect(setters.setLnkFilters).toHaveBeenCalledWith({ line: 'target-line' })
    expect(setters.setSelectedLnkIds).toHaveBeenCalledWith(new Set([8]))
  })

  it('keeps the latest filters and selection in the current browser entry', () => {
    window.history.replaceState({ __TSR_key: 'psto' }, '', '/psto')
    const setters = {
      setColumnFilters: vi.fn(),
      setHeatTreatmentFilters: vi.fn(),
      setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(),
      setSelectedHeatTreatmentIds: vi.fn(),
      setSelectedLnkIds: vi.fn(),
    }
    const { rerender } = renderHook(
      (props: HookProps) => useReportNavigationContext({ ...props, ...setters }),
      {
        initialProps: createHookProps('heatTreatment', {
          heatTreatmentFilters: { line: 'old-line' },
          selectedHeatTreatmentIds: new Set([31]),
        }),
      },
    )

    rerender(createHookProps('heatTreatment', {
      heatTreatmentFilters: { line: 'new-line' },
      selectedHeatTreatmentIds: new Set([32, 33]),
    }))
    const updatedHistoryState = window.history.state

    act(() => window.history.pushState({}, '', '/documents'))
    rerender(createHookProps('documents'))
    vi.clearAllMocks()

    act(() => window.history.replaceState(updatedHistoryState, '', '/psto'))
    rerender(createHookProps('heatTreatment'))
    act(() => vi.runAllTimers())

    expect(setters.setHeatTreatmentFilters).toHaveBeenCalledWith({ line: 'new-line' })
    expect(setters.setSelectedHeatTreatmentIds).toHaveBeenCalledWith(new Set([32, 33]))
  })

  it('coalesces scroll snapshots without notifying the real router history', () => {
    const setters = {
      setColumnFilters: vi.fn(),
      setHeatTreatmentFilters: vi.fn(),
      setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(),
      setSelectedHeatTreatmentIds: vi.fn(),
      setSelectedLnkIds: vi.fn(),
    }
    const history = createBrowserHistory()
    const notifyRouter = vi.fn()
    history.subscribe(notifyRouter)
    const replaceState = vi.spyOn(window.history, 'replaceState')
    const store = vi.spyOn(Storage.prototype, 'setItem')

    renderHook(() => useReportNavigationContext({
      ...createHookProps('weldingJournal'),
      ...setters,
    }))
    replaceState.mockClear()
    store.mockClear()
    Object.defineProperties(window, {
      scrollX: { configurable: true, value: 840 },
      scrollY: { configurable: true, value: 360 },
    })

    act(() => {
      for (let index = 0; index < 240; index += 1) {
        window.dispatchEvent(new Event('scroll'))
      }
      vi.advanceTimersByTime(249)
    })

    expect(replaceState).not.toHaveBeenCalled()
    expect(store).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(1))

    expect(replaceState).not.toHaveBeenCalled()
    expect(notifyRouter).not.toHaveBeenCalled()
    expect(store.mock.calls.filter(([key]) => key === 'welding-report-navigation:v1:journal')).toHaveLength(1)
    expect(JSON.parse(window.sessionStorage.getItem('welding-report-navigation:v1:journal')!).scrollPosition).toEqual({
      left: 840,
      top: 360,
    })
    history.destroy()
  })

  it('does not bounce navigation or overwrite a source entry before a queued router push flushes', () => {
    const history = createBrowserHistory()
    const notifyRouter = vi.fn()
    history.subscribe(notifyRouter)
    const setters = {
      setColumnFilters: vi.fn(), setHeatTreatmentFilters: vi.fn(), setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(), setSelectedHeatTreatmentIds: vi.fn(), setSelectedLnkIds: vi.fn(),
    }
    const { result, rerender } = renderHook(
      (props: HookProps) => useReportNavigationContext({ ...props, ...setters }),
      { initialProps: createHookProps('weldingJournal', { columnFilters: { line: 'source' } }) },
    )
    act(() => result.current.captureReportContext('heatTreatment'))
    expect(notifyRouter).not.toHaveBeenCalled()
    act(() => history.push('/psto', { __TSR_key: 'target' }))
    const targetKey = history.location.state.__TSR_key
    // Target state arrives before the browser URL/history entry is flushed.
    rerender(createHookProps('heatTreatment', { selectedHeatTreatmentIds: new Set([42]) }))
    expect(notifyRouter).toHaveBeenCalledTimes(1)
    expect(history.location.pathname).toBe('/psto')
    expect(JSON.parse(window.sessionStorage.getItem('welding-report-navigation:v1:journal')!).filters).toEqual({ line: 'source' })
    act(() => history.flush())
    rerender(createHookProps('heatTreatment', { selectedHeatTreatmentIds: new Set([42]) }))
    expect(notifyRouter).toHaveBeenCalledTimes(1)
    expect(window.location.pathname).toBe('/psto')
    expect(JSON.parse(window.sessionStorage.getItem(`welding-report-navigation:v1:${targetKey}`)!).selectedRowIds).toEqual([42])
    history.destroy()
  })

  it('preserves sparse checkbox order across long ascending and descending runs', () => {
    const selected = new Set([...Array.from({ length: 1050 }, (_, index) => 10000 - index * 2), 5, 2147483647, 16])
    const stored = storeHistorySelection(selected)
    expect(typeof stored).toBe('string')
    expect(readHistoryIds(stored)).toEqual([...selected])
    expect(() => readHistoryIds('~rows:0:zzzz')).toThrow()
    expect(() => readHistoryIds('~rows:1,-2')).toThrow()
  })

  it('restores two journal history entries with 500,000 selected joints within the browser storage quota', () => {
    const setters = {
      setColumnFilters: vi.fn(), setHeatTreatmentFilters: vi.fn(), setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(), setSelectedHeatTreatmentIds: vi.fn(), setSelectedLnkIds: vi.fn(),
    }
    const ids = new Set(Array.from({ length: 500_000 }, (_, index) => index + 1))
    for (const key of ['first', 'second']) {
      window.history.pushState({ __TSR_key: key }, '', '/journal')
      const { unmount } = renderHook(() => useReportNavigationContext({
        ...createHookProps('weldingJournal', { selectedWeldingJournalIds: ids }), ...setters,
      }))
      unmount()
    }
    for (const key of ['first', 'second']) {
      window.history.replaceState({ __TSR_key: key }, '', '/journal')
      setters.setSelectedWeldingJournalIds.mockClear()
      const { unmount } = renderHook(() => useReportNavigationContext({ ...createHookProps('weldingJournal'), ...setters }))
      const restored = setters.setSelectedWeldingJournalIds.mock.lastCall?.[0] as Set<number> | undefined
      expect(restored?.size, key).toBe(ids.size)
      expect(Array.from(restored!).every((id, index) => id === index + 1)).toBe(true)
      unmount()
    }
  })

  it('preserves the include and exclude filters of large statistical drilldowns independently of checkbox selection', () => {
    const setters = {
      setColumnFilters: vi.fn(), setHeatTreatmentFilters: vi.fn(), setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(), setSelectedHeatTreatmentIds: vi.fn(), setSelectedLnkIds: vi.fn(),
    }
    const ids = Array.from({ length: 500_000 }, (_, index) => index + 1)
    const selected = new Set([ids.at(-1)!])
    const entries = { include: buildRowIdListFilters(ids), exclude: buildRowIdListFilters(ids, 'exclude') }
    for (const [key, filters] of Object.entries(entries)) {
      window.history.pushState({ __TSR_key: key }, '', '/journal')
      const props = createHookProps('weldingJournal', { columnFilters: { projectTitle: 'Проект', ...filters }, selectedWeldingJournalIds: selected })
      const { unmount } = renderHook(() => useReportNavigationContext({ ...props, ...setters }))
      unmount()
    }
    for (const [key, filters] of Object.entries(entries)) {
      window.history.replaceState({ __TSR_key: key }, '', '/journal')
      setters.setColumnFilters.mockClear()
      const { unmount } = renderHook(() => useReportNavigationContext({ ...createHookProps('weldingJournal'), ...setters }))
      expect(setters.setColumnFilters.mock.lastCall?.[0]?.__rowIdList === filters.__rowIdList, key).toBe(true)
      expect(setters.setSelectedWeldingJournalIds).toHaveBeenLastCalledWith(selected)
      unmount()
    }
  })

  it('keeps navigation available when browser storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded') })
    expect(() => renderHook(() => useReportNavigationContext({
      ...createHookProps('weldingJournal'),
      setColumnFilters: vi.fn(), setHeatTreatmentFilters: vi.fn(), setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(), setSelectedHeatTreatmentIds: vi.fn(), setSelectedLnkIds: vi.fn(),
    }))).not.toThrow()
  })

  it('bounds saved entries and restores a recent entry without growing the cache indefinitely', () => {
    const setters = {
      setColumnFilters: vi.fn(), setHeatTreatmentFilters: vi.fn(), setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(), setSelectedHeatTreatmentIds: vi.fn(), setSelectedLnkIds: vi.fn(),
    }
    const { rerender } = renderHook(
      (props: HookProps) => useReportNavigationContext({ ...props, ...setters }),
      { initialProps: createHookProps('weldingJournal') },
    )
    for (let index = 0; index < 60; index += 1) {
      const report = index % 2 ? 'heatTreatment' : 'lnk'
      window.history.pushState({ __TSR_key: `entry-${index}` }, '', report === 'lnk' ? '/lnk' : '/psto')
      rerender(createHookProps(report, { lnkFilters: { line: `L${index}` }, heatTreatmentFilters: { line: `L${index}` } }))
    }
    expect(JSON.parse(window.sessionStorage.getItem('welding-report-navigation:v1:entries')!)).toHaveLength(50)
    expect(window.sessionStorage.getItem('welding-report-navigation:v1:entry-0')).toBeNull()
    expect(window.sessionStorage.length).toBe(51)
    window.history.replaceState({ __TSR_key: 'entry-58' }, '', '/lnk')
    rerender(createHookProps('lnk'))
    act(() => vi.runAllTimers())
    expect(setters.setLnkFilters).toHaveBeenLastCalledWith({ line: 'L58' })
  })

  it('restores legacy status filters from browser history as officiality', () => {
    const setters = {
      setColumnFilters: vi.fn(),
      setHeatTreatmentFilters: vi.fn(),
      setLnkFilters: vi.fn(),
      setSelectedWeldingJournalIds: vi.fn(),
      setSelectedHeatTreatmentIds: vi.fn(),
      setSelectedLnkIds: vi.fn(),
    }
    window.history.replaceState({
      __weldingReportContext: {
        version: 1,
        report: 'lnk',
        filters: { status: 'неофициальный', line: '330-D03', dispatcherTasks: ' сп-12 ' },
        selectedRowIds: [41],
        scrollPosition: { left: 0, top: 0 },
      },
    }, '', '/lnk')

    renderHook(() => useReportNavigationContext({
      ...createHookProps('lnk'),
      ...setters,
    }))
    act(() => vi.runAllTimers())

    expect(setters.setLnkFilters).toHaveBeenCalledWith({
      officiality: 'неофициальный',
      line: '330-D03',
      dispatcherTasks: 'СП-11',
    })
    expect(setters.setSelectedLnkIds).toHaveBeenCalledWith(new Set([41]))
  })
})
