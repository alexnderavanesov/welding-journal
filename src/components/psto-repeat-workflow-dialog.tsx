import { useWorkflowDraftNavigation, useWorkflowSelectionChanges } from '@/lib/use-workflow-draft-navigation'
import { useWorkspaceParam } from '@/lib/workspace-navigation'
import { runDocumentSave } from '@/lib/run-document-save'
import { collectResultRequestSources } from '@/lib/result-request-sources'
import { useResultRequestSources } from '@/components/use-result-request-sources'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { DialogContextMenuLayer, type DialogContextMenuLayerHandle } from '@/components/dialog-context-menu-layer'
import { DialogRowPagination } from '@/components/dialog-row-pagination'
import { DialogVirtualizedRows } from '@/components/dialog-virtualized-rows'
import { DocumentWorkspaceTabs, type DocumentWorkspaceTab } from '@/components/document-workspace-tabs'
import { DocumentSpecialistsPanel } from '@/components/document-specialists-panel'
import { WorkflowDialogShell } from '@/components/workflow-dialog-shell'
import { WorkflowSelectionWarning } from '@/components/workflow-selection-warning'
import { useWorkflowSelectionState } from '@/lib/use-workflow-selection-state'
import {
  PstoRepeatWorkflowRow,
  type PstoRepeatWorkflowRowMode,
} from '@/components/psto-repeat-workflow-row'
import { RequestDialogFooter } from '@/components/request-dialog-footer'
import { RequestDialogHeader } from '@/components/request-dialog-header'
import { ResultDialogHeader } from '@/components/result-dialog-header'
import { RequestRowsPanel } from '@/components/request-rows-panel'
import { ResultRequestCombobox } from '@/components/result-request-combobox'
import { SelectedRowsViewToggle, type SelectedRowsViewMode } from '@/components/selected-rows-view-toggle'
import { SystemDocumentNamesPanel } from '@/components/system-document-names-panel'
import { SystemDocumentSplitControl } from '@/components/system-document-split-control'
import { getCreationGroupingCommand } from '@/lib/document-grouping-command'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { formatDateInputValue, getDateInputValidationReason } from '@/lib/date-format'
import {
  buildDialogRowContextMenu,
  buildDocumentGroupContextMenu,
  getDialogMenuPoint,
} from '@/lib/dialog-context-menu-items'
import type { WeldRow } from '@/lib/dispatcher-types'
import {
  buildRepeatPstoRequestCycle,
  buildRepeatPstoResultCycle,
} from '@/lib/psto-repeat-cycle-updates'
import {
  buildPstoRequestRows,
  buildPstoResultRows,
} from '@/lib/psto-report-mutation-updates'
import {
  collectRequestDocumentIdentities,
  createRequestDocumentIdentity,
  isSameRequestDocument,
  type RequestDocumentIdentity,
} from '@/lib/request-document-identity'
import {
  getDefaultNamingState,
  useRequestConclusionSettings,
} from '@/lib/request-conclusion-settings'
import type { RequestNamingState } from '@/lib/request-naming-state'
import { normalizeSearchText } from '@/lib/report-row-utils'
import {
  SYSTEM_DOCUMENT_SEQUENCES_QUERY_KEY,
  loadSystemDocumentSequences,
} from '@/lib/system-document-sequence-storage'
import {
  buildSystemDocumentCreationPlan,
  type SystemDocumentCreationGroup,
} from '@/lib/system-document-creation-plan'
import {
  canCreateRepeatPstoCycle,
  getCurrentPstoCycle,
  getPstoWorkflowCycleSequence,
} from '@/lib/tvmt-cycle'
import {
  canAddPstoWorkflowResult as canAddPstoResult,
  canCreatePstoWorkflowRequest as canCreatePstoRequest,
  getPstoWorkflowResultBlockReason,
} from '@/lib/psto-status'
import { usePagePagination } from '@/lib/use-page-pagination'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'
import { scheduleWeldDataRefresh } from '@/lib/weld-query-utils'
import type { WeldFieldKey } from '@/lib/weld-fields'
import { useSaveCheckSettings, type SaveCheckSettings } from '@/lib/save-check-settings'
import {
  getWorkflowDraftRootCauseState,
  type WorkflowDraftUpdate,
} from '@/lib/workflow-root-cause-preview'
import type { WorkflowRootCauseAction } from '@/lib/workflow-root-cause-actions'
import { savePstoRepeatWorkflow } from '@/server/psto-repeat-workflow'
import { WORKFLOW_CANDIDATE_PAGE_SIZE } from '@/server/weld-contracts'

export type PstoRepeatWorkflowDialogProps = {
  mode: PstoRepeatWorkflowRowMode
  rows: WeldRow[]
  isContextReady?: boolean
  initialSelectedIds: ReadonlySet<number>
  onCandidateSearchChange?: (search: string) => void
  onCandidateSelectionChange?: (rowIds: number[]) => void
  onCandidateRequestChange?: (request: RequestDocumentIdentity | null) => void
  onClose: () => void
  onRunProtectedEdit: (actionLabel: string, action: () => void) => void
  onSaved: (rows: WeldRow[], fieldKeys: WeldFieldKey[], message: string) => void
  onOpenJournalRows: (rows: readonly WeldRow[], sourceLabel: string) => void
  onOpenPstoHistory?: (row: WeldRow) => void
  onOpenResultManager?: (rows: readonly WeldRow[]) => void
  onRunRootCauseAction?: (action: WorkflowRootCauseAction) => void
}

export function PstoRepeatWorkflowDialog({
  mode,
  rows,
  isContextReady = true,
  initialSelectedIds,
  onCandidateSearchChange,
  onCandidateSelectionChange,
  onCandidateRequestChange,
  onClose,
  onRunProtectedEdit,
  onSaved,
  onOpenJournalRows,
  onOpenPstoHistory,
  onOpenResultManager,
  onRunRootCauseAction,
}: PstoRepeatWorkflowDialogProps) {
  const queryClient = useQueryClient()
  const settings = useRequestConclusionSettings()
  const saveCheckSettings = useSaveCheckSettings()
  const contextMenuRef = useRef<DialogContextMenuLayerHandle>(null)
  const dateInputRef = useRef<HTMLInputElement>(null)
  const appliedInitialSelectionRef = useRef('')
  const [date, setDate] = useState(() => formatDateInputValue(new Date()))
  const [search, setSearch] = useState('')
  const [selectedSearch, setSelectedSearch] = useState('')
  const [rowsViewMode, setRowsViewMode] = useState<SelectedRowsViewMode>('all')
  const [workspaceTab, setWorkspaceTab] = useWorkspaceParam<DocumentWorkspaceTab>('workTab', (mode === 'result' ? ['joints','documents','specialists'] : ['joints','documents']), 'joints')
  const [naming, setNaming] = useState<RequestNamingState>(() =>
    getDefaultNamingState(),
  )
  const candidateRequests = useMemo(() => getPstoRequestOptions(rows), [rows])
  const [selectedRequest, setSelectedRequest] = useState(() =>
    mode === 'result' ? getInitialRequest(rows, initialSelectedIds, candidateRequests) : null,
  )
  // Keep the filter identity even when a server search returns no matching rows.
  const requestOptions = useMemo(() => collectRequestDocumentIdentities([
    ...candidateRequests,
    ...(selectedRequest ? [selectedRequest] : []),
  ]), [candidateRequests, selectedRequest])
  const requestKey = selectedRequest?.key ?? ''
  useEffect(() => {
    if (!isContextReady) return
    onCandidateRequestChange?.(mode === 'result' ? selectedRequest : null)
  }, [isContextReady, mode, onCandidateRequestChange, selectedRequest])
  const [selectedIds, applySelectedIds, selectionWarning] = useWorkflowSelectionState(() =>
    getInitialSelectedIds(mode, rows, initialSelectedIds),
  )
  const rowChanges = useWorkflowSelectionChanges(selectedIds)
  const setSelectedIds = mode === 'request' ? rowChanges.track(applySelectedIds) : applySelectedIds
  const initialSelectionSignature = useMemo(
    () => [...initialSelectedIds].sort((left, right) => left - right).join(','),
    [initialSelectedIds],
  )
  useEffect(() => {
    if (!isContextReady || !appliedInitialSelectionRef.current) return
    onCandidateSelectionChange?.([...selectedIds])
  }, [isContextReady, onCandidateSelectionChange, selectedIds])
  useEffect(() => {
    if (!isContextReady) return
    const contextKey = `${mode}:${initialSelectionSignature}`
    if (appliedInitialSelectionRef.current === contextKey) return

    setSelectedRequest(mode === 'result'
      ? getInitialRequest(rows, initialSelectedIds, candidateRequests)
      : null)
    rowChanges.reset()
    applySelectedIds(getInitialSelectedIds(mode, rows, initialSelectedIds))
    setRowsViewMode('all')
    appliedInitialSelectionRef.current = contextKey
  }, [initialSelectedIds, initialSelectionSignature, isContextReady, mode, candidateRequests, rows])
  const { data: sequences } = useQuery({
    queryKey: SYSTEM_DOCUMENT_SEQUENCES_QUERY_KEY,
    queryFn: loadSystemDocumentSequences,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const requestRows = useMemo(() => {
    if (mode !== 'result' || !selectedRequest) return rows
    return rows.filter((row) => {
      const cycle = getCurrentPstoCycle(row)
      return isSameRequestDocument(cycle?.pstoRequest, cycle?.pstoRequestDate, selectedRequest)
    })
  }, [mode, rows, selectedRequest])
  const canSelectRow = useStableEventCallback((row: WeldRow) => (
    mode === 'request' ? canCreatePstoRequest(row) : canAddPstoResult(row)
  ))
  const availableRows = useMemo(
    () => requestRows.filter((row) => (
      mode === 'request' ? canCreatePstoRequest(row) : canAddPstoResult(row)
    )),
    [requestRows, mode],
  )
  const filteredRows = useMemo(() => filterRows(requestRows, search), [requestRows, search])
  const filteredAvailableRows = useMemo(
    () => filteredRows === requestRows ? availableRows : filteredRows.filter((row) => (
      mode === 'request' ? canCreatePstoRequest(row) : canAddPstoResult(row)
    )),
    [availableRows, filteredRows, mode, requestRows],
  )
  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.has(row.id)),
    [rows, selectedIds],
  )
  const selectedRequests = useMemo(() => getPstoRequestOptions(selectedRows), [selectedRows])
  const managerRows = selectedRows.length > 0 ? selectedRows : requestRows
  const requestSourceGroups = useMemo(() => collectResultRequestSources(selectedRows, getPstoRequestOptions), [selectedRows])
  const requestSources = useResultRequestSources(selectedRows, requestSourceGroups, () => { setRowsViewMode('selected'); setSelectedSearch(''); setWorkspaceTab('joints') })
  const filteredSelectedRows = useMemo(
    () => filterRows(requestSources.rows, selectedSearch),
    [requestSources.rows, selectedSearch],
  )
  const displayedRows = rowsViewMode === 'selected' ? filteredSelectedRows : filteredRows
  const displayedSearch = rowsViewMode === 'selected' ? selectedSearch : search
  const pagination = usePagePagination({
    items: displayedRows,
    defaultPageSize: 50,
    resetKeys: [requestSources.sourceProps.activeKey, displayedSearch, rowsViewMode, requestKey],
  })
  const creationPlan = useMemo(() => buildSystemDocumentCreationPlan({
    type: mode === 'request' ? 'pstoRequest' : 'pstoConclusion',
    date,
    rows: selectedRows,
    naming,
    settings,
    positionDetails: row => [{ method: 'ПСТО', stage: 'Цикл ПСТО', cycle: getPstoWorkflowCycleSequence(row, mode === 'request' ? 'pstoRequest' : 'pstoResult'), source: mode === 'result' ? getCurrentPstoCycle(row)?.pstoRequest : undefined }],
    nextNumber: mode === 'request' ? sequences?.pstoRequest : sequences?.pstoConclusion,
  }), [date, mode, naming, saveCheckSettings.pstoResultDiagramRequired, selectedRows, sequences, settings])
  const dateReason = mode === 'request'
    ? getDateInputValidationReason(date, 'Дата заявки ПСТО', { required: true })
    : getDateInputValidationReason(date, 'Дата ПСТО', { required: true })
  const domainReason = useMemo(() => {
    if (selectedRows.length === 0 || dateReason || creationPlan.error) return ''
    try {
      for (const group of creationPlan.groups) {
        for (const row of group.rows) {
          if (mode === 'request') {
            validatePstoRequestRow(row, group.name, date, saveCheckSettings)
          } else {
            validatePstoResultRow(row, date, group.name, saveCheckSettings)
          }
        }
      }
      return ''
    } catch (error) {
      return (error as Error).message
    }
  }, [creationPlan, date, dateReason, mode, saveCheckSettings, selectedRows.length])
  const rootCauseState = useMemo(() => {
    if (selectedRows.length === 0 || dateReason || creationPlan.error) {
      return { message: null, actions: [] }
    }
    const updates: WorkflowDraftUpdate[] = creationPlan.groups.flatMap((group) =>
      group.rows.map((row) => ({
        kind: 'psto-stage' as const,
        rowId: row.id,
        sequence: getPstoWorkflowCycleSequence(row, mode === 'request' ? 'pstoRequest' : 'pstoResult'),
        stage: mode === 'request' ? 'pstoRequest' as const : 'pstoResult' as const,
        documentName: group.name,
        date,
      })),
    )
    return getWorkflowDraftRootCauseState({ rows: selectedRows, updates, settings: saveCheckSettings })
  }, [creationPlan, date, dateReason, mode, saveCheckSettings, selectedRows])
  const effectiveDomainReason = domainReason || rootCauseState.message || ''
  useEffect(() => {
    if (selectedIds.size === 0 && rowsViewMode === 'selected') setRowsViewMode('all')
  }, [rowsViewMode, selectedIds.size])

  const mutation = useMutation({
    mutationFn: async () => runDocumentSave('savePstoRepeatWorkflow', headers => savePstoRepeatWorkflow({ headers, data: {
      action: mode === 'request' ? 'pstoRequest' : 'pstoResult',
      date,
      groups: creationPlan.groups.map((group) => ({
        rowIds: group.rowIds,
        name: group.name,
        useSystemName: group.useSystemName,
          namingPattern: group.namingPattern,
      })),
      documentGrouping: getCreationGroupingCommand(creationPlan.groups),
      expectedVersions: selectedRows.map((row) => ({
        id: row.id,
        version: String(row.rowVersion ?? '').trim(),
      })),
    } })),
    onSuccess: async (savedRows) => {
      const resultRows = savedRows as WeldRow[]
      scheduleWeldDataRefresh(queryClient, { upsertRows: resultRows })
      await queryClient.invalidateQueries({ queryKey: SYSTEM_DOCUMENT_SEQUENCES_QUERY_KEY })
      onSaved(
        resultRows,
        mode === 'request'
          ? ['pstoRequest', 'pstoRequestDate', 'finalStatus']
          : ['pstoDate', 'pstoResult', 'heatTreatmentDiagram', 'finalStatus'],
        mode === 'request'
          ? `Создано заявок ПСТО: ${creationPlan.groups.length} · стыков: ${resultRows.length}`
          : `Внесено результатов ПСТО: ${resultRows.length} · диаграмм: ${creationPlan.groups.length}`,
      )
      onClose()
    },
    onError: (error) => onSaved([], [], (error as Error).message),
  })
  const saveBlockReason = !isContextReady
    ? 'Загрузка выбранных стыков…'
    : selectedRows.length === 0
      ? 'Выберите хотя бы один доступный стык.'
      : [dateReason, creationPlan.error].filter(Boolean).join('\n') || effectiveDomainReason

  const runRootCauseAction = (action: WorkflowRootCauseAction) => {
    const target = action.target
    const currentStage = mode === 'request' ? 'pstoRequest' : 'pstoResult'
    const targetRow = target.kind === 'psto-cycle'
      ? rows.find((row) => row.id === target.rowId)
      : undefined
    const editsCurrentDraft = target.kind === 'psto-cycle' &&
      target.stage === currentStage &&
      target.sequence === (targetRow ? getPstoWorkflowCycleSequence(targetRow, currentStage) : 0) &&
      target.focus === 'date' &&
      selectedIds.has(target.rowId) &&
      target.documentDate === date
    if (editsCurrentDraft) {
      dateInputRef.current?.focus()
      return
    }
    onRunRootCauseAction?.(action)
  }

  const setSelectedRows = useStableEventCallback((rowIds: number[]) => {
    const allowedIds = new Set(rows.filter(canSelectRow).map((row) => row.id))
    setSelectedIds(new Set(rowIds.filter((rowId) => allowedIds.has(rowId))))
  })
  const toggleRow = useStableEventCallback((rowId: number) => {
    const row = rows.find((candidate) => candidate.id === rowId)
    if (!row || !canSelectRow(row)) return
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(rowId)) next.delete(rowId)
      else next.add(rowId)
      return next
    })
  })
  const allFilteredAvailableSelected = filteredAvailableRows.length > 0 && filteredAvailableRows.every((row) => selectedIds.has(row.id))
  const toggleAll = useStableEventCallback(() => {
    if (allFilteredAvailableSelected) {
      setSelectedIds((current) => {
        const next = new Set(current)
        filteredAvailableRows.forEach((row) => next.delete(row.id))
        return next
      })
      return
    }
    setSelectedRows([...selectedIds, ...filteredAvailableRows.map((row) => row.id)])
  })
  const openRowContextMenu = useStableEventCallback((event: MouseEvent<HTMLElement>, row: WeldRow) => {
    const point = getDialogMenuPoint(event)
    contextMenuRef.current?.open(buildDialogRowContextMenu({
      ...point,
      row,
      selectedRows,
      selectedIds,
      selectableRows: availableRows,
      isRowSelectable: (candidate) => Boolean(canSelectRow(candidate)),
      sourceLabel: mode === 'request' ? 'заявки ПСТО' : 'результата ПСТО',
      relatedSelection: mode === 'result' && selectedRequest
        ? { label: 'Выбрать доступные по этой заявке', rows: availableRows }
        : undefined,
      onSetSelectedRows: setSelectedRows,
      onShowSelectedRows: () => setRowsViewMode('selected'),
      onClearSelection: () => setSelectedIds(new Set()),
      onOpenJournalRows,
      onOpenPstoHistory,
    }))
  })
  const openGroupContextMenu = useStableEventCallback((event: MouseEvent<HTMLElement>, group: SystemDocumentCreationGroup) => {
    const point = getDialogMenuPoint(event)
    contextMenuRef.current?.open(buildDocumentGroupContextMenu({
      ...point,
      group,
      allRows: selectedRows,
      sourceLabel: mode === 'request' ? 'заявки ПСТО' : 'диаграммы ПСТО',
      onOpenJournalRows,
    }))
  })

  useWorkflowDraftNavigation(date, naming, '', mode === 'request' && rowChanges.changed, mutation.isPending)
  return (
    <WorkflowDialogShell>
      <WorkflowSelectionWarning message={selectionWarning} />
      {mode === 'request' ? (
        <RequestDialogHeader
          title="Заявка ПСТО"
          subtitle={`Первичный и повторные циклы · Выбрано стыков: ${selectedRows.length}`}
          onClose={onClose}
        />
      ) : (
        <ResultDialogHeader
          sources={requestSources.sourceProps}
          title="Внесение результатов ПСТО"
          requestName={selectedRequests[0]?.name ?? selectedRequest?.name ?? ''}
          requestCount={selectedRequests.length}
          selectedCount={selectedRows.length}
          managerDisabled={!onOpenResultManager || managerRows.length === 0}
          managerDisabledReason="Стыков для просмотра результатов не найдено."
          onOpenManager={() => onOpenResultManager?.(managerRows)}
          onClose={onClose}
        />
      )}

      <section className={`grid shrink-0 gap-3 border-b border-slate-100 bg-slate-50/40 px-5 py-2.5 ${
        mode === 'result' ? 'grid-cols-[190px_minmax(360px,1fr)]' : 'grid-cols-[190px]'
      }`}>
        <label className="block space-y-1.5 text-sm">
          <span className="text-[13px] font-medium leading-none text-slate-700">
            {mode === 'request' ? 'Дата заявки' : 'Дата ПСТО'}
          </span>
          <Input ref={dateInputRef} type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-9 bg-white" />
        </label>
        {mode === 'result' ? (
          <label className="block min-w-0 space-y-1.5 text-sm">
            <span className="text-[13px] font-medium leading-none text-slate-700">Фильтр по заявке ПСТО</span>
            <ResultRequestCombobox scope="psto"
              ariaLabel="Фильтр по заявке ПСТО"
              value={requestKey}
              options={requestOptions}
              placeholder="Все заявки"
              emptyOptionLabel="Все заявки"
              onChange={(request) => {
                setSelectedRequest(request)
                setRowsViewMode('all')
              }}
            />
            <span className="block text-xs text-slate-500">Одна диаграмма может включать разные заявки. Фильтр сохраняет выбор стыков.</span>
          </label>
        ) : null}
      </section>

      <DocumentWorkspaceTabs
        activeTab={workspaceTab}
        specialists={mode === 'result'}
        ariaLabel="Разделы ПСТО"
        controls={<SystemDocumentSplitControl plan={creationPlan} naming={naming} onChange={setNaming} disabled={mutation.isPending} />}
        documentsLabel={mode === 'request' ? 'Заявки и имена' : 'Диаграммы и имена'}
        documentsCount={creationPlan.groups.length}
        documentsHaveError={Boolean(creationPlan.error)}
        onChange={setWorkspaceTab}
      />

      {workspaceTab === 'specialists' && creationPlan ? <DocumentSpecialistsPanel plan={creationPlan} naming={naming} onChange={setNaming} disabled={mutation.isPending} /> : workspaceTab === 'documents' ? (
        <SystemDocumentNamesPanel
          plan={creationPlan}
          naming={naming}
          documentNameLabel={mode === 'request' ? 'Наименование заявки' : 'Наименование диаграммы'}
          documentNameAriaLabel={mode === 'request' ? 'Название заявки ПСТО' : 'Название диаграммы ПСТО'}
          documentNamePlaceholder={mode === 'request' ? 'Название заявки' : 'Название диаграммы'}
          emptyMessage="Выберите хотя бы один стык."
          disabled={mutation.isPending}
          onNamingChange={setNaming}
          onOpenGroupContextMenu={openGroupContextMenu}
        />
      ) : (
        <div className="flex min-h-0 flex-1 overflow-hidden px-5 py-3">
          <RequestRowsPanel
            title="Стыки"
            description={rowsViewMode === 'all' && rows.length >= WORKFLOW_CANDIDATE_PAGE_SIZE
              ? `Показаны первые ${WORKFLOW_CANDIDATE_PAGE_SIZE} подходящих стыков. Уточните поиск, чтобы найти остальные.`
              : ''}
            viewToggle={<SelectedRowsViewToggle mode={rowsViewMode} selectedCount={selectedIds.size} onChange={mode => { requestSources.clear(); setRowsViewMode(mode) }} />}
            action={rowsViewMode === 'selected' ? (
              <Button variant="outline" size="sm" onClick={() => setSelectedIds(new Set())}>Снять весь выбор</Button>
            ) : (
              <Button variant="outline" size="sm" onClick={toggleAll} disabled={filteredAvailableRows.length === 0}>
                {allFilteredAvailableSelected ? 'Снять доступные' : 'Выбрать доступные'}
              </Button>
            )}
            searchValue={displayedSearch}
            searchPlaceholder={rowsViewMode === 'selected' ? 'Поиск среди выбранных стыков' : 'Проект, шифр, линия, спул или стык'}
            filteredCount={displayedRows.length}
            availableCount={rowsViewMode === 'selected' ? selectedRows.length : filteredAvailableRows.length}
            statsLabel={rowsViewMode === 'selected'
              ? <>Найдено: {filteredSelectedRows.length} · Выбрано: {selectedRows.length}</>
              : undefined}
            isEmpty={displayedRows.length === 0}
            emptyMessage="Стыков для этого действия не найдено."
            onSearchChange={rowsViewMode === 'selected'
              ? setSelectedSearch
              : (value) => {
                  setSearch(value)
                  onCandidateSearchChange?.(value)
                }}
          >
            <DialogVirtualizedRows
              key={`${pagination.page}:${pagination.pageSize}:${displayedSearch}:${rowsViewMode}:${requestKey}`}
              items={pagination.pageItems}
              estimateRowHeight={82}
              getItemKey={(row) => row.id}
              renderItem={(row) => (
                <PstoRepeatWorkflowRow
                  row={row}
                  mode={mode}
                  selected={selectedIds.has(row.id)}
                  disabled={!canSelectRow(row)}
                  onToggle={toggleRow}
                  onOpenContextMenu={openRowContextMenu}
                />
              )}
              footer={(
                <DialogRowPagination
                  totalCount={pagination.totalCount}
                  firstItemNumber={pagination.firstItemNumber}
                  lastItemNumber={pagination.lastItemNumber}
                  page={pagination.page}
                  pageCount={pagination.pageCount}
                  pageSize={pagination.pageSize}
                  onPreviousPage={pagination.goToPreviousPage}
                  onNextPage={pagination.goToNextPage}
                  onPageSizeChange={pagination.setPageSize}
                />
              )}
            />
          </RequestRowsPanel>
        </div>
      )}

      <RequestDialogFooter
        isPending={mutation.isPending}
        isCreateDisabled={Boolean(saveBlockReason)}
        disabledReason={saveBlockReason}
        disabledReasonActions={saveBlockReason === effectiveDomainReason
          ? rootCauseState.actions.map((action) => ({
              key: action.key,
              label: action.label,
              onAction: () => runRootCauseAction(action),
            }))
          : undefined}
        disabledReasonActionLabel={creationPlan.error && workspaceTab !== 'documents'
          ? `Открыть ${mode === 'request' ? 'заявки' : 'диаграммы'} и имена`
          : undefined}
        submitLabel={creationPlan.batchSubmitLabel ?? (mode === 'request' ? 'Создать заявку' : 'Сохранить результат')}
        onDisabledReasonAction={creationPlan.error && workspaceTab !== 'documents'
          ? () => setWorkspaceTab('documents')
          : undefined}
        onClose={onClose}
        onSubmit={() => onRunProtectedEdit(
          mode === 'request' ? 'создание заявки ПСТО' : 'сохранение результата ПСТО',
          () => mutation.mutate(),
        )}
      />
      <DialogContextMenuLayer ref={contextMenuRef} />
    </WorkflowDialogShell>
  )
}

function getPstoRequestOptions(rows: WeldRow[]) {
  return collectRequestDocumentIdentities(rows.flatMap((row) => {
    if (!canAddPstoResult(row)) return []
    const cycle = getCurrentPstoCycle(row)
    const identity = createRequestDocumentIdentity(cycle?.pstoRequest, cycle?.pstoRequestDate)
    return identity ? [identity] : []
  }))
}

function getInitialRequest(
  rows: WeldRow[],
  initialSelectedIds: ReadonlySet<number>,
  options: RequestDocumentIdentity[],
) {
  const keys = new Set(rows.flatMap((row) => {
    if (!initialSelectedIds.has(row.id) || !canAddPstoResult(row)) return []
    const cycle = getCurrentPstoCycle(row)
    const identity = createRequestDocumentIdentity(cycle?.pstoRequest, cycle?.pstoRequestDate)
    return identity ? [identity.key] : []
  }))
  if (keys.size === 1) return options.find(option => keys.has(option.key)) ?? null
  return options.length === 1 ? options[0] ?? null : null
}

function getInitialSelectedIds(
  mode: PstoRepeatWorkflowRowMode,
  rows: WeldRow[],
  initialSelectedIds: ReadonlySet<number>,
) {
  return new Set(rows.flatMap((row) => {
    if (!initialSelectedIds.has(row.id)) return []
    if (mode === 'request') return canCreatePstoRequest(row) ? [row.id] : []
    return canAddPstoResult(row) ? [row.id] : []
  }))
}

function validatePstoRequestRow(
  row: WeldRow,
  requestName: string,
  requestDate: string,
  saveCheckSettings: SaveCheckSettings,
) {
  if (canCreateRepeatPstoCycle(row)) {
    buildRepeatPstoRequestCycle({ row, requestName, requestDate, saveCheckSettings })
    return
  }
  buildPstoRequestRows({ records: [row], requestName, requestDate, saveCheckSettings })
}

function validatePstoResultRow(
  row: WeldRow,
  pstoDate: string,
  diagramName: string,
  saveCheckSettings: SaveCheckSettings,
) {
  const blockReason = getPstoWorkflowResultBlockReason(row)
  if (blockReason) throw new Error(`Стык ${row.joint || row.id}: ${blockReason}`)
  if (getCurrentPstoCycle(row)?.source === 'repeat') {
    buildRepeatPstoResultCycle({ row, pstoDate, diagramName, saveCheckSettings })
    return
  }
  buildPstoResultRows({
    records: [row],
    pstoDate,
    result: 'проведено',
    diagramName,
    rows: [row],
    saveCheckSettings,
  })
}

function filterRows(rows: WeldRow[], search: string) {
  const query = normalizeSearchText(search)
  if (!query) return rows
  return rows.filter((row) => {
    const cycle = getCurrentPstoCycle(row)
    return normalizeSearchText([
      row.projectTitle,
      row.subtitleCode,
      row.line,
      row.spool,
      row.joint,
      cycle?.pstoRequest,
      cycle?.heatTreatmentDiagram,
    ].join(' ')).includes(query)
  })
}
