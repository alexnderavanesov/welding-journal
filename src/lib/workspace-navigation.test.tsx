import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { workspaceHref, workspaceParams } from './workspace-address'
import { useWorkspaceHash, useWorkspaceNavigation, useWorkspaceNavigationGuard, useWorkspaceParam } from './workspace-navigation'
import { decodeReportFilters, encodeReportFilters } from './use-report-filter-state'
import { ConfirmActionProvider, useConfirmAction } from './confirm-action-context'

afterEach(cleanup)

it('keeps the first pending decision when another navigation asks to discard a draft', async () => {
  const recorded = vi.fn()
  function Draft() {
    const confirm = useConfirmAction()
    return <button onClick={() => {
      void Promise.all([confirm({ title: 'Первый переход', confirmLabel: 'Уйти' }), confirm({ title: 'Второй переход' })]).then(recorded)
    }}>Закрыть редактор</button>
  }
  render(<ConfirmActionProvider><Draft /></ConfirmActionProvider>)
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть редактор' }))
  expect(screen.getByRole('dialog', { name: 'Первый переход' })).toBeVisible()
  expect(screen.queryByRole('dialog', { name: 'Второй переход' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Уйти' }))
  await waitFor(() => expect(recorded).toHaveBeenCalledWith([true, false]))
})

it('publishes just transferable filter criteria and round-trips reserved characters', () => {
  const filters = { line: 'Линия №2 + 3 & 4', search: '#17', __rowIdList: '{"rowIds":[2,4]}', stamp: '' }
  expect(decodeReportFilters(encodeReportFilters(filters))).toEqual({ line: filters.line, search: '#17' })
  expect(decodeReportFilters('broken')).toEqual({})
  expect(decodeReportFilters('{"__rowIdList":"123","line":"F1"}')).toEqual({ line: 'F1' })
})

it('batches simultaneous changes, preserves unrelated context and consults draft guards before showing a new tab', async () => {
  let protectedDraft = true
  const decision = vi.fn(() => protectedDraft)
  function Panel() {
    const [tab, select] = useWorkspaceParam('tab', ['list', 'detail'] as const, 'list')
    const { params, update } = useWorkspaceNavigation()
    useWorkspaceNavigationGuard(true, decision)
    return <button onClick={() => { select('detail'); update({ item: '25' }) }}>{tab} {params.get('item')}</button>
  }
  const history = createMemoryHistory({ initialEntries: ['/?filter=missing'] })
  const router = createRouter({ routeTree: createRootRoute({ component: Panel }), history })
  const mounted = render(<RouterProvider router={router} />)
  try {
    fireEvent.click(await screen.findByRole('button', { name: 'list' }))
    await waitFor(() => expect(decision).toHaveBeenCalledTimes(1))
    expect(history.length).toBe(1)
    expect(screen.getByRole('button', { name: 'list' })).toBeVisible()
    protectedDraft = false
    fireEvent.click(screen.getByRole('button', { name: 'list' }))
    await screen.findByRole('button', { name: 'detail 25' })
    expect(history.length).toBe(2)
    expect(new URLSearchParams(history.location.search).get('filter')).toBe('missing')
    await act(async () => { history.back() })
    await screen.findByRole('button', { name: 'list' })
    await act(async () => { history.forward() })
    await screen.findByRole('button', { name: 'detail 25' })
    fireEvent.click(screen.getByRole('button', { name: 'detail 25' }))
    await act(async () => {})
    expect(history.length).toBe(2)
  } finally { mounted.unmount(); history.destroy() }
})

it('restores a long applied filter on first render, Back and Forward and presents logical URLs to draft guards', async () => {
  const long = 'Линия-0001+%#&🧑‍🏭'.repeat(250)
  const origin = 'http://localhost'
  const href = workspaceHref('/', new URLSearchParams({ filters: long, tab: 'list' }), '#part')
  const history = createMemoryHistory({ initialEntries: [href] })
  const seen: (string | null)[] = []
  const decision = vi.fn((from: URL, to: URL) => from.searchParams.get('filters') === long && to.searchParams.get('filters') === 'blocked')
  function Panel() {
    const { params, update } = useWorkspaceNavigation(['filters'])
    const anchor = useWorkspaceHash()
    const filter = params.get('filters')
    seen.push(filter)
    useWorkspaceNavigationGuard(true, decision)
    return <><span>{filter === long ? 'long' : filter} {anchor}</span>
      <button onClick={() => update({ filters: 'blocked' })}>Block</button>
      <button onClick={() => update({ filters: 'short' })}>Short</button>
      <button onClick={() => update({ filters: long })}>Long</button></>
  }
  const router = createRouter({ routeTree: createRootRoute({ component: Panel }), history })
  const mounted = render(<RouterProvider router={router} />)
  try {
    await screen.findByText('long #part')
    expect(seen[0]).toBe(long)
    fireEvent.click(screen.getByText('Block'))
    await waitFor(() => expect(decision).toHaveBeenCalled())
    expect(history.length).toBe(1)
    fireEvent.click(screen.getByText('Short'))
    await screen.findByText('short #part')
    expect(history.location.hash).toBe('#part')
    await act(async () => { history.back() })
    await screen.findByText('long #part')
    await act(async () => { history.forward() })
    await screen.findByText('short #part')
    fireEvent.click(screen.getByText('Long'))
    await screen.findByText('long #part')
    expect(workspaceParams(new URL(history.location.href, origin)).get('filters')).toBe(long)
    expect(history.location.search).toBe('?tab=list')
  } finally { mounted.unmount(); history.destroy() }
})
