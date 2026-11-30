import { useRouter, type RegisteredRouter } from '@tanstack/react-router'
import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type Dispatch, type SetStateAction } from 'react'
import { workspaceAnchor, workspaceGuardUrl, workspaceHref, workspaceParams, workspaceQueryKey } from './workspace-address'

type Patch = Record<string, string | null>
type UpdateOptions = { replace?: boolean; hash?: string }
type Pending = { path: string; patch: Patch; replace: boolean; hash?: string }
const batches = new WeakMap<RegisteredRouter, Pending>()

// Embedded components also run outside RouterProvider in standalone views.
const localListeners = new Set<() => void>()
let localSearch: string | undefined
let localHash: string | undefined
const localChange = 'workspace-location-change'
function subscribeLocal(notify: () => void) {
  localListeners.add(notify)
  window.addEventListener('popstate', notify)
  window.addEventListener(localChange, notify)
  return () => {
    localListeners.delete(notify)
    window.removeEventListener('popstate', notify)
    window.removeEventListener(localChange, notify)
    if (!localListeners.size) { localSearch = undefined; localHash = undefined }
  }
}

function locationOf(router: RegisteredRouter | undefined) {
  if (router) return router.history.location
  if (typeof window === 'undefined') return { pathname: '', search: '', hash: '' }
  const { pathname, search, hash } = window.location
  return { pathname, search: pathname === '/' ? localSearch ?? search : search, hash: pathname === '/' ? localHash ?? hash : hash }
}

function patchedHref(location: { pathname: string; search: string; hash: string }, patch: Patch, hash?: string) {
  const params = workspaceParams(location)
  const anchor = workspaceAnchor(location.hash)
  if ((hash === undefined || hash === anchor) && Object.entries(patch).every(([key, value]) => params.get(key) === value)) return null
  const next = new URLSearchParams(params)
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) next.delete(key)
    else next.set(key, value)
  }
  return workspaceHref(location.pathname, next, hash ?? anchor)
}

function write(router: RegisteredRouter | undefined, patch: Patch, { replace = false, hash }: UpdateOptions = {}) {
  const current = locationOf(router)
  if (!router) {
    const href = patchedHref(current, patch, hash)
    if (href === null) return
    if (current.pathname === '/') {
      const next = new URL(href, window.location.origin)
      localSearch = next.search
      localHash = next.hash
    } else window.history[replace ? 'replaceState' : 'pushState'](window.history.state, '', href)
    window.dispatchEvent(new Event(localChange))
    return
  }

  // A single operator action can select a tab, clear its filter and close a
  // child. Commit those changes as one entry, through the router's blockers.
  const pending = batches.get(router)
  if (pending && pending.path === current.pathname) {
    Object.assign(pending.patch, patch)
    if (hash !== undefined) pending.hash = hash
    pending.replace &&= replace
    return
  }
  const batch: Pending = { path: current.pathname, patch: { ...patch }, replace, hash }
  batches.set(router, batch)
  queueMicrotask(() => {
    if (batches.get(router) !== batch) return
    batches.delete(router)
    const location = router.history.location
    if (location.pathname !== batch.path) return
    const href = patchedHref(location, batch.patch, batch.hash)
    if (href === null) return
    void router.navigate({ href, replace: batch.replace, resetScroll: false, hashScrollIntoView: false })
  })
}

function useSubscription(router: RegisteredRouter | undefined) {
  return useCallback((notify: () => void) => router ? router.history.subscribe(notify) : subscribeLocal(notify), [router])
}

export function workspaceRecordId(value: string | null) {
  if (!value || !/^[1-9]\d*$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id <= 2147483647 ? id : null
}

export function useWorkspaceQueryValue(key: string, path?: string) {
  const router = useRouter({ warn: false })
  return useSyncExternalStore(useSubscription(router), () => {
    const location = locationOf(router)
    if (path && router && location.pathname !== path) return undefined
    return workspaceParams(location).get(key)
  }, () => undefined)
}

export function useWorkspaceHash() {
  const router = useRouter({ warn: false })
  return useSyncExternalStore(useSubscription(router), () => workspaceAnchor(locationOf(router).hash), () => '')
}

export function useWorkspaceUpdate() {
  const router = useRouter({ warn: false })
  return useCallback((patch: Patch, options?: UpdateOptions) => write(router, patch, options), [router])
}

export function useWorkspaceNavigation(keys?: readonly string[]) {
  const router = useRouter({ warn: false })
  // For example, changing the tab of a joint should not render the parent
  // journal or recreate its grid props. Subscribe only to the keys it owns.
  useSyncExternalStore(useSubscription(router), () => {
    const location = locationOf(router)
    if (!keys) return workspaceQueryKey(location)
    const params = workspaceParams(location)
    return JSON.stringify(keys.map(key => params.get(key)))
  }, () => '')
  const params = workspaceParams(locationOf(router))
  const update = useWorkspaceUpdate()
  return useMemo(() => ({ params, update }), [params, update])
}

export function useWorkspaceParam<T extends string>(key: string, allowed: readonly T[], fallback: T, options?: {
  path?: string; clear?: readonly string[]
}): [T, Dispatch<SetStateAction<T>>] {
  const router = useRouter({ warn: false })
  const { path, clear } = options ?? {}
  const read = () => {
    const location = locationOf(router)
    if (router && path && path !== location.pathname) return fallback
    const value = workspaceParams(location).get(key)
    return allowed.includes(value as T) ? value as T : fallback
  }
  const value = useSyncExternalStore(useSubscription(router), read, () => fallback)
  const latest = useRef({ clear, read, path, fallback })
  useLayoutEffect(() => { latest.current = { clear, read, path, fallback } })
  const set = useCallback<Dispatch<SetStateAction<T>>>(action => {
    const { clear, read, path, fallback } = latest.current
    if (router && path && router.history.location.pathname !== path) return
    const patchInProgress = router && batches.get(router)?.patch
    const current = patchInProgress && Object.hasOwn(patchInProgress, key) ? (patchInProgress[key] as T | null) ?? fallback : read()
    const next = typeof action === 'function' ? action(current) : action
    if (current === next) return
    const patch: Patch = Object.fromEntries((clear ?? []).map(item => [item, null]))
    patch[key] = next
    write(router, patch)
  }, [router, key])
  return [value, set]
}

export function useWorkspaceNavigationGuard(active: boolean, shouldBlock: (current: URL, next: URL) => boolean | Promise<boolean>) {
  const router = useRouter({ warn: false })
  const latest = useRef(shouldBlock)
  useLayoutEffect(() => { latest.current = shouldBlock })
  useLayoutEffect(() => {
    if (!active) return
    if (router) return router.history.block({
      enableBeforeUnload: true,
      blockerFn: ({ currentLocation, nextLocation }) => latest.current(
        workspaceGuardUrl(currentLocation.href, window.location.origin), workspaceGuardUrl(nextLocation.href, window.location.origin),
      ),
    })
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [router, active])
}
