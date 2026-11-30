// @vitest-environment node
import { expect, it } from 'vitest'
import type { WeldRow } from './dispatcher-types'
import { createDocumentRowsResponse, readDocumentRowsResponse } from './generated-document-row-stream'

it('preserves dates, explicit nulls, absent fields and nested history across batches', async () => {
  const rows = Array.from({ length: 270 }, (_, id) => ({
    id, joint: 'Стык 🧰 ' + id, projectTitle: null, weldingUpdatedAt: new Date(2026, 7, 1),
    ...(id % 2 === 0 ? { line: null } : {}),
    pstoRepeatCycles: [{ id, sequence: 2, updatedAt: new Date(2026, 7, 2), pstoRequest: null }],
  })) as WeldRow[]
  expect(await readDocumentRowsResponse(createDocumentRowsResponse(rows))).toStrictEqual(rows)
})

it('rejects a response truncated even on a complete batch boundary', async () => {
  const response = createDocumentRowsResponse(Array.from({ length: 150 }, (_, id) => ({ id })))
  const [first] = (await response.text()).split('\n')
  const truncated = new Response(first + '\n', { headers: response.headers })
  await expect(readDocumentRowsResponse(truncated)).rejects.toThrow('не полностью')
})
