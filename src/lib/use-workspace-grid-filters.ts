import { useLayoutEffect, useRef } from 'react'
import type { FilterChangedEvent, GridApi } from 'ag-grid-community'
import { useWorkspaceQueryValue, useWorkspaceUpdate } from './workspace-navigation'

/** Only committed column selections belong to the address. AG also emits
 * filterChanged during data refresh and while restoring its own model. */
export function useWorkspaceGridFilters<T>(api: GridApi<T> | null, key: string, ready = true, kind: 'set' | 'values' = 'set') {
  const encoded = useWorkspaceQueryValue(key)
  const update = useWorkspaceUpdate()
  const last = useRef<{ api: GridApi<T>; encoded: string | null } | null>(null)
  useLayoutEffect(() => {
    if (!api || api.isDestroyed() || !ready) return
    if (last.current?.api !== api || last.current.encoded !== encoded) {
      const previous = last.current
      last.current = { api, encoded: encoded ?? null }
      if (encoded || previous?.api === api && previous.encoded) {
        const model: ReturnType<typeof api.getFilterModel> = {}
        try {
          const values = JSON.parse(encoded ?? '{}')
          for (const [column, value] of Object.entries(values)) {
            const filter = value as { filterType?: string; values?: unknown[] } | null
            if (!api.getColumn(column)?.isFilterAllowed() || !Array.isArray(filter?.values)) continue
            if (kind === 'values' && filter.values.every(v => typeof v === 'string')) model[column] = { values: filter.values }
            if (kind === 'set' && filter.filterType === 'set' && filter.values.every(v => typeof v === 'string' || v === null)) model[column] = { filterType: 'set', values: filter.values }
          }
        } catch { /* Invalid filter parameters open the ordinary table. */ }
        if (JSON.stringify(api.getFilterModel()) !== JSON.stringify(model)) api.setFilterModel(model)
      }
    }
    const onFilter = (event: FilterChangedEvent<T>) => {
      if (event.source !== 'columnFilter' || event.afterDataChange) return
      const model = api.getFilterModel()
      const value = Object.keys(model).length ? JSON.stringify(model) : null
      if (value === (encoded ?? null)) return
      last.current = { api, encoded: value }
      update({ [key]: value, metric: null })
    }
    api.addEventListener('filterChanged', onFilter)
    return () => { if (!api.isDestroyed()) api.removeEventListener('filterChanged', onFilter) }
  }, [api, ready, key, encoded, update, kind])
}
