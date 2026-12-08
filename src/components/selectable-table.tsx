import { flashCopiedCells } from '@/lib/grid-copy-feedback'
import { useRef, type ClipboardEvent, type ComponentProps, type KeyboardEvent, type PointerEvent } from 'react'
import './selectable-table.css'

const cells = 'td, th[scope="row"], [role="cell"], [role="rowheader"]'
const controls = 'button, a, input, select, textarea, summary, label, [contenteditable="true"]'

/** Small reference tables keep their native headers, merged sections and responsive layout. */
export function useTableCellSelection() {
  const selection = useRef<{ rows: HTMLElement[][]; anchor: HTMLElement; end: HTMLElement | null; selected: HTMLElement[][] } | null>(null)
  function clear() {
    selection.current?.selected.flat().forEach(cell => delete cell.dataset.rangeCell)
    selection.current = null
  }
  function extend(end: HTMLElement) {
    const range = selection.current
    if (!range || end === range.end) return
    const { rows, anchor } = range
    const y1 = rows.findIndex(row => row.includes(anchor)), y2 = rows.findIndex(row => row.includes(end))
    if (y1 < 0 || y2 < 0) return
    const x1 = rows[y1].indexOf(anchor), x2 = rows[y2].indexOf(end)
    range.selected.flat().forEach(cell => delete cell.dataset.rangeCell)
    range.selected = rows.slice(Math.min(y1, y2), Math.max(y1, y2) + 1)
      .map(row => row.slice(Math.min(x1, x2), Math.max(x1, x2) + 1))
    range.end = end
    range.selected.forEach((row, y) => row.forEach((cell, x) => {
      cell.dataset.rangeCell = [y === 0 && 'top', y === range.selected.length - 1 && 'bottom',
        x === 0 && 'left', x === row.length - 1 && 'right', cell === anchor && 'anchor'].filter(Boolean).join(' ')
    }))
  }
  function start(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || event.pointerType !== 'mouse' || !(event.target instanceof Element) || event.target.closest(controls)) return
    const cell = event.target.closest<HTMLElement>(cells), table = event.currentTarget
    if (!cell || cell.closest('table,[role="table"]') !== table || cell.matches('[colspan]')) return
    const rows = Array.from(table.querySelectorAll('tbody > tr, :scope > [role="row"]'), row =>
      Array.from(row.children).filter((entry): entry is HTMLElement => entry instanceof HTMLElement && entry.matches(cells) && !entry.matches('[colspan]')))
      .filter(row => row.length)
    clear()
    event.preventDefault()
    table.focus({ preventScroll: true })
    selection.current = { rows, anchor: cell, end: null, selected: [] }
    table.setPointerCapture(event.pointerId)
    extend(cell)
  }
  function move(event: PointerEvent<HTMLElement>) {
    if (!event.currentTarget.hasPointerCapture(event.pointerId) || !event.buttons) return
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(cells)
    if (cell) extend(cell)
  }
  function copy(event: ClipboardEvent<HTMLElement>) {
    if (!selection.current || event.target !== event.currentTarget) return
    const value = (cell: HTMLElement) => {
      const checkbox = cell.querySelector<HTMLInputElement>('input[type=checkbox]')
      const text = checkbox ? (checkbox.checked ? 'Да' : 'Нет') : cell.innerText.trim()
      return /["\t\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
    }
    event.clipboardData.setData('text/plain', selection.current.selected.map(row => row.map(value).join('\t')).join('\n'))
    event.preventDefault()
    flashCopiedCells(selection.current.selected.flat())
  }
  return { tabIndex: -1, 'data-selectable-table': '', onPointerDown: start, onPointerMove: move, onCopy: copy,
    onBlur: clear, onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === 'Escape' && selection.current) { event.stopPropagation(); clear() }
    } }
}

export function SelectableTable(props: ComponentProps<'table'>) {
  const selection = useTableCellSelection()
  return <table {...props} {...selection} />
}
