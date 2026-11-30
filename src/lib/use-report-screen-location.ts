import { useEffect, useLayoutEffect, useReducer, useRef } from 'react'
import { useWorkspaceNavigation } from './workspace-navigation'

type Screen = Record<string, string | null>

/** Existing report actions initialize selections and drafts. Publish their
 * resulting screen once, and run the read-only opener on a history traversal. */
export function useReportScreenLocation(
  keys: readonly string[], local: Screen, active: boolean,
  restore: (location: URLSearchParams, signal: AbortSignal) => void | Promise<void>,
  clear: readonly string[] = [],
) {
  const { params, update } = useWorkspaceNavigation(keys)
  const path = typeof window === 'undefined' ? '' : window.location.pathname
  const serialize = (get: (key: string) => string | null) => JSON.stringify(keys.map(get))
  const incoming = serialize(key => params.get(key))
  const rendered = serialize(key => local[key] ?? null)
  const latest = useRef({ local, restore, params, update, clear, keys })
  latest.current = { local, restore, params, update, clear, keys }
  const previous = useRef<{ path: string; url: string; screen: string } | null>(null)
  const loading = useRef<{ controller: AbortController; done: boolean } | null>(null)
  const [settled, finish] = useReducer((value: number) => value + 1, 0)
  useLayoutEffect(() => {
    if (!active) {
      previous.current = null
      loading.current?.controller.abort()
      loading.current = null
      return
    }
    const last = previous.current
    previous.current = { path, url: incoming, screen: rendered }
    const binding = latest.current
    if (!last || last.path !== path || last.url !== incoming) {
      loading.current?.controller.abort()
      loading.current = null
      if (incoming !== rendered) {
        const controller = new AbortController()
        const request = { controller, done: false }
        loading.current = request
        void Promise.resolve(binding.restore(binding.params, controller.signal)).finally(() => {
          if (controller.signal.aborted) return
          request.done = true
          finish()
        })
      }
      return
    }
    if (loading.current) {
      if (loading.current.done) loading.current = null
      return
    }
    if (last.screen === rendered || rendered === incoming) return
    const patch: Screen = Object.fromEntries(binding.clear.map(key => [key, null]))
    Object.assign(patch, binding.local)
    previous.current.url = rendered
    binding.update(patch)
  }, [active, path, incoming, rendered, settled])
  useEffect(() => () => { loading.current?.controller.abort(); previous.current = null }, [])
}

export { workspaceRecordId } from './workspace-navigation'
