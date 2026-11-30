import { useWorkspaceQueryValue, useWorkspaceUpdate } from './workspace-navigation'
import { useCallback, useRef } from 'react'

// Keystrokes within the debounce interval edit the current history entry.
// A pause, a clear, a blur or a browser traversal starts the next applied search.
export function useSearchHistory(value: string, interval = 250) {
  const last = useRef<{ value: string; time: number } | null>(null)
  const replace = useCallback((next: string) => {
    const now = performance.now()
    const sameInput = !!next && last.current?.value === value && now - last.current.time < interval
    last.current = next ? { value: next, time: now } : null
    return sameInput
  }, [interval, value])
  const finish = useCallback(() => { last.current = null }, [])
  return { replace, finish }
}

export function useAppliedWorkspaceSearch(key: string) {
  const value = useWorkspaceQueryValue(key) ?? ''
  const update = useWorkspaceUpdate()
  const history = useSearchHistory(value)
  return [value, (next: string) => update({ [key]: next || null }, { replace: history.replace(next) })] as const
}
