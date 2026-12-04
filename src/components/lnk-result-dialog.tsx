import { useWorkflowDraftNavigation } from '@/lib/use-workflow-draft-navigation'
import { useWorkspaceParam } from '@/lib/workspace-navigation'
import { collectResultRequestSources } from '@/lib/result-request-sources'
import { useResultRequestSources } from '@/components/use-result-request-sources'
import { getLnkResultMethodRequestOptions } from '@/lib/lnk-result-derived-utils'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { DialogContextMenuLayer, type DialogContextMenuLayerHandle } from '@/components/dialog-context-menu-layer'
import {
  LNK_RESULT_ROW_GRID_CLASS,
} from '@/components/lnk-dialog-layout'
import { WorkflowDialogShell } from '@/components/workflow-dialog-shell'
import { LnkControlStageSwitch } from '@/components/lnk-control-stage-switch'
import { DialogRowPagination } from '@/components/dialog-row-pagination'
import { DialogVirtualizedRows } from '@/components/dialog-virtualized-rows'
import { DocumentWorkspaceTabs, type DocumentWorkspaceTab } from '@/components/document-workspace-tabs'
import { DocumentSpecialistsPanel } from '@/components/document-specialists-panel'
import { LnkResultConclusionsPanel } from '@/components/lnk-result-conclusions-panel'
import { SystemDocumentSplitControl } from '@/components/system-document-split-control'
import { LnkResultRow } from '@/components/lnk-result-row'
import { getLnkSelectionResultRestrictionReason } from '@/components/lnk-result-selection-restrictions'
import { LnkResultSettings } from '@/components/lnk-result-settings'
import { RequestRowsPanel } from '@/components/request-rows-panel'
import { ResultDialogFooter } from '@/components/result-dialog-footer'
import { ResultDialogHeader } from '@/components/result-dialog-header'
import { SelectedRowsViewToggle, type SelectedRowsViewMode } from '@/components/selected-rows-view-toggle'
import { Button } from '@/components/ui/button'
import {
  buildDialogRowContextMenu,
  buildDocumentGroupContextMenu,
  getDialogMenuPoint,
} from '@/lib/dialog-context-menu-items'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getEffectiveLnkResultDraftValue, hasNonEmptyLnkResultDraftRows } from '@/lib/lnk-result-draft'
import { getLnkMethodByRequestKey } from '@/lib/lnk-status'
import { useSystemIndexSettings } from '@/lib/system-index-settings'
import { LNK_METHODS, LNK_RESULT_OPTIONS } from '@/lib/report-config'
import type { LnkResultDraftState } from '@/lib/report-draft-state'
import type { RequestNamingState } from '@/lib/request-naming-state'
import type { SaveCheckSettings } from '@/lib/save-check-settings'
import type { SystemDocumentCreationGroup, SystemDocumentCreationPlan } from '@/lib/system-document-creation-plan'
import { pinInitiallySelectedRows } from '@/lib/report-row-utils'
import { canSelectLnkResultRow, filterLnkResultRows } from '@/lib/report-modal-rows'
import { usePagePagination } from '@/lib/use-page-pagination'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'
import type { WeldFieldKey } from '@/lib/weld-fields'
import type { LnkControlStage } from '@/lib/lnk-control-stage'
import type { WorkflowRootCauseAction } from '@/lib/workflow-root-cause-actions'
import type { ControlProcessSettings } from '@/lib/control-process-settings'
import {
  createRequestDocumentIdentity,
  type RequestDocumentIdentity,
} from '@/lib/request-document-identity'
import { WORKFLOW_CANDIDATE_PAGE_SIZE } from '@/server/weld-contracts'

type LnkResultMethod = (typeof LNK_METHODS)[number]
export type LnkResultDialogProps = {
  elevated?: boolean
  embedded?: boolean
  draft: LnkResultDraftState
  selectedMethods: LnkResultMethod[]
  selectedRows: WeldRow[]
  visibleRows: WeldRow[]
  requestRows: WeldRow[]
  availableRequestOptions: RequestDocumentIdentity[]
  systemDocumentCreationPlan: SystemDocumentCreationPlan | null
  saveCheckSettings: SaveCheckSettings
  controlProcessSettings: ControlProcessSettings
  saveBlockReason: string | null
  rootCauseActions?: WorkflowRootCauseAction[]
  onRunRootCauseAction?: (action: WorkflowRootCauseAction) => void
  isSaveDisabled: boolean
  isSaving?: boolean
  saveError?: string | null
  onRetryRows?: () => void
  contextReady: boolean
  canBulkToggleRows: boolean
  areAllFilteredRowsSelected: boolean
  onClose: () => void
  onOpenManager: () => void
  onMethodChange: (methodKey: WeldFieldKey | '') => void
  onControlDateChange: (controlDate: string) => void
  onDefaultResultChange: (result: string) => void
  onConclusionNamingChange: (conclusionNaming: RequestNamingState) => void
  onClearSelection: () => void
  onSetSelectedRows: (rowIds: number[]) => void
  onToggleAllRows: () => void
  onSearchChange: (search: string) => void
  onRequestChange: (request: RequestDocumentIdentity | null) => void
  onToggleRow: (rowId: number) => void
  onSetRowResult: (rowId: number, result: string) => void
  onSetRowsResult: (rowIds: number[], result: string) => void
  onOpenJournalRows: (rows: readonly WeldRow[], sourceLabel: string) => void
  onOpenPstoHistory?: (row: WeldRow) => void
  onStageChange?: (stage: LnkControlStage, selectedRowIds: number[]) => void
  onSetLayeredControl: (rowId: number, assigned: boolean) => void
  onSave: () => void
}

export function LnkResultDialog({
  elevated = false,
  embedded = false,
  draft,
  selectedMethods,
  selectedRows,
  visibleRows,
  requestRows,
  availableRequestOptions,
  systemDocumentCreationPlan,
  saveCheckSettings,
  controlProcessSettings,
  saveBlockReason,
  rootCauseActions = [],
  onRunRootCauseAction,
  isSaveDisabled,
  isSaving = false,
  saveError,
  onRetryRows,
  contextReady,
  canBulkToggleRows,
  areAllFilteredRowsSelected,
  onClose,
  onOpenManager,
  onMethodChange,
  onControlDateChange,
  onDefaultResultChange,
  onConclusionNamingChange,
  onClearSelection,
  onSetSelectedRows,
  onToggleAllRows,
  onSearchChange,
  onRequestChange,
  onToggleRow,
  onSetRowResult,
  onSetRowsResult,
  onOpenJournalRows,
  onOpenPstoHistory,
  onStageChange,
  onSave,
  onSetLayeredControl,
}: LnkResultDialogProps) {
  const contextMenuRef = useRef<DialogContextMenuLayerHandle>(null)
  const systemIndexSettings = useSystemIndexSettings()
  const controlDateInputRef = useRef<HTMLInputElement>(null)
  const [initiallySelectedIds] = useState(() => new Set(draft.rowIds))
  const [rowsViewMode, setRowsViewMode] = useState<SelectedRowsViewMode>('all')
  const [workspaceTab, setWorkspaceTab] = useWorkspaceParam<DocumentWorkspaceTab>('workTab',
    draft.methodKey && systemDocumentCreationPlan ? ['joints','documents','specialists'] : ['joints'], 'joints')
  const [selectedRowsSearch, setSelectedRowsSearch] = useState('')
  const stableOnToggleRow = useStableEventCallback(onToggleRow)
  const stableOnSetRowResult = useStableEventCallback(onSetRowResult)
  const stableOnSetLayeredControl = useStableEventCallback(onSetLayeredControl)
  const orderedVisibleRows = useMemo(
    () => pinInitiallySelectedRows(visibleRows, draft.rowIds, initiallySelectedIds),
    [draft.rowIds, initiallySelectedIds, visibleRows],
  )
  const requestSourceGroups = useMemo(() => collectResultRequestSources(selectedRows, (rows: WeldRow[]) => getLnkResultMethodRequestOptions(rows, [], draft.methodKey)), [selectedRows, draft.methodKey])
  const requestSources = useResultRequestSources(selectedRows, requestSourceGroups, () => { setRowsViewMode('selected'); setSelectedRowsSearch(''); setWorkspaceTab('joints') })
  const filteredSelectedRows = useMemo(
    () => filterLnkResultRows(requestSources.rows, selectedRowsSearch, draft.methodKey),
    [draft.methodKey, requestSources.rows, selectedRowsSearch],
  )
  useEffect(() => {
    if (draft.rowIds.size === 0 && rowsViewMode === 'selected') setRowsViewMode('all')
  }, [draft.rowIds.size, rowsViewMode])
  const selectedRequests = getLnkResultMethodRequestOptions(selectedRows, [], draft.methodKey)
  const displayedRows = rowsViewMode === 'selected' ? filteredSelectedRows : orderedVisibleRows
  const displayedSearch = rowsViewMode === 'selected' ? selectedRowsSearch : draft.search
  const paginationResetKeys = useMemo(
    () => [requestSources.sourceProps.activeKey, displayedSearch, rowsViewMode, draft.requestName, draft.requestDate, draft.methodKey],
    [requestSources.sourceProps.activeKey, displayedSearch, draft.methodKey, draft.requestDate, draft.requestName, rowsViewMode],
  )
  const rowsPagination = usePagePagination({
    items: displayedRows,
    defaultPageSize: 50,
    resetKeys: paginationResetKeys,
  })
  const rowsViewportResetKey = `${rowsPagination.page}:${rowsPagination.pageSize}:${displayedSearch}:${rowsViewMode}:${draft.requestName}:${draft.requestDate}:${draft.methodKey}`
  const selectedRequest = createRequestDocumentIdentity(draft.requestName, draft.requestDate)
  const canOpenConclusions = Boolean(draft.methodKey && systemDocumentCreationPlan)
  const conclusionCount = systemDocumentCreationPlan?.groups.length ?? 0
  const hasNonEmptyRows = hasNonEmptyLnkResultDraftRows(selectedRows, draft)
  const selectedRowsViewToggle = (
    <SelectedRowsViewToggle
      mode={rowsViewMode}
      selectedCount={draft.rowIds.size}
      onChange={mode => { requestSources.clear(); setRowsViewMode(mode) }}
    />
  )
  const rowsAction = rowsViewMode === 'selected' ? (
    <Button variant="outline" size="sm" onClick={onClearSelection}>
      Снять весь выбор
    </Button>
  ) : (
    <Button variant="outline" size="sm" onClick={onToggleAllRows} disabled={!canBulkToggleRows}>
      {!contextReady
        ? 'Выберите метод'
        : !canBulkToggleRows
          ? 'Сузьте поиск'
          : areAllFilteredRowsSelected
            ? 'Снять все'
            : 'Выбрать все доступные'}
    </Button>
  )
  const selectableRequestRows = useMemo(
    () => requestRows.filter((row) => canSelectLnkResultRow(row, draft.requestName, draft.methodKey, draft.requestDate)),
    [draft.methodKey, draft.requestDate, draft.requestName, requestRows],
  )
  const openRowContextMenu = useStableEventCallback((event: MouseEvent<HTMLElement>, row: WeldRow) => {
    const point = getDialogMenuPoint(event)
    const isRowSelectable = (candidate: WeldRow) => canSelectLnkResultRow(
      candidate,
      '',
      draft.methodKey,
      undefined,
      controlProcessSettings,
    )
    contextMenuRef.current?.open(buildDialogRowContextMenu({
      ...point,
      row,
      selectedRows,
      selectedIds: draft.rowIds,
      selectableRows: selectableRequestRows,
      isRowSelectable,
      sourceLabel: 'результата ЛНК',
      relatedSelection: draft.requestName
        ? { label: 'Выбрать доступные по этой заявке', rows: selectableRequestRows }
        : undefined,
      resultAssignment: {
        values: LNK_RESULT_OPTIONS,
        getDisabledReason: (value, rows) => getLnkSelectionResultRestrictionReason(
          rows, [getLnkMethodByRequestKey(draft.methodKey)?.code ?? ''], value, {
            systemIndexSettings,
            pvkGoodOnly: controlProcessSettings.pvkGoodOnly,
            layeredControlRowIds: draft.layeredControlRowIds,
          },
        ) ?? null,
        onAssign: (rows, value) => onSetRowsResult(rows.map((item) => item.id), value),
      },
      onSetSelectedRows,
      onShowSelectedRows: () => setRowsViewMode('selected'),
      onClearSelection,
      onOpenJournalRows,
      onOpenPstoHistory,
    }))
  })
  const openGroupContextMenu = useStableEventCallback((event: MouseEvent<HTMLElement>, group: SystemDocumentCreationGroup) => {
    if (!systemDocumentCreationPlan) return
    const point = getDialogMenuPoint(event)
    contextMenuRef.current?.open(buildDocumentGroupContextMenu({
      ...point,
      group,
      allRows: selectedRows,
      sourceLabel: 'результата ЛНК',
      onOpenJournalRows,
    }))
  })
  const runRootCauseAction = (action: WorkflowRootCauseAction) => {
    const target = action.target
    const editsCurrentDraft = target.kind === 'lnk-control' &&
      target.stage === 'primary' &&
      target.documentPart === 'conclusion' &&
      target.focus === 'date' &&
      LNK_METHODS.some((method) =>
        method.code === target.methodCode && method.requestKey === draft.methodKey,
      ) &&
      draft.rowIds.has(target.rowId) &&
      target.documentDate === draft.controlDate
    if (editsCurrentDraft) {
      controlDateInputRef.current?.focus()
      return
    }
    onRunRootCauseAction?.(action)
  }

  const hasRowEdits = draft.layeredControlRowIds.size > 0 || Object.keys(draft.rowResults).length > 0
  const canChangeStage = useWorkflowDraftNavigation(draft.controlDate, draft.conclusionNaming, draft.result, hasRowEdits, isSaving)
  const content = (
    <>
      <ResultDialogHeader
          sources={requestSources.sourceProps}
        title="Внесение результатов ЛНК"
        requestName={selectedRequests[0]?.name ?? ''}
        requestCount={selectedRequests.length}
        selectedCount={draft.rowIds.size}
        managerDisabled={false}
        onOpenManager={onOpenManager}
        onClose={onClose}
        stageControl={onStageChange ? (
          <LnkControlStageSwitch
            value="primary"
            disabled={isSaving}
            onChange={(stage) => { if (canChangeStage()) onStageChange(stage, [...draft.rowIds]) }}
          />
        ) : undefined}
      />

      <LnkResultSettings
        draft={draft}
        selectedMethods={selectedMethods}
        selectedRows={selectedRows}
        requestKey={selectedRequest?.key ?? ''}
        requestOptions={availableRequestOptions}
        saveCheckSettings={saveCheckSettings}
        controlDateInputRef={controlDateInputRef}
        onMethodChange={onMethodChange}
        onControlDateChange={onControlDateChange}
        onDefaultResultChange={onDefaultResultChange}
        onRequestChange={onRequestChange}
      />

      <DocumentWorkspaceTabs
        activeTab={workspaceTab}
        specialists={true}
        ariaLabel="Разделы результата ЛНК"
        controls={<SystemDocumentSplitControl plan={systemDocumentCreationPlan} naming={draft.conclusionNaming} onChange={onConclusionNamingChange} />}
        documentsLabel="Заключения и имена"
        documentsCount={conclusionCount}
        documentsDisabled={!canOpenConclusions}
        documentsHaveError={Boolean(systemDocumentCreationPlan?.error)}
        onChange={setWorkspaceTab}
      />

      {workspaceTab === 'specialists' && systemDocumentCreationPlan ? <DocumentSpecialistsPanel plan={systemDocumentCreationPlan} naming={draft.conclusionNaming} onChange={onConclusionNamingChange} disabled={isSaving} /> : workspaceTab === 'documents' && systemDocumentCreationPlan ? (
        <LnkResultConclusionsPanel
          plan={systemDocumentCreationPlan}
          naming={draft.conclusionNaming}
          disabled={!hasNonEmptyRows}
          onNamingChange={onConclusionNamingChange}
          onOpenGroupContextMenu={openGroupContextMenu}
        />
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden px-5 py-3">
          <RequestRowsPanel
            title="Стыки"
            description={rowsViewMode === 'all' && visibleRows.length >= WORKFLOW_CANDIDATE_PAGE_SIZE
              ? `Показаны первые ${WORKFLOW_CANDIDATE_PAGE_SIZE} подходящих стыков. Уточните поиск, чтобы найти остальные.`
              : ''}
            viewToggle={selectedRowsViewToggle}
            action={rowsAction}
            searchValue={displayedSearch}
            searchPlaceholder={rowsViewMode === 'selected' ? 'Поиск среди выбранных стыков' : 'Проект, шифр, линия, спул или стык'}
            filteredCount={rowsViewMode === 'selected' ? filteredSelectedRows.length : visibleRows.length}
            availableCount={rowsViewMode === 'selected' ? draft.rowIds.size : selectableRequestRows.length}
            statsLabel={rowsViewMode === 'selected' ? <>Найдено: {filteredSelectedRows.length} · Выбрано: {draft.rowIds.size}</> : undefined}
            isEmpty={displayedRows.length === 0}
            emptyMessage={rowsViewMode === 'selected'
              ? draft.rowIds.size === 0
                ? 'Выбранных стыков пока нет.'
                : 'Среди выбранных стыков ничего не найдено.'
              : draft.search
                ? 'По фильтру ничего не найдено.'
                : 'По выбранному методу нет стыков для добавления результата.'}
            onSearchChange={rowsViewMode === 'selected' ? setSelectedRowsSearch : onSearchChange}
          >
            <div className={`grid shrink-0 ${LNK_RESULT_ROW_GRID_CLASS} gap-3 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-500`}>
              <span />
              <span>Стык</span>
              <span>Заявки и заключения</span>
              <span>Результат</span>
              <span />
            </div>
            <DialogVirtualizedRows
              key={rowsViewportResetKey}
              items={rowsPagination.pageItems}
              estimateRowHeight={draft.methodKey === 'pvkRequest' ? 124 : 92}
              getItemKey={(row) => row.id}
              renderItem={(row) => (
                <LnkResultRow
                  row={row}
                  controlProcessSettings={controlProcessSettings}
                  requestName=""
                  requestDate=""
                  methodKey={draft.methodKey}
                  selected={draft.rowIds.has(row.id)}
                  rowResult={getEffectiveLnkResultDraftValue(row.id, draft)}
                  layeredControlSelected={draft.layeredControlRowIds.has(row.id)}
                  onToggleRow={stableOnToggleRow}
                  onSetRowResult={stableOnSetRowResult}
                  onSetLayeredControl={stableOnSetLayeredControl}
                  onOpenContextMenu={openRowContextMenu}
                />
              )}
              footer={(
                <DialogRowPagination
                  totalCount={rowsPagination.totalCount}
                  firstItemNumber={rowsPagination.firstItemNumber}
                  lastItemNumber={rowsPagination.lastItemNumber}
                  page={rowsPagination.page}
                  pageCount={rowsPagination.pageCount}
                  pageSize={rowsPagination.pageSize}
                  onPreviousPage={rowsPagination.goToPreviousPage}
                  onNextPage={rowsPagination.goToNextPage}
                  onPageSizeChange={rowsPagination.setPageSize}
                />
              )}
            />
          </RequestRowsPanel>
        </div>
      )}

      {systemDocumentCreationPlan?.familySummary && (
        <p role="status" className="shrink-0 px-5 py-2 text-sm font-medium text-slate-800">{systemDocumentCreationPlan.familySummary}</p>
      )}
      <ResultDialogFooter
        submitLabel={systemDocumentCreationPlan?.batchSubmitLabel}
        saveBlockReason={saveBlockReason}
        blockReasonActions={onRetryRows
          ? [{ key: 'retry-rows', label: 'Повторить загрузку стыков', onAction: onRetryRows }]
          : rootCauseActions.map((action) => ({
              key: action.key,
              label: action.label,
              onAction: () => runRootCauseAction(action),
            }))}
        isSaveDisabled={isSaveDisabled}
        isSaving={isSaving}
        saveError={saveError}
        saveBlockReasonVariant="danger"
        blockReasonActionLabel={systemDocumentCreationPlan?.error && workspaceTab !== 'documents' ? 'Открыть заключения и имена' : undefined}
        onBlockReasonAction={systemDocumentCreationPlan?.error && workspaceTab !== 'documents' ? () => setWorkspaceTab('documents') : undefined}
        onClose={onClose}
        onSave={onSave}
      />
      <DialogContextMenuLayer ref={contextMenuRef} />
    </>
  )
  return embedded ? content : <WorkflowDialogShell elevated={elevated}>{content}</WorkflowDialogShell>
}
