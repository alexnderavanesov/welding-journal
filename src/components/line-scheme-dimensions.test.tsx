import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { SCHEME_POINT_PREVIEW, schemeDimensionGeometry } from '@/lib/line-scheme-dimensions'
import type { PdfCamera } from '@/lib/line-scheme-pdf-camera'
import type { SchemeAnchor, SchemeDimension } from '@/lib/line-schemes'
import { LineSchemeDimensions } from './line-scheme-dimensions'

it('repaints each connected style once and restores both paths when the point returns', () => {
  const anchors: SchemeAnchor[] = ['a', 'b', 'c', 'd'].map((id, index) => ({
    id, key: `p:${id}`, kind: 'point', label: id, page: 1, x: .1 + index * .1, y: .4,
  }))
  const dimension = (from: string, to: string, strokeWidth: number): SchemeDimension => ({
    id: from + to, fromPointId: from, toPointId: to, page: 1, distanceMm: 150, offsetX: 0, offsetY: .05, strokeWidth,
  })
  const dimensions = [dimension('a', 'b', 1), dimension('a', 'c', 1), dimension('a', 'd', 2), dimension('c', 'd', 3)]
  const camera = { moveMarker: vi.fn(), trackMarker: () => () => {}, markerTransform: () => '' } as unknown as PdfCamera
  const { container } = render(<LineSchemeDimensions dimensions={dimensions} anchors={anchors} camera={camera} editable
    editing={{ item: null, editable: true, surface: 'drawing', buffer: { current: null }, onApply: vi.fn(), onCancel: vi.fn(), onDirty: vi.fn() }}
    onMenu={vi.fn()} onEdit={vi.fn()} onMove={vi.fn()} />)
  const paths = [...container.querySelectorAll('path')]
  const original = paths.map(path => path.getAttribute('d'))
  const writes = new MutationObserver(() => {})
  writes.observe(container, { subtree: true, attributes: true, attributeFilter: ['d'] })
  const preview = ({ x, y }: { x: number; y: number }) => container.dispatchEvent(new CustomEvent(SCHEME_POINT_PREVIEW, { detail: { id: 'p:a', x, y } }))
  const moved = { x: .6, y: .7 }
  preview(moved)
  const updated = writes.takeRecords().map(record => record.target)
  expect(updated).toHaveLength(4)
  expect(new Set(updated)).toEqual(new Set(paths.slice(0, 4)))
  expect(camera.moveMarker).toHaveBeenCalledTimes(3)
  const firstStyle = dimensions.slice(0, 2).map((item, index) => schemeDimensionGeometry(moved, anchors[index + 1], item))
  expect(paths[0]).toHaveAttribute('d', firstStyle.map(path => path.extensions).join(' '))
  expect(paths[1]).toHaveAttribute('d', firstStyle.map(path => path.main).join(' '))
  expect(paths[4].getAttribute('d')).toBe(original[4])
  expect(paths[5].getAttribute('d')).toBe(original[5])
  preview(anchors[0])
  expect(paths.map(path => path.getAttribute('d'))).toEqual(original)
  writes.disconnect()
})

it('keeps other labels and paths untouched when saving one distance, while respecting the current edit lock', () => {
  const anchors: SchemeAnchor[] = ['a', 'b', 'c'].map((id, index) => ({
    id, key: `p:${id}`, kind: 'point', label: id, page: 1, x: .1 + index * .2, y: .4,
  }))
  const dimensions: SchemeDimension[] = ['b', 'c'].map(to => ({
    id: 'a' + to, fromPointId: 'a', toPointId: to, page: 1, distanceMm: 150, offsetX: 0, offsetY: .05,
  }))
  const camera = { trackMarker: () => () => {}, markerTransform: vi.fn(() => '') } as unknown as PdfCamera
  const props = { dimensions, anchors, camera, editable: true, onEdit: vi.fn(), onMenu: vi.fn(), onMove: vi.fn(),
    editing: { item: null, editable: true, surface: 'drawing' as const, buffer: { current: null }, onApply: vi.fn(), onCancel: vi.fn(), onDirty: vi.fn() } }
  const { container, rerender } = render(<LineSchemeDimensions {...props} />)
  const [first, second] = [...container.querySelectorAll<HTMLElement>('[data-scheme-dimension]')]
  first.focus()
  expect(first).toHaveAttribute('title', expect.stringContaining('Перетащите'))
  fireEvent.pointerOver(first)
  expect(first).toHaveAttribute('title', expect.stringContaining('Перетащите'))
  const untouched = new MutationObserver(() => {})
  const watch = { subtree: true, attributes: true, childList: true, characterData: true }
  untouched.observe(second, watch)
  untouched.observe(container.querySelector('svg')!, watch)
  rerender(<LineSchemeDimensions {...props} editable={false} />)
  expect(first).toHaveAttribute('title', 'a — b')
  expect(container.querySelector('.line-scheme-dimensions')).toHaveStyle({ cursor: 'default' })
  fireEvent.click(first)
  fireEvent.keyDown(second, { key: 'Enter' })
  expect(props.onEdit).not.toHaveBeenCalled()
  expect(camera.markerTransform).toHaveBeenCalledTimes(2)

  const saved = { ...dimensions[0], distanceMm: 999 }, onEdit = vi.fn()
  rerender(<LineSchemeDimensions {...props} dimensions={[saved, dimensions[1]]} onEdit={onEdit} />)
  expect(container.querySelector('[data-scheme-dimension]')).toBe(first)
  expect(first).toHaveTextContent('999')
  fireEvent.keyDown(first, { key: 'Enter' })
  expect(onEdit).toHaveBeenCalledWith(saved)
  expect(container.querySelector('.line-scheme-dimensions')).toHaveStyle({ cursor: 'move' })
  expect(first).toHaveAttribute('title', expect.stringContaining('Перетащите'))
  expect(camera.markerTransform).toHaveBeenCalledTimes(3)
  expect(untouched.takeRecords()).toEqual([])
  untouched.disconnect()
})
