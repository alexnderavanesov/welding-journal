import { renderHook } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useSearchHistory } from './use-search-history'

it('keeps a history entry for each applied search across pauses, blur, clearing and Back', () => {
  const clock = vi.spyOn(performance, 'now')
  try {
    const { result, rerender } = renderHook((value: string) => useSearchHistory(value), { initialProps: '' })
    clock.mockReturnValue(40)
    expect(result.current.replace('А')).toBe(false)
    rerender('А')
    clock.mockReturnValue(100)
    expect(result.current.replace('АБ')).toBe(true)
    rerender('АБ')
    clock.mockReturnValue(400)
    expect(result.current.replace('АБВ')).toBe(false)
    rerender('АБВ')
    result.current.finish()
    expect(result.current.replace('Г')).toBe(false)
    rerender('АБВ')
    expect(result.current.replace('Д')).toBe(false)
    rerender('Д')
    expect(result.current.replace('')).toBe(false)
  } finally { clock.mockRestore() }
})
