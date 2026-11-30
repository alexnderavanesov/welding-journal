// Keep the document request small even when a column contains hundreds of
// exact values. The browser sends only path + search to the web server.
const requestTargetBudget = 4096
const fragmentPrefix = '#~wj1.'

type Address = { search: string; hash: string }

export function workspaceQueryKey({ search, hash }: Address) {
  return hash.startsWith(fragmentPrefix) ? search + hash : search
}

export function workspaceAnchor(hash: string) {
  if (!hash.startsWith(fragmentPrefix)) return hash
  const delimiter = hash.indexOf('.', fragmentPrefix.length)
  return delimiter < 0 ? '' : '#' + hash.slice(delimiter + 1)
}

function encodeEntries(entries: [string, string][]) {
  const bytes = new TextEncoder().encode(JSON.stringify(entries))
  const parts: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)))
  }
  // URL-safe ASCII also survives the router's hash decoding/canonicalization.
  return btoa(parts.join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

let cache: { search: string; hash: string; params: URLSearchParams } | undefined
export function workspaceParams({ search, hash }: Address) {
  if (cache?.search === search && cache.hash === hash) return cache.params
  const end = hash.startsWith(fragmentPrefix) ? hash.indexOf('.', fragmentPrefix.length) : -1
  const payload = hash.startsWith(fragmentPrefix) ? hash.slice(fragmentPrefix.length, end < 0 ? undefined : end) : ''
  const params = new URLSearchParams(search)
  if (payload) {
    try {
      const binary = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
      const entries: unknown = JSON.parse(new TextDecoder().decode(bytes))
      if (Array.isArray(entries) && entries.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string'))) {
        const visibleKeys = new Set(params.keys())
        for (const [key, value] of entries) if (!visibleKeys.has(key)) params.append(key, value)
      }
    } catch { /* A damaged fragment cannot replace ordinary query parameters. */ }
  }
  cache = { search, hash, params }
  return params
}

export function workspaceHref(path: string, params: URLSearchParams, anchor = '') {
  const search = params.toString()
  if (!search) return path + anchor
  const targetLength = path.length + 1 + search.length
  if (targetLength <= requestTargetBudget) return path + '?' + search + anchor

  // Prefer retaining ordinary navigation coordinates, such as the tab or the
  // open record, in the query. Move entire keys, including repeated entries.
  const sizes = new Map<string, number>()
  for (const [key, value] of params) {
    const size = new URLSearchParams([[key, value]]).toString().length + 1
    sizes.set(key, (sizes.get(key) ?? 0) + size)
  }
  const moved = new Set<string>()
  let remaining = targetLength
  for (const [key, size] of [...sizes].sort((a, b) => b[1] - a[1])) {
    moved.add(key)
    remaining -= size
    if (remaining <= requestTargetBudget) break
  }
  const query = new URLSearchParams(), entries: [string, string][] = []
  for (const [key, value] of params) {
    if (moved.has(key)) entries.push([key, value])
    else query.append(key, value)
  }
  return path + (query.size ? '?' + query : '') + fragmentPrefix + encodeEntries(entries) + (anchor ? '.' + anchor.slice(1) : '')
}

// Existing business guards compare URL.searchParams and URL.hash. Give them
// the same logical values regardless of which part travelled in the fragment.
export function workspaceGuardUrl(href: string, origin: string) {
  const url = new URL(href, origin)
  if (url.hash.startsWith(fragmentPrefix)) {
    url.search = workspaceParams(url).toString()
    url.hash = workspaceAnchor(url.hash)
  }
  return url
}
