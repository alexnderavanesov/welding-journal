import { CellSelectionModule, ClipboardModule } from 'ag-grid-enterprise'
import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Clock3, RotateCcw, RefreshCw } from 'lucide-react'
import type { ColDef, ICellRendererParams } from 'ag-grid-community'
import { activityActionLabel } from '@/lib/activity-labels'
import { ActivityDetails } from './activity-details'
import { AccessDialog } from './access-dialog'
import { ReadOnlyGrid } from './read-only-grid'
import { Button } from './ui/button'
import { FieldHelp } from './field-help'
import { useAccess } from '@/lib/security-context'
import { listActivityHistory } from '@/server/activity-api'
import { ACTIVITY_SERVER_FILTER, ActivityFilterContext, type ActivityFilterField } from './activity-column-filter'
import type { HistoryRequest } from '@/server/activity-history'

const formatTime = (time: string | Date) => new Date(time).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })
type ActivityRow = Awaited<ReturnType<typeof listActivityHistory>>['rows'][number]
const MODULES = [CellSelectionModule, ClipboardModule]
const EMPTY_ROWS: ActivityRow[] = []
const DEFAULT_COLUMN: ColDef<ActivityRow> = { sortable: false, filter: false, resizable: true, suppressHeaderMenuButton: true, minWidth: 160 }
const rowId = ({ data }: { data: ActivityRow }) => data.id
function readDate(value: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? value : undefined
}
export function ActivityPanel({ embedded = false }: { embedded?: boolean }) {
  const { can } = useAccess()
  const { params, update } = useWorkspaceNavigation()
  const id = Number(params.get('jointId'))
  const jointId = Number.isSafeInteger(id) && id > 0 ? id : undefined
  const filters: HistoryRequest = { jointId, from: readDate(params.get('from')), until: readDate(params.get('until')),
    actorId: params.get('actorId') ?? undefined, action: params.get('action') ?? undefined }
  const criteria = JSON.stringify(filters)
  const [previousCriteria, setPreviousCriteria] = useState(criteria)
  const operation = params.get('operation')
  const setOpened = (row: ActivityRow | null) => update({ operation: row?.id ?? null })
  const [snapshot, setSnapshot] = useState(() => new Date().toISOString())
  const [cursors, setCursors] = useState<Array<HistoryRequest['cursor']>>([undefined]), [page, setPage] = useState(0)
  if (criteria !== previousCriteria) {
    setPreviousCriteria(criteria)
    setCursors([undefined])
    setPage(0)
    setSnapshot(new Date().toISOString())
  }
  const allowed = can(jointId ? 'history.joint' : 'history.view')
  const history = useQuery({ queryKey: ['activity', filters, snapshot, cursors[page]], enabled: allowed, queryFn: () => listActivityHistory({ data: { ...filters, until: filters.until ?? snapshot, cursor: cursors[page] } }) })
  const opened = operation ? history.data?.rows.find(row => row.id === operation) : undefined
  const columns = useMemo<ColDef<ActivityRow>[]>(() => [
    { field: 'createdAt', filter: ACTIVITY_SERVER_FILTER, filterParams: { buttons: [] }, headerName: 'Дата и время · МСК', width: 205, valueFormatter: ({ value }) => formatTime(value) },
    { field: 'actorName', filter: ACTIVITY_SERVER_FILTER, filterParams: { buttons: [] }, headerName: 'Автор', flex: 1, minWidth: 220, cellClass: 'font-medium' },
    { field: 'action', filter: ACTIVITY_SERVER_FILTER, filterParams: { buttons: [] }, headerName: 'Действие', flex: 1.4, minWidth: 260, valueGetter: ({ data }) => data ? [activityActionLabel(data.action, data.area), data.schemeLabel].filter(Boolean).join(' · ') : '', tooltipValueGetter: ({ value }) => value },
    { colId: 'details', headerName: 'Подробности', width: 145, minWidth: 145, resizable: false,
      cellRenderer: ({ data }: ICellRendererParams<ActivityRow>) => data ? <Button variant="ghost" size="sm" onClick={() => setOpened(data)}>Подробности</Button> : null },
  ], [update])
  function changeFilters(_field: ActivityFilterField, value: Partial<HistoryRequest>) {
    const changed = Object.fromEntries(Object.entries(value).map(([key, item]) => [key, item ? String(item) : null]))
    update({ ...changed, operation: null })
  }
  function refresh(reset = false) {
    if (reset) {
      update({ from: null, until: null, actorId: null, action: null, operation: null })
      return
    }
    setSnapshot(new Date().toISOString()); setPage(0); setCursors([undefined]); setOpened(null)
  }
  if (!allowed) return <p>Доступ к истории не предоставлен администратором.</p>
  return <section className="activity-panel flex min-h-0 flex-1 flex-col gap-4">
    {!embedded || jointId ? <h2 className="text-lg font-semibold text-slate-900">{jointId ? `История стыка · ID ${jointId}` : 'Журнал действий'}</h2> : null}
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm shadow-slate-200/40">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3 text-xs text-slate-500"><Clock3 className="h-4 w-4" />Сначала новые события · время МСК<FieldHelp label="С какого момента ведётся история">История начинается с включения персонального доступа. Прежним изменениям авторы не назначаются. Поиск и фильтры в заголовках столбцов действуют по всей доступной истории.</FieldHelp><div className="ml-auto flex flex-wrap gap-2">{filters.from || filters.until || filters.actorId || filters.action ? <Button variant="ghost" size="sm" onClick={() => refresh(true)}><RotateCcw className="h-4 w-4" />Сбросить фильтры</Button> : null}<Button variant="ghost" size="sm" disabled={history.isFetching} onClick={() => refresh()}><RefreshCw className="h-4 w-4" />Обновить журнал</Button></div></div>
      {history.error ? <p role="alert" className="p-4 text-sm text-rose-700">{history.error.message} <button type="button" className="underline" onClick={() => void history.refetch()}>Повторить загрузку</button></p> : null}
      <ActivityFilterContext.Provider value={{ filters, change: changeFilters }}>
        <ReadOnlyGrid<ActivityRow> label="Журнал действий" modules={MODULES} cellSelection suppressCutToClipboard suppressClipboardPaste columnFilters enableFilterHandlers rowData={history.data?.rows ?? EMPTY_ROWS} columnDefs={columns} defaultColDef={DEFAULT_COLUMN} getRowId={rowId}
          loading={history.isPending} rowHeight={46} headerHeight={42} onRowDoubleClicked={event => { if (event.data) setOpened(event.data) }}
          onCellKeyDown={event => { if ((event.event as KeyboardEvent)?.key === 'Enter' && event.data && !(event.event?.target instanceof Element && event.event.target.closest('button'))) setOpened(event.data) }} />
      </ActivityFilterContext.Provider>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3">
        <p className="text-xs text-slate-500" role="status">{history.isFetching ? 'Обновление…' : `На странице: ${history.data?.rows.length ?? 0} · до 50 событий`}</p>
        <div className="flex flex-wrap items-center gap-3"><Button variant="outline" size="sm" disabled={page === 0 || history.isFetching} onClick={() => { setPage(page - 1); setOpened(null) }}>Назад</Button><span className="text-sm text-slate-600">Страница {page + 1}</span><Button variant="outline" size="sm" disabled={!history.data?.nextCursor || history.isFetching} onClick={() => { setCursors(previous => [...previous.slice(0, page + 1), history.data!.nextCursor!]); setSnapshot(history.data!.until); setPage(page + 1); setOpened(null) }}>Далее</Button></div>
      </div>
    </div>
    {operation ? <AccessDialog title={opened ? activityActionLabel(opened.action, opened.area) : 'Подробности операции'} description={opened ? `${formatTime(opened.createdAt)} МСК · ${opened.actorName}` : undefined} maxWidthClassName="max-w-4xl" onClose={() => setOpened(null)} footer={<Button variant="outline" onClick={() => setOpened(null)}>Закрыть</Button>}><ActivityDetails key={operation} operationId={operation} jointId={jointId} /></AccessDialog> : null}
  </section>
}
