import { afterEach, expect, it, vi } from 'vitest'
import { writeDeferredTextToClipboard } from './clipboard'

class DeferredClipboardItem {
  constructor(readonly data: Record<string, Promise<Blob>>) {}
}

afterEach(() => vi.unstubAllGlobals())

it('preserves the server error when the browser replaces a rejected clipboard item with a generic error', async () => {
  const serverError = new Error('Данные журнала изменились. Обновите таблицу и повторите действие.')
  const write = vi.fn(async ([item]: DeferredClipboardItem[]) => {
    try {
      await item.data['text/plain']
    } catch {
      throw new DOMException('Failed to read clipboard data', 'DataError')
    }
  })
  vi.stubGlobal('ClipboardItem', DeferredClipboardItem)
  vi.stubGlobal('navigator', { clipboard: { write } })

  const result = writeDeferredTextToClipboard(Promise.reject(serverError))
  expect(write).toHaveBeenCalledOnce()
  await expect(result).rejects.toBe(serverError)
})
