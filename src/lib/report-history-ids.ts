import { buildRowIdListFilters, parseRowIdListFilter, ROW_ID_LIST_FILTER_KEY } from './report-hidden-filters'
import type { WeldFilters } from '@/server/weld-contracts'

const prefix = '~rows:'
const excludedPrefix = '!' + prefix
const blockSize = 512
const selections = new WeakMap<ReadonlySet<number>, string>()
const storedFilters = new WeakMap<WeldFilters, WeldFilters>()

// Store the distance from the previous ID. Filtered rows can be sparse or in
// reverse order. Repeated distances take one token, bounded on read and write.
function encode(ids: Iterable<number>) {
  const runs: string[] = []
  let previous = 0, step = 0, count = 0
  const append = () => runs.push(step.toString(36) + (count > 1 ? ':' + count.toString(36) : ''))
  for (const id of ids) {
    const delta = id - previous
    previous = id
    if (count && (delta !== step || count === blockSize)) { append(); count = 0 }
    step = delta
    count++
  }
  if (count) append()
  return prefix + runs.join(',')
}

function decode(value: string) {
  const ids: number[] = []
  let previous = 0
  for (const run of value.slice(prefix.length).split(',')) {
    const parts = /^(-?[0-9a-z]+)(?::([0-9a-z]+))?$/.exec(run)
    if (!parts) throw new Error('Некорректный список стыков в истории браузера.')
    const delta = parseInt(parts[1], 36), count = parts[2] ? parseInt(parts[2], 36) : 1
    const last = previous + delta * count
    if (!Number.isSafeInteger(delta) || !Number.isSafeInteger(last) || last < 1 || count < 1 || count > blockSize) {
      throw new Error('Некорректный диапазон стыков в истории браузера.')
    }
    for (let i = 0; i < count; i++) { previous += delta; ids.push(previous) }
  }
  return ids
}

export function readHistoryIds(value: unknown) {
  return typeof value === 'string' && value.startsWith(prefix) ? decode(value) : value
}

export function storeHistorySelection(selection: ReadonlySet<number>) {
  if (selection.size <= blockSize) return [...selection]
  const cached = selections.get(selection)
  if (cached !== undefined) return cached
  const stored = encode(selection)
  selections.set(selection, stored)
  return stored
}

export function storeHistoryFilters(filters: WeldFilters) {
  const raw = (filters as Record<string, string>)[ROW_ID_LIST_FILTER_KEY]
  if (!raw || raw.length < 4096) return filters
  const cached = storedFilters.get(filters)
  if (cached) return cached
  const list = parseRowIdListFilter(raw)
  if (!list?.rowIds.length || !list.rowIds.every(id => Number.isSafeInteger(id) && id > 0)) return filters
  const stored = { ...filters, [ROW_ID_LIST_FILTER_KEY]: (list.mode === 'exclude' ? '!' : '') + encode(list.rowIds) }
  storedFilters.set(filters, stored)
  return stored
}

export function restoreHistoryFilters(filters: Record<string, string>) {
  const value = filters[ROW_ID_LIST_FILTER_KEY]
  const exclude = value?.startsWith(excludedPrefix)
  if (!exclude && !value?.startsWith(prefix)) return filters
  const ids = decode(exclude ? value.slice(1) : value)
  return { ...filters, ...buildRowIdListFilters(ids, exclude ? 'exclude' : 'include') }
}
