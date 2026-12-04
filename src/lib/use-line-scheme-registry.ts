import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getLineSchemes } from '@/server/line-schemes-api'
import { SCHEME_FILTER_FIELDS, type SchemeFilters, type SchemeRegistrySort } from './line-schemes'
import { useWorkspaceNavigation } from './workspace-navigation'

export function useLineSchemeRegistry() {
  const { params, update } = useWorkspaceNavigation(['schemePage', 'schemeFilters', 'lineId', 'schemeView'])
  const requestedPage = Number(params.get('schemePage'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 0
  const encodedFilters = params.get('schemeFilters')
  const filters = useMemo<SchemeFilters>(() => {
    try {
      const values = JSON.parse(encodedFilters ?? '{}')
      return Object.fromEntries(SCHEME_FILTER_FIELDS.flatMap(field => Array.isArray(values?.[field]) && values[field].every((value: unknown) => typeof value === 'string') && values[field].length ? [[field, values[field]]] : []))
    } catch { return {} }
  }, [encodedFilters])
  const [sort, setSort] = useState<SchemeRegistrySort>()
  const query = useQuery({ queryKey: ['line-schemes', page, filters, sort], queryFn: ({ signal }) => getLineSchemes({ data: { page, filters, sort }, signal }), refetchOnWindowFocus: false, retry: false })
  return { params, update, page, filters, setSort, query }
}
