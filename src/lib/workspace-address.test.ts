import { expect, it } from 'vitest'
import { workspaceAnchor, workspaceGuardUrl, workspaceHref, workspaceParams } from './workspace-address'
import { buildWeldColumnValueFilter } from './weld-column-choice-filter'

const origin = 'http://localhost'
const lines = Array.from({ length: 250 }, (_, i) => 'Линия-' + String(i + 1).padStart(4, '0'))

it('keeps short and legacy URLs ordinary, preserving their anchor and reserved characters', () => {
  const params = new URLSearchParams({ tab: 'list', q: 'A + #2 & Б' })
  expect(workspaceHref('/journal', params, '#chapter')).toBe('/journal?' + params + '#chapter')
  expect([...workspaceParams(new URL(workspaceHref('/journal', params), origin))]).toEqual([...params])
  expect(workspaceAnchor('#chapter')).toBe('#chapter')
})

it('keeps large exact report and AG Set Filters transferable within the HTTP target budget', () => {
  const params = new URLSearchParams({ tab: 'lineSummary', filters: JSON.stringify({ line: buildWeldColumnValueFilter(lines) }),
    gridFilters: JSON.stringify({ line: { filterType: 'set', values: [null, '', ...lines] } }) })
  params.append('gridFilters', '#%+&.🧑‍🏭')
  const path = '/statistics', anchor = '#section.2'
  expect(params.toString().length).toBeGreaterThan(16384)
  const href = workspaceHref(path, params, anchor)
  const location = new URL(href, origin)
  expect(location.search).toBe('?tab=lineSummary')
  expect(location.pathname.length + location.search.length).toBeLessThanOrEqual(4096)
  expect([...workspaceParams(location)]).toEqual([...params])
  expect(workspaceAnchor(location.hash)).toBe(anchor)
  const guard = workspaceGuardUrl(href, origin)
  expect([...guard.searchParams]).toEqual([...params])
  expect(guard.hash).toBe(anchor)
  expect(workspaceHref(path, workspaceParams(location), workspaceAnchor(location.hash))).toBe(href)
})

it('bounds a request containing many individually small parameters and keeps every value', () => {
  const params = new URLSearchParams()
  for (let i = 0; i < 50; i++) params.set('column' + i, 'Ж'.repeat(50) + i)
  const url = new URL(workspaceHref('/journal', params), origin)
  expect(url.pathname.length + url.search.length).toBeLessThanOrEqual(4096)
  expect(Object.fromEntries(workspaceParams(url))).toEqual(Object.fromEntries(params))
})

it('preserves independent short parameters if a fragment is damaged', () => {
  const url = new URL('/statistics?tab=welders#~wj1.!!invalid.chapter', origin)
  expect([...workspaceParams(url)]).toEqual([['tab', 'welders']])
  expect(workspaceAnchor(url.hash)).toBe('#chapter')
})
