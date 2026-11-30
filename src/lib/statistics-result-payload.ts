import type { StatisticsServerRequest, StatisticsServerResult } from './statistics-server-summary'

export const STATISTICS_TRANSPORT = 'statistics-ids-v1' as const
export type StatisticsRpcRequest = StatisticsServerRequest & { transport?: typeof STATISTICS_TRANSPORT }
export type StatisticsResultPayload = { format: typeof STATISTICS_TRANSPORT; data: string }
const prefix = '~ids:'
const isIds = (key: string) => key === 'rowIds' || key.endsWith('RowIds')

// Only transport changes. Dense ID runs avoid repeating hundreds of thousands
// of Seroval number nodes for each metric. Order and duplicates remain intact;
// sparse IDs are represented individually, never sampled or truncated.
function encodeIds(ids: number[]) {
  const runs: string[] = []
  for (let offset = 0; offset < ids.length;) {
    const first = ids[offset]
    let length = 1
    while (offset + length < ids.length && ids[offset + length] === first + length) length++
    runs.push(first.toString(36) + (length > 1 ? `:${length.toString(36)}` : ''))
    offset += length
  }
  return prefix + runs.join(',')
}

function* decodeIds(value: string, ids: number[]) {
  const runs = /([0-9a-z]+)(?::([0-9a-z]+))?(?:,|$)/gy
  runs.lastIndex = prefix.length
  if (value.endsWith(',')) throw new Error('Некорректные данные статистики. Обновите отчёт.')
  let nextPause = 16384
  while (runs.lastIndex < value.length) {
    const run = runs.exec(value)
    if (!run) throw new Error('Некорректные данные статистики. Обновите отчёт.')
    const first = parseInt(run[1], 36)
    const length = run[2] === undefined ? 1 : parseInt(run[2], 36)
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(length) || length < 1 || !Number.isSafeInteger(first + (length - 1))) {
      throw new Error('Некорректные данные статистики. Обновите отчёт.')
    }
    for (let copied = 0; copied < length;) {
      const end = Math.min(length, copied + nextPause - ids.length)
      while (copied < end) ids.push(first + copied++)
      if (ids.length === nextPause) {
        yield
        nextPause += 16384
      }
    }
  }
}

export function packStatisticsResult(result: StatisticsServerResult): StatisticsResultPayload {
  const groups = new WeakSet<object>()
  return { format: STATISTICS_TRANSPORT, data: JSON.stringify(result, function (key, value: unknown) {
    // A method's rowIds is a group (requiredRequests, good, ...), whereas
    // dynamics/line/welder drilldowns have direct *RowIds arrays.
    if (isIds(key) && value && typeof value === 'object' && !Array.isArray(value)) groups.add(value)
    return (isIds(key) || groups.has(this)) && Array.isArray(value) && value.every(id => Number.isSafeInteger(id) && id >= 0)
      ? { $statisticsIds: encodeIds(value as number[]) } : value
  }) }
}

function* decodeStatisticsResult(payload: StatisticsResultPayload | StatisticsServerResult): Generator<void, StatisticsServerResult> {
  if (!('format' in payload)) return payload
  if (payload.format !== STATISTICS_TRANSPORT) throw new Error('Обновите страницу статистики.')
  const pending: { value: string; ids: number[] }[] = []
  const result = JSON.parse(payload.data, (_key, value: unknown) => {
    if (value && typeof value === 'object' && '$statisticsIds' in value && Object.keys(value).length === 1 &&
      typeof value.$statisticsIds === 'string' && value.$statisticsIds.startsWith(prefix)) {
      const ids: number[] = []
      pending.push({ value: value.$statisticsIds, ids })
      return ids
    }
    return value
  }) as StatisticsServerResult
  for (const group of pending) {
    yield* decodeIds(group.value, group.ids)
    yield
  }
  return result
}

export function unpackStatisticsResult(payload: StatisticsResultPayload | StatisticsServerResult): StatisticsServerResult {
  const decoder = decodeStatisticsResult(payload)
  let step = decoder.next()
  while (!step.done) step = decoder.next()
  return step.value
}

export async function unpackStatisticsResultInBrowser(payload: StatisticsResultPayload | StatisticsServerResult) {
  const decoder = decodeStatisticsResult(payload)
  let deadline = performance.now() + 8
  let step = decoder.next()
  while (!step.done) {
    if (performance.now() >= deadline) {
      await new Promise(resolve => setTimeout(resolve, 0))
      deadline = performance.now() + 8
    }
    step = decoder.next()
  }
  return step.value
}
