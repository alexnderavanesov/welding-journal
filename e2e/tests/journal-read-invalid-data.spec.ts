import { expect, test } from '@playwright/test'
import { rpcName, serializeRpcData, siblingRpcUrl } from '../rpc'

test('invalid report input returns a validation error and leaves the next read available', async ({ page }) => {
  for (const [path, name, message, batched] of [
    ['/lnk', 'getJournalReportSummary_', 'Неизвестный вид отчета.'],
    ['/journal', 'readJournalGrid_', 'Некорректная выборка сварочного журнала.'],
    ['/journal', 'readJournalGrid_', 'Некорректный набор блоков журнала.', 'readJournalGridBlocks_createServerFn_handler'],
  ]) {
    const pending = page.waitForRequest(request => rpcName(request.url()).startsWith(name))
    await page.goto(path)
    const request = await pending
    const url = new URL(batched ? siblingRpcUrl(request.url(), batched) : request.url())
    const headers = { origin: url.origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
    const empty = await serializeRpcData(null)
    if (request.method() === 'GET') url.searchParams.set('payload', empty)
    for (const accept of ['application/json', 'text/html']) {
      const result = await page.request.fetch(url.href, {
        method: request.method(), headers: { ...headers, accept, ...(accept === 'application/json' ? { 'x-tsr-serverFn': 'true' } : {}) },
        ...(request.method() === 'POST' ? { data: empty } : {}),
      })
      expect(result.headers()['content-type']).toBeTruthy()
      expect(result.headers()['content-type']).not.toContain('text/html')
      expect(await result.text()).toContain(message)
    }
    const next = await page.request.fetch(request.url(), {
      method: request.method(), headers: { ...headers, 'x-tsr-serverFn': 'true' },
      ...(request.method() === 'POST' ? { data: request.postData()! } : {}),
    })
    expect(next.ok()).toBe(true)
    expect(await next.text()).toContain('result')
  }
})
