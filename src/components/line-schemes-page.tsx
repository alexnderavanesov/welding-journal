import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import { useMemo, useState, useCallback, useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { ColDef, ICellRendererParams } from 'ag-grid-community'
import { ReadOnlyGrid } from './read-only-grid'
import { Button } from './ui/button'
import { RefreshCw, Archive } from 'lucide-react'
import { SchemeFilterContext, SCHEME_SERVER_FILTER } from './line-scheme-grid-filter'
import './line-schemes-registry.css'
import { useSchemeRegistryHeader } from './line-scheme-registry-header'
import { getLineSchemes } from '@/server/line-schemes-api'
import { SCHEME_FILTER_FIELDS, SCHEME_PAGE_SIZE, schemeFilterLabel, schemeFilterValue, type SchemeLine, type SchemeFilters, type SchemeFilterField, type SchemeRegistrySort } from '@/lib/line-schemes'
import { useDocumentEscapeKey } from '@/lib/use-document-escape-key'
import { prepareSchemeDrawing } from './line-scheme-drawing-load'
import { useAccess } from '@/lib/security-context'
import { LineSchemeWorkspace } from './line-scheme-workspace'

const registryDefaults = { sortable: true, comparator: () => 0, filter: SCHEME_SERVER_FILTER, filterParams: { buttons: [] } }
const rowId = ({ data }: { data: SchemeLine }) => String(data.lineId)
export function SchemePagination({ page, total, onChange, busy = false }: { page: number; total: number; onChange: (page: number) => void; busy?: boolean }) {
  if (page === 0 && total <= SCHEME_PAGE_SIZE) return null
  return <div className="flex items-center justify-between gap-2 py-2 text-xs text-slate-500">
    <Button variant="outline" size="sm" disabled={!page || busy} onClick={() => onChange(page - 1)}>Назад</Button>
    <span>{total ? `${page * SCHEME_PAGE_SIZE + 1}–${Math.min(total, (page + 1) * SCHEME_PAGE_SIZE)} из ${total}` : 'Нет записей'}</span>
    <Button variant="outline" size="sm" disabled={(page + 1) * SCHEME_PAGE_SIZE >= total || busy} onClick={() => onChange(page + 1)}>Далее</Button>
  </div>
}
export function LineSchemesPage({ onOpenJoint }: { onOpenJoint?: (id: number) => void }) {
  const root = useRef<HTMLElement>(null)
  useSchemeRegistryHeader(root)
  const { can } = useAccess()
  const canEdit = can('schemes.edit')
  const { params, update } = useWorkspaceNavigation(['schemePage', 'schemeFilters', 'lineId', 'schemeView'])
  const requestedPage = Number(params.get('schemePage'))
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 0
  const setPage = (value: number) => update({ schemePage: value > 0 ? String(value) : null })
  const clicked = useRef<{ line: SchemeLine; file?: File } | null>(null)
  const lineId = Number(params.get('lineId'))
  const selected = Number.isSafeInteger(lineId) && lineId > 0
  const select = useCallback((line: SchemeLine, mode: 'drawing' | 'files', file?: File) => {
    clicked.current = { line, file }
    update({ lineId: String(line.lineId), schemeView: mode === 'files' ? 'files' : null, revision: null, sheet: null, schemeTab: null, jointQ: null, dimensionQ: null, annotationQ: null, textQ: null, unplaced: null })
  }, [update])
  const fileInput = useRef<HTMLInputElement>(null), uploadLine = useRef<SchemeLine | null>(null)
  const choosePdf = (line: SchemeLine) => { uploadLine.current = line; fileInput.current?.click() }
  const encodedFilters = params.get('schemeFilters')
  const filters = useMemo<SchemeFilters>(() => {
    try {
      const values = JSON.parse(encodedFilters ?? '{}')
      return Object.fromEntries(SCHEME_FILTER_FIELDS.flatMap(field => Array.isArray(values?.[field]) && values[field].every((value: unknown) => typeof value === 'string') && values[field].length ? [[field, values[field]]] : []))
    } catch { return {} }
  }, [encodedFilters])
  const [filterRevision, setFilterRevision] = useState(0)
  const changeFilter = useCallback((field: SchemeFilterField, values: string[]) => {
    const next = { ...filters }
    if (values.length) next[field] = values
    else delete next[field]
    update({ schemeFilters: Object.keys(next).length ? JSON.stringify(next) : null, schemePage: null })
  }, [filters, update])
  const [sort, setSort] = useState<SchemeRegistrySort>()
  const query = useQuery({ queryKey: ['line-schemes', page, filters, sort], queryFn: ({ signal }) => getLineSchemes({ data: { page, filters, sort }, signal }), refetchOnWindowFocus: false, retry: false })
  const filterContext = useMemo(() => ({ filters, change: changeFilter, sourceRevision: filterRevision }), [filters, changeFilter, filterRevision])
  const refresh = () => { void query.refetch(); setFilterRevision(value => value + 1) }
  const hasFilters = Object.keys(filters).length > 0
  const clearFilters = () => update({ schemeFilters: null, schemePage: null })
  useDocumentEscapeKey({ enabled: !selected, hasFilters, onClearFilters: clearFilters })
  const columns = useMemo<ColDef<SchemeLine>[]>(() => [
    { field: 'projectTitle', headerName: 'Проект', flex: 1.1, minWidth: 90 },
    { field: 'subtitleCode', headerName: 'Шифр', flex: .8, minWidth: 100 },
    { field: 'line', headerName: 'Линия', flex: 1, minWidth: 100, cellRenderer: ({ data }: ICellRendererParams<SchemeLine>) => data && <span>{data.line}{data.deleted && <span className="ml-2 text-slate-400">Линия удалена</span>}</span> },
    { field: 'total', headerName: 'Физических стыков', width: 120, cellClass: 'statistics-number' },
    { field: 'welded', headerName: 'Сварено', width: 90, cellClass: 'statistics-number' },
    { field: 'placedCount', headerName: 'На схеме', headerTooltip: 'Количество сохранённых точек на всех листах основного PDF, включая серые. Архивные редакции не учитываются.', width: 90, cellClass: 'statistics-number' },
    { field: 'placedPercent', headerName: '% на схеме', headerTooltip: 'Действующие физические стыки на основном PDF / все действующие физические стыки линии. Аннулированные и исторические точки исключены.', width: 100, cellClass: 'statistics-number', valueFormatter: ({ data }) => data ? schemeFilterLabel('placedPercent', schemeFilterValue(data, 'placedPercent')) : '' },
    { colId: 'pdf', headerName: 'Рабочая документация', flex: 1.5, minWidth: 140, cellRenderer: ({ data }: ICellRendererParams<SchemeLine>) => data && <div className="flex h-full min-w-0 items-center gap-3">{data.fileName ? <button className="truncate text-sky-600 hover:text-sky-700 hover:underline" title={data.fileName} onClick={() => { prepareSchemeDrawing(); select(data, 'drawing') }}>{data.fileName.replace(/\.pdf$/i, '')}</button> : canEdit && !data.deleted ? <button className="text-slate-500 hover:text-slate-700 hover:underline" onClick={() => choosePdf(data)}>Загрузить PDF</button> : <span className="text-slate-400">Нет основного PDF</span>}</div> },
    { colId: 'files', headerName: 'Файлы и архив', headerTooltip: 'Количество всех файлов линии, включая основной PDF и архивные редакции.', width: 135, minWidth: 120, cellRenderer: ({ data }: ICellRendererParams<SchemeLine>) => data && <button className="flex h-full items-center gap-2 text-slate-600 hover:text-sky-700" aria-label={`Файлы и архив: ${data.line}`} onClick={() => select(data, 'files')}><Archive size={14} /><span>Файлы</span><span className="rounded bg-slate-100 px-1.5 text-xs text-slate-500">{data.revisionCount}</span></button> },
  ], [canEdit, select])
  return <section ref={root} className="line-schemes-registry w-full min-w-0 space-y-3" aria-label="Схемы линий">
    <input ref={fileInput} className="hidden" type="file" accept="application/pdf,.pdf" aria-label="Загрузить PDF линии" onChange={event => { const file = event.target.files?.[0], line = uploadLine.current; event.target.value = ''; if (file && line) select(line, 'files', file) }} />
    <div className="flex flex-wrap items-center gap-3">
      {hasFilters && <Button variant="ghost" size="sm" onClick={clearFilters}>Сбросить фильтры ({Object.keys(filters).length})</Button>}
      <span className="mr-auto text-xs text-slate-400" aria-live="polite">Линий: {query.data?.total ?? 0}</span>
      <Button className="gap-2" variant="outline" onClick={refresh} disabled={query.isFetching}><RefreshCw size={15} className={query.isFetching ? 'animate-spin' : undefined} />Обновить список</Button>
    </div>
    {query.error && <p role="alert" className="text-sm text-red-700">{query.error.message}</p>}
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <SchemeFilterContext.Provider value={filterContext}>
        <ReadOnlyGrid<SchemeLine> label="Схемы линий" domLayout="autoHeight" columnFilters enableFilterHandlers defaultColDef={registryDefaults} rowData={query.data?.rows ?? []} columnDefs={columns} getRowId={rowId} loading={query.isPending} suppressMultiSort onSortChanged={event => {
          const state = event.api.getColumnState().find(column => column.sort)
          const field = SCHEME_FILTER_FIELDS.find(key => key === state?.colId)
          setSort(field && state?.sort ? { field, direction: state.sort } : undefined)
          setPage(0)
        }} />
      </SchemeFilterContext.Provider>
      {(page > 0 || (query.data?.total ?? 0) > SCHEME_PAGE_SIZE) && <div className="border-t border-slate-200 px-3"><SchemePagination page={page} total={query.data?.total ?? 0} onChange={next => { setPage(next); window.scrollTo({ top: 0, behavior: 'instant' }) }} busy={query.isFetching} /></div>}
    </div>
    {selected && <LineSchemeWorkspace key={lineId} lineId={lineId}
      line={clicked.current?.line.lineId === lineId ? clicked.current.line : query.data?.rows.find(row => row.lineId === lineId)}
      initialMode={params.get('schemeView') === 'files' ? 'files' : 'drawing'} clicked={clicked.current?.line.lineId === lineId}
      initialFile={clicked.current?.line.lineId === lineId ? clicked.current.file : undefined} onOpened={() => { clicked.current = null }}
      onOpenJoint={onOpenJoint} onChanged={refresh}
      onClose={() => update({ lineId: null, schemeView: null, revision: null, sheet: null, schemeTab: null, jointQ: null, dimensionQ: null, annotationQ: null, textQ: null, unplaced: null, joint: null, jointTab: null, editor: null })} />}
  </section>
}
