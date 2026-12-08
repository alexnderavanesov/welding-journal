import { afterEach, expect, it, vi } from 'vitest'
import type { GridApi } from 'ag-grid-community'
import { captureGridCopyFeedback } from './grid-copy-feedback'

afterEach(() => document.body.replaceChildren())

it('flashes only original rendered data cells surviving an asynchronous clipboard write', () => {
  document.body.innerHTML = '<div class="ag-root"></div>'
  const root = document.body.firstElementChild!
  const add = (id: string, field: string, parent: Element = root, group = false) => {
    const row = document.createElement('div'), cell = document.createElement('div')
    row.className = 'ag-row' + (group ? ' ag-row-group' : ''); row.setAttribute('row-id', id)
    cell.className = 'ag-cell ag-cell-range-selected'; cell.setAttribute('col-id', field)
    parent.append(row); row.append(cell); cell.animate = vi.fn()
    return cell
  }
  const picked = add('1', 'line'), recycled = add('2', 'joint'), deselected = add('3', 'joint')
  const action = add('4', 'actions'), group = add('g', 'line', root, true)
  const nested = document.createElement('div'); nested.className = 'ag-root'; root.append(nested)
  const otherGrid = add('5', 'line', nested)
  const api = { isDestroyed: () => false, getGridElement: () => root, getCellRanges: () => [{}] } as unknown as GridApi
  const flash = captureGridCopyFeedback(api, new Set(['line', 'joint']))
  recycled.parentElement!.setAttribute('row-id', 'new')
  deselected.classList.remove('ag-cell-range-selected')
  const later = add('6', 'line')
  flash()
  expect(picked.animate).toHaveBeenCalledOnce()
  for (const cell of [recycled, deselected, action, group, otherGrid, later]) expect(cell.animate).not.toHaveBeenCalled()
})
