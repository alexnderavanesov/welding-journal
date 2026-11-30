import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useWorkflowFormGuard } from '@/lib/use-workflow-draft-navigation'
import { Check } from 'lucide-react'

import { DialogCloseFooter } from '@/components/dialog-close-footer'
import { DialogEmptyState } from '@/components/dialog-empty-state'
import { DialogHeader } from '@/components/dialog-header'
import { DialogVirtualizedRows } from '@/components/dialog-virtualized-rows'
import { LargeDialogShell } from '@/components/large-dialog-shell'
import { LnkOfficialitySettings } from '@/components/lnk-officiality-settings'
import { LnkOfficialityRow } from '@/components/lnk-officiality-row'
import { ManagerRowJointHeading } from '@/components/manager-row-joint-heading'
import { PaginationBar } from '@/components/pagination-bar'
import { RequestRowsSearch } from '@/components/request-rows-search'
import { Button } from '@/components/ui/button'
import type { LnkOfficialityDraftState } from '@/lib/report-draft-state'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getJointStatusBadgeClass, getJointStatusLabel } from '@/lib/lnk-status'
import type { LnkOfficialityCounters } from '@/lib/lnk-officiality-derived-utils'
import { usePagination } from '@/lib/use-pagination'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'
import { WORKFLOW_CANDIDATE_PAGE_SIZE } from '@/server/weld-contracts'

export type LnkOfficialityDialogProps = {
  draft: LnkOfficialityDraftState
  filteredRows: WeldRow[]
  selectedRows: WeldRow[]
  counters: LnkOfficialityCounters
  saveBlockReason: string | null
  isSaveDisabled: boolean
  isSaving?: boolean
  onClose: () => void
  onSave: () => void
  onDraftChange: Dispatch<SetStateAction<LnkOfficialityDraftState>>
  onToggleRow: (rowId: number) => void
  onSetVisibleRowsSelected: (selected: boolean) => void
}

export function LnkOfficialityDialog({
  draft,
  filteredRows,
  selectedRows,
  counters,
  saveBlockReason,
  isSaveDisabled,
  isSaving = false,
  onClose,
  onSave,
  onDraftChange,
  onToggleRow,
  onSetVisibleRowsSelected,
}: LnkOfficialityDialogProps) {
  const [showSelectedPreview, setShowSelectedPreview] = useState(false)
  const original = useRef(draft)
  const selectionChanged = useMemo(() => original.current.rowIds.size !== draft.rowIds.size ||
    [...draft.rowIds].some(id => !original.current.rowIds.has(id)), [draft.rowIds])
  useWorkflowFormGuard(selectionChanged || original.current.officiality !== draft.officiality, isSaving)
  const stableOnToggleRow = useStableEventCallback(onToggleRow)
  const paginationResetKeys = useMemo(() => [draft.search, filteredRows], [draft.search, filteredRows])
  const rowsPagination = usePagination({
    items: filteredRows,
    defaultPageSize: 100,
    resetKeys: paginationResetKeys,
  })

  return (
    <LargeDialogShell
      maxWidthClassName="max-w-[1180px]"
      maxHeightClassName="h-[86vh]"
      overlayClassName="z-[90] bg-slate-950/25"
      panelShadowClassName="shadow-slate-950/10"
    >
      <DialogHeader title="Официальность стыков" subtitle={`Выбрано: ${draft.rowIds.size}`} onClose={onClose} />

      <div data-officiality-workspace className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-6 py-5 lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
        <section aria-label="Параметры официальности" className="shrink-0 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain lg:pr-1">
          <LnkOfficialitySettings
            officiality={draft.officiality}
            selectedRows={selectedRows}
            counters={counters}
            onOfficialityChange={(officiality) => onDraftChange((current) => ({ ...current, officiality }))}
          />
        </section>

        <section aria-label="Стыки для изменения официальности" className="flex h-[560px] min-h-0 min-w-0 shrink-0 flex-col lg:h-auto">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Стыки</h3>
              <p className="text-xs text-muted-foreground">Поиск по проекту, шифру, линии, спулу или номеру стыка.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => onSetVisibleRowsSelected(true)} disabled={filteredRows.length === 0}>
                Выбрать найденные
              </Button>
              <Button type="button" variant="outline" onClick={() => onSetVisibleRowsSelected(false)} disabled={draft.rowIds.size === 0}>
                Снять выбор
              </Button>
            </div>
          </div>

          <div className="mb-3">
            <RequestRowsSearch
              value={draft.search}
              placeholder="Проект, шифр, линия, спул или стык"
              filteredCount={filteredRows.length}
              availableCount={filteredRows.length}
              statsLabel={<>Найдено: {filteredRows.length} · Выбрано: {draft.rowIds.size}</>}
              onChange={(search) => onDraftChange((current) => ({ ...current, search }))}
            />
          </div>

          {filteredRows.length >= WORKFLOW_CANDIDATE_PAGE_SIZE ? (
            <p className="mb-3 text-xs text-muted-foreground">
              Показаны первые {WORKFLOW_CANDIDATE_PAGE_SIZE} подходящих стыков. Уточните поиск, чтобы найти остальные.
            </p>
          ) : null}

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-slate-200">
            {filteredRows.length === 0 ? (
              <DialogEmptyState minHeightClassName="min-h-60">
                По фильтру ничего не найдено.
              </DialogEmptyState>
            ) : (
              <DialogVirtualizedRows
                items={rowsPagination.pageItems}
                estimateRowHeight={96}
                getItemKey={(row) => row.id}
                renderItem={(row) => (
                  <LnkOfficialityRow row={row} selected={draft.rowIds.has(row.id)} onToggle={stableOnToggleRow} />
                )}
                footer={(
                  <div className="shrink-0 p-3">
                    <PaginationBar
                      totalCount={rowsPagination.totalCount}
                      firstItemNumber={rowsPagination.firstItemNumber}
                      lastItemNumber={rowsPagination.lastItemNumber}
                      pageSize={rowsPagination.pageSize}
                      hasMore={rowsPagination.hasMore}
                      onLoadMore={rowsPagination.loadMore}
                      onPageSizeChange={rowsPagination.setPageSize}
                    />
                  </div>
                )}
              />
            )}
          </div>
        </section>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-t border-slate-200/80 bg-white px-6 py-4">
        <div className="text-sm text-slate-500">
          {saveBlockReason ? saveBlockReason : `Будет обновлено стыков: ${selectedRows.length}`}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Отмена
          </Button>
          <Button
            variant="outline"
            onClick={() => setShowSelectedPreview(true)}
            disabled={selectedRows.length === 0}
          >
            {`Предпросмотр (${selectedRows.length})`}
          </Button>
          <Button onClick={onSave} disabled={isSaveDisabled}>
            <Check className="mr-2 h-4 w-4" />
            Сохранить официальность
          </Button>
        </div>
      </div>
      {showSelectedPreview ? (
        <LnkOfficialityPreviewDialog rows={selectedRows} officiality={draft.officiality} onClose={() => setShowSelectedPreview(false)} />
      ) : null}
    </LargeDialogShell>
  )
}

function LnkOfficialityPreviewDialog({
  rows,
  officiality,
  onClose,
}: {
  rows: WeldRow[]
  officiality: LnkOfficialityDraftState['officiality']
  onClose: () => void
}) {
  const officialityLabel = officiality === 'official' ? 'официальный' : 'неофициальный'
  const rowsPagination = usePagination({ items: rows, defaultPageSize: 100, resetKeys: [rows] })

  return (
    <LargeDialogShell onEscape={onClose} ariaLabel="Предпросмотр выбранных стыков"
      maxWidthClassName="max-w-4xl"
      maxHeightClassName="max-h-[86vh]"
      overlayClassName="z-[110] bg-slate-950/30"
    >
      <DialogHeader
        title="Предпросмотр выбранных стыков"
        subtitle={`Будет установлена официальность: ${officialityLabel} · Выбрано: ${rows.length}`}
        onClose={onClose}
        closeLabel="Закрыть предпросмотр"
      />
      <div className="flex min-h-0 flex-1 flex-col p-5">
        {rows.length === 0 ? (
          <DialogEmptyState minHeightClassName="min-h-40">Нет выбранных стыков.</DialogEmptyState>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-slate-200">
            <DialogVirtualizedRows
              items={rowsPagination.pageItems}
              estimateRowHeight={96}
              getItemKey={(row) => row.id}
              renderItem={(row) => (
                <div className="flex items-start justify-between gap-3 bg-white px-4 py-3">
                  <div className="min-w-0">
                    <ManagerRowJointHeading
                      row={row}
                      titleClassName="text-sm font-semibold text-slate-900"
                      metaClassName="mt-1 text-xs text-slate-500"
                    />
                  </div>
                  <div className="flex shrink-0 flex-wrap justify-end gap-2">
                    <span className="rounded border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-800">
                      станет: {officialityLabel}
                    </span>
                    <span className={`rounded border px-2 py-1 text-xs font-semibold ${getJointStatusBadgeClass(row)}`}>
                      {getJointStatusLabel(row)}
                    </span>
                  </div>
                </div>
              )}
              footer={(
                <div className="p-3">
                  <PaginationBar
                    totalCount={rowsPagination.totalCount}
                    firstItemNumber={rowsPagination.firstItemNumber}
                    lastItemNumber={rowsPagination.lastItemNumber}
                    pageSize={rowsPagination.pageSize}
                    hasMore={rowsPagination.hasMore}
                    onLoadMore={rowsPagination.loadMore}
                    onPageSizeChange={rowsPagination.setPageSize}
                  />
                </div>
              )}
            />
          </div>
        )}
      </div>
      <DialogCloseFooter onClose={onClose} />
    </LargeDialogShell>
  )
}
