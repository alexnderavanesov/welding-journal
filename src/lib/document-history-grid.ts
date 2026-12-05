/** View-only registry requests. Document operations still receive explicit document IDs. */
export type DocumentHistoryGridRequest = {
  startRow: number
  endRow: number
  rowGroupCols: string[]
  groupKeys: string[]
  sortModel: Array<{ colId: string; sort: 'asc' | 'desc' }>
  search?: string
  selectedIds?: Array<string | number>
  /** Restore exact selections without loading unrelated registry rows (maximum 10000 IDs). */
  selectionOnly?: boolean
  /** Full membership only: no document cards or composition are transported. */
  idsOnly?: boolean
  /** Pin a read/copy sequence to the same registry contents. */
  revision?: string
  cells?: { columns: string[]; summary?: boolean }
  countRoutes?: string[][]
}

export type DocumentHistoryGroupRow = {
  __group: true
  id: string
  groupKey: string
  groupLabel: string
  childCount: number
  ordinal: number
  selectedCount: number
  [column: string]: string | number | boolean
}

export type DocumentHistoryGridResult<T> = {
  rows: Array<T | DocumentHistoryGroupRow>
  /** Immediate groups or documents at this route, before the block limit. */
  rowCount: number
  /** All documents matching the filters/search, independent of the expanded route. */
  total: number
  matchingSelectedIds?: Array<string | number>
  /** Unavailable in the whole registry, including documents outside the active filters. */
  unavailableSelectedIds?: Array<string | number>
  ids?: Array<string | number>
  selectedCount?: number
  revision?: string
  cells?: Array<Array<string | number>>
  summary?: { count: number; numericCount: number; sum: number; average: number | null }
  counts?: Record<string, number>
}

export const DOCUMENT_HISTORY_GRID_BLOCK_LIMIT = 500

export function isDocumentHistoryId(value: unknown, kind: 'generated' | 'system'): value is string | number {
  if (kind === 'generated') return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647
  if (typeof value !== 'string' || !/^system-document:[1-9]\d*$/.test(value)) return false
  return Number(value.slice('system-document:'.length)) <= 2_147_483_647
}

export function isDocumentHistoryGroupRow(value: unknown): value is DocumentHistoryGroupRow {
  return Boolean(value && typeof value === 'object' && '__group' in value && value.__group === true)
}
