import { render } from '@testing-library/react'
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
