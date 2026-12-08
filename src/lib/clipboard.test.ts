import { afterEach, expect, it, vi } from 'vitest'
import { copyTextToClipboard, writeDeferredTextToClipboard } from './clipboard'

class DeferredClipboardItem {
  constructor(readonly data: Record<string, Promise<Blob>>) {}
}

afterEach(() => vi.unstubAllGlobals())

it('keeps focus and removes the fallback textarea when copying is refused', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
  const cell = document.createElement('div')
  cell.tabIndex = 0
  document.body.append(cell)
  cell.focus()
  const previous = Object.getOwnPropertyDescriptor(document, 'execCommand')
  Object.defineProperty(document, 'execCommand', { configurable: true, value: () => { throw new Error('denied') } })
  try {
    expect(await copyTextToClipboard('Ячейка')).toBe(false)
    expect(document.activeElement).toBe(cell)
    expect(document.querySelector('textarea')).toBeNull()
  } finally {
    cell.remove()
    if (previous) Object.defineProperty(document, 'execCommand', previous)
    else Reflect.deleteProperty(document, 'execCommand')
  }
})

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
