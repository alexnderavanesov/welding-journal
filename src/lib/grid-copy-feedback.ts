import type { ClipboardEvent, KeyboardEvent } from 'react'
import { copyTextToClipboard } from './clipboard'
import { isCopyShortcut } from './copy-shortcut'
import type { GridApi } from 'ag-grid-community'

/** Inherit the same colour as AG's own clipboard highlight, then reveal the
 * existing selection or row background. Never replace focus or data-change styles. */
export function flashCopiedCells(cells: Iterable<Element>) {
  for (const cell of cells) {
    cell.animate?.([
      { backgroundColor: 'var(--grid-copy-color)', offset: 0 },
      { backgroundColor: 'var(--grid-copy-color)', offset: 0.55 },
      { offset: 1 },
    ], { id: 'grid-copy', duration: 500 })
  }
}

// Server copies can include unloaded rows. Remember only mounted cells and
// their row identities; a late clipboard response must not flash a recycled row.
export function captureGridCopyFeedback<T>(api: GridApi<T> | null, columns: ReadonlySet<string>) {
  const host = api && !api.isDestroyed() ? api.getGridElement() : null
  const grid = host?.matches('.ag-root') ? host : host?.querySelector('.ag-root')
  if (!grid || !api) return () => {}
  const selector = api.getCellRanges()?.length ? '.ag-cell-range-selected' : '.ag-cell-focus'
  const targets = Array.from(grid.querySelectorAll<HTMLElement>(selector)).flatMap(cell => {
    const row = cell.closest('.ag-row[row-id]'), col = cell.getAttribute('col-id')
    return row && !row.matches('.ag-row-group, .ag-row-loading') && cell.closest('.ag-root') === grid && col && columns.has(col)
      ? [{ cell, rowId: row.getAttribute('row-id'), col }] : []
  })
  return () => flashCopiedCells(targets.filter(({ cell, rowId, col }) => cell.isConnected && cell.matches(selector) &&
    cell.closest('.ag-row')?.getAttribute('row-id') === rowId && cell.getAttribute('col-id') === col).map(target => target.cell))
}

const controls = 'input, textarea, select, button, a, summary, [contenteditable=true]'
const fields = 'input, select, textarea'

// innerText includes every option of a closed select and omits input values.
// Read the current display values only when the focused cell contains a form.
function fieldText(element: HTMLElement): string {
  const style = getComputedStyle(element)
  if (style.display === 'none' || style.visibility === 'hidden') return ''
  if (element instanceof HTMLSelectElement) return Array.from(element.selectedOptions, option => option.label).join(', ')
  if (element instanceof HTMLTextAreaElement) return element.value
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox' || element.type === 'radio') return element.checked ? 'Да' : 'Нет'
    return ['text', 'search', 'number', 'email', 'tel', 'url', 'date'].includes(element.type) ? element.value : ''
  }
  if (!element.querySelector(fields)) return element.innerText
  return Array.from(element.childNodes, node => node instanceof HTMLElement ? fieldText(node)
    : node.nodeType === Node.TEXT_NODE ? node.textContent ?? '' : '').map(text => text.trim()).filter(Boolean).join('\n')
}
// With no native selection Chrome can dispatch 'copy' to the document body.
// Handle a focused cell during the shortcut; leave real text selection and
// native controls to the browser.
export function copyFocusedGridCell(event: KeyboardEvent<HTMLElement>) {
  const target = event.target
  if (!isCopyShortcut(event.nativeEvent) || !(target instanceof Element) || target.closest(controls)) return false
  const grid = target.closest('.ag-root')
  if (!grid || grid !== event.currentTarget.querySelector('.ag-root') || grid.ownerDocument.getSelection()?.isCollapsed === false) return false
  const cell = target.closest<HTMLElement>('.ag-cell-focus')
  const text = cell && (cell.querySelector(fields) ? fieldText(cell) : cell.innerText).trim()
  if (!cell || !text) return false
  event.preventDefault()
  event.stopPropagation()
  if (!event.repeat) {
    const rowId = cell.closest('.ag-row')?.getAttribute('row-id'), column = cell.getAttribute('col-id')
    void copyTextToClipboard(text).then(copied => {
      if (copied && cell.isConnected && cell.matches('.ag-cell-focus') && cell.getAttribute('col-id') === column &&
        cell.closest('.ag-row')?.getAttribute('row-id') === rowId) flashCopiedCells([cell])
    })
  }
  return true
}

export function flashGridTextSelection(event: ClipboardEvent<HTMLElement>) {
  if (event.defaultPrevented) return
  const doc = event.currentTarget.ownerDocument, selection = doc.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount || doc.activeElement?.closest(controls)) return
  const range = selection.getRangeAt(0)
  const start = range.startContainer
  const origin = start instanceof Element ? start : start.parentElement
  const grid = origin?.closest('.ag-cell')?.closest('.ag-root')
  if (!grid || origin?.closest(controls) || !grid.contains(range.commonAncestorContainer)) return
  flashCopiedCells(Array.from(grid.querySelectorAll('.ag-cell')).filter(cell => cell.closest('.ag-root') === grid && range.intersectsNode(cell)))
}
