import { fromJSON, toJSON } from 'seroval'
import type { WeldRow } from './dispatcher-types'
import { packProgramRows, unpackProgramRows } from './line-program-row-payload'

// Preserve native dates, nested control history and explicit nulls in each
// batch. A large workbook never goes through a single RPC serialization tree.
const ROWS_PER_BATCH = 128
const ROW_COUNT_HEADER = 'X-Document-Row-Count'

export function createDocumentRowsResponse(rows: WeldRow[]) {
  const encoder = new TextEncoder()
  let offset = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const batch = rows.slice(offset, offset + ROWS_PER_BATCH)
      if (!batch.length) { controller.close(); return }
      controller.enqueue(encoder.encode(JSON.stringify(toJSON(packProgramRows(batch))) + '\n'))
      offset += batch.length
    },
  })
  return new Response(body, { headers: {
    'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store', [ROW_COUNT_HEADER]: String(rows.length),
  } })
}

export async function readDocumentRowsResponse(response: Response): Promise<WeldRow[]> {
  const expected = Number(response.headers.get(ROW_COUNT_HEADER) ?? NaN)
  const incomplete = () => new Error('Состав документа загружен не полностью. Повторите загрузку.')
  if (!response.body || !Number.isSafeInteger(expected) || expected < 0) throw incomplete()
  const reader = response.body.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })).getReader()
  const rows: WeldRow[] = []
  let pending = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      const lines = (pending + value).split('\n')
      pending = lines.pop()!
      for (const line of lines) {
        const packed = fromJSON(JSON.parse(line)) as ReturnType<typeof packProgramRows>
        if (!packed?.rows?.length || packed.rows.length > ROWS_PER_BATCH || rows.length + packed.rows.length > expected) throw incomplete()
        rows.push(...unpackProgramRows(packed).rows)
      }
    }
    if (pending || rows.length !== expected) throw incomplete()
    return rows
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
}
