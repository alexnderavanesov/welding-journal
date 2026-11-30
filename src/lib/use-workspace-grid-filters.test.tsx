import { act, cleanup, renderHook } from '@testing-library/react'
import type { FilterChangedEvent, GridApi } from 'ag-grid-community'
import { afterEach, expect, it, vi } from 'vitest'
import { useWorkspaceGridFilters } from './use-workspace-grid-filters'

afterEach(() => { cleanup(); window.history.replaceState(null, '', '/') })

it('applies a shared column filter once, records a user change, and restores Back without writing history again', () => {
  const selected = { project: { filterType: 'set', values: ['Проект А'] } }
  const url = '/line-program?' + new URLSearchParams({ tab: 'full', gridFilters: JSON.stringify(selected) })
  window.history.replaceState(null, '', url)
  let model: Record<string, unknown> = {}
  let onFilter: ((event: Partial<FilterChangedEvent>) => void) | undefined
  const api = {
    isDestroyed: () => false, getColumn: (key: string) => key === 'project' ? { isFilterAllowed: () => true } : null,
    getFilterModel: () => model, setFilterModel: vi.fn(next => { model = next }),
    addEventListener: (_: string, callback: typeof onFilter) => { onFilter = callback },
    removeEventListener: () => { onFilter = undefined },
  }
  const { rerender } = renderHook(({ ready }) => useWorkspaceGridFilters(api as unknown as GridApi, 'gridFilters', ready), { initialProps: { ready: false } })
  expect(api.setFilterModel).not.toHaveBeenCalled()
  rerender({ ready: true })
  expect(api.setFilterModel).toHaveBeenCalledExactlyOnceWith(selected)
  model = {}
  act(() => onFilter?.({ source: 'columnFilter', afterDataChange: true }))
  expect(window.location.href).toContain('gridFilters=')
  act(() => onFilter?.({ source: 'columnFilter' }))
  expect(window.location.search).toBe('?tab=full')
  act(() => { window.history.replaceState(null, '', url); window.dispatchEvent(new PopStateEvent('popstate')) })
  expect(api.setFilterModel).toHaveBeenCalledTimes(2)
  expect(model).toEqual(selected)
})
