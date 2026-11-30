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
import { ResultRequestCombobox } from '@/components/result-request-combobox'
import { RequestDialogFooter } from '@/components/request-dialog-footer'
import { RequestDialogHeader } from '@/components/request-dialog-header'
import { ResultDialogHeader } from '@/components/result-dialog-header'
import { RequestRowsPanel } from '@/components/request-rows-panel'
import { SelectedRowsViewToggle, type SelectedRowsViewMode } from '@/components/selected-rows-view-toggle'
import { SystemDocumentNamesPanel } from '@/components/system-document-names-panel'
import { SystemDocumentSplitControl } from '@/components/system-document-split-control'
import { getCreationGroupingCommand } from '@/lib/document-grouping-command'
import { TvmtWorkflowRow, type TvmtWorkflowRowMode } from '@/components/tvmt-workflow-row'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { formatDateInputValue, getDateInputValidationReason } from '@/lib/date-format'
import {
  buildDialogRowContextMenu,
  buildDocumentGroupContextMenu,
  getDialogMenuPoint,
} from '@/lib/dialog-context-menu-items'
import type { WeldRow } from '@/lib/dispatcher-types'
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
import { getSystemDocumentTemplateId } from '@/lib/system-document-template-types'
import {
  canAddTvmtResult,
  canCreateTvmtRequest,
  getTvmtWorkflowBlockReason,
  buildPrimaryTvmtRequestRows,
  buildPrimaryTvmtResultRows,
  getCurrentTvmtDocumentFields,
} from '@/lib/tvmt-field-updates'
import {
  buildRepeatTvmtRequestCycle,
  buildRepeatTvmtResultCycle,
} from '@/lib/psto-repeat-cycle-updates'
import {
  getCurrentPstoCycle,
  TVMT_RESULT_OPTIONS,
} from '@/lib/tvmt-cycle'
import { usePagePagination } from '@/lib/use-page-pagination'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'
import { scheduleWeldDataRefresh } from '@/lib/weld-query-utils'
import type { WeldFieldKey } from '@/lib/weld-fields'
import { useSaveCheckSettings } from '@/lib/save-check-settings'
import {
  getWorkflowDraftRootCauseState,
  type WorkflowDraftUpdate,
} from '@/lib/workflow-root-cause-preview'
import type { WorkflowRootCauseAction } from '@/lib/workflow-root-cause-actions'
import { savePstoRepeatWorkflow } from '@/server/psto-repeat-workflow'
import { WORKFLOW_CANDIDATE_PAGE_SIZE } from '@/server/weld-contracts'

export type TvmtWorkflowDialogProps = {
  mode: TvmtWorkflowRowMode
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

type SaveResult = {
  rows: WeldRow[]
  documentCount: number
}

const TVMT_REQUEST_SEQUENCE_ID = getSystemDocumentTemplateId({
  type: 'lnkRequest',
  methodCode: 'ТВМТ',
})
const TVMT_CONCLUSION_SEQUENCE_ID = getSystemDocumentTemplateId({
  type: 'lnkConclusion',
  methodCode: 'ТВМТ',
})

export function TvmtWorkflowDialog({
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
}: TvmtWorkflowDialogProps) {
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
  const candidateRequests = useMemo(() => getTvmtRequestOptions(rows), [rows])
  const [selectedRequest, setSelectedRequest] = useState<RequestDocumentIdentity | null>(() =>
    mode === 'result' ? getInitialRequest(rows, initialSelectedIds, candidateRequests) : null,
  )
  const requestOptions = useMemo(() => collectRequestDocumentIdentities([
    ...candidateRequests, ...(selectedRequest ? [selectedRequest] : []),
  ]), [candidateRequests, selectedRequest])
  const requestKey = selectedRequest?.key ?? ''
  const [defaultResult, setDefaultResult] = useState('')
  const [rowResults, setRowResults] = useState<Record<number, string>>({})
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

    setSelectedRequest(mode === 'result' ? getInitialRequest(rows, initialSelectedIds, candidateRequests) : null)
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
  useEffect(() => {
    if (!isContextReady) return
    onCandidateRequestChange?.(mode === 'result' ? selectedRequest : null)
  }, [isContextReady, mode, onCandidateRequestChange, selectedRequest])
  const requestRows = useMemo(() => {
    if (mode !== 'result' || !selectedRequest) return rows
    return rows.filter((row) => {
      const current = getCurrentTvmtDocumentFields(row)
      return isSameRequestDocument(current.requestName, current.requestDate, selectedRequest)
    })
  }, [mode, rows, selectedRequest])
  const canSelectRow = useStableEventCallback((row: WeldRow) => (
    mode === 'request' ? canCreateTvmtRequest(row) : canAddTvmtResult(row)
  ))
  const availableRows = useMemo(
    () => requestRows.filter((row) => (
      mode === 'request' ? canCreateTvmtRequest(row) : canAddTvmtResult(row)
    )),
    [requestRows, mode],
  )
  const filteredRows = useMemo(
    () => filterTvmtRows(requestRows, search),
    [requestRows, search],
  )
  const filteredAvailableRows = useMemo(
    () => filteredRows === requestRows ? availableRows : filteredRows.filter((row) => (
      mode === 'request' ? canCreateTvmtRequest(row) : canAddTvmtResult(row)
    )),
    [availableRows, filteredRows, mode, requestRows],
  )
  const selectedRows = useMemo(
    () => rows.filter((row) => selectedIds.has(row.id)),
    [rows, selectedIds],
  )
  const selectedRequests = useMemo(() => getTvmtRequestOptions(selectedRows), [selectedRows])
  const managerRows = selectedRows.length ? selectedRows : requestRows
  const requestSourceGroups = useMemo(() => collectResultRequestSources(selectedRows, getTvmtRequestOptions), [selectedRows])
  const requestSources = useResultRequestSources(selectedRows, requestSourceGroups, () => { setRowsViewMode('selected'); setSelectedSearch(''); setWorkspaceTab('joints') })
  const filteredSelectedRows = useMemo(
    () => filterTvmtRows(requestSources.rows, selectedSearch),
    [requestSources.rows, selectedSearch],
  )
  const displayedRows = rowsViewMode === 'selected' ? filteredSelectedRows : filteredRows
  const displayedSearch = rowsViewMode === 'selected' ? selectedSearch : search
  const pagination = usePagePagination({
    items: displayedRows,
    defaultPageSize: 50,
    resetKeys: [requestSources.sourceProps.activeKey, displayedSearch, rowsViewMode, requestKey],
  })
  const nextNumber = mode === 'request'
    ? sequences?.[TVMT_REQUEST_SEQUENCE_ID]
    : sequences?.[TVMT_CONCLUSION_SEQUENCE_ID]
  const creationPlan = useMemo(() => buildSystemDocumentCreationPlan({
    type: mode === 'request' ? 'lnkRequest' : 'lnkConclusion',
    methodCode: 'ТВМТ',
    date,
    rows: selectedRows,
    naming,
    settings,
    nextNumber,
    positionDetails: row => [{ method: 'ТВМТ', stage: 'Цикл ПСТО', cycle: getCurrentPstoCycle(row)?.sequence ?? 1, source: mode === 'result' ? getCurrentPstoCycle(row)?.tvmtRequest : undefined }],
  }), [date, mode, naming, nextNumber, selectedRows, settings])
  const dateReason = getDateInputValidationReason(
    date,
    mode === 'request' ? 'Дата заявки ТВМТ' : 'Дата ТВМТ',
    { required: true },
  )
  const domainReason = useMemo(() => {
    if (selectedRows.length === 0 || dateReason || creationPlan.error) return ''
    try {
      for (const group of creationPlan.groups) {
        if (mode === 'request') {
          for (const row of group.rows) validateTvmtRequestRow(row, group.name, date, saveCheckSettings)
          continue
        }
        for (const row of group.rows) {
          validateTvmtResultRow(row, date, rowResults[row.id] ?? '', group.name, saveCheckSettings)
        }
      }
      return ''
    } catch (error) {
      return (error as Error).message
    }
  }, [creationPlan, date, dateReason, mode, rowResults, saveCheckSettings, selectedRows.length])
  const rootCauseState = useMemo(() => {
    if (selectedRows.length === 0 || dateReason || creationPlan.error) {
      return { message: null, actions: [] }
    }
    const updates: WorkflowDraftUpdate[] = creationPlan.groups.flatMap((group) =>
      group.rows.map((row) => ({
        kind: 'psto-stage' as const,
        rowId: row.id,
        sequence: getCurrentPstoCycle(row)?.sequence ?? 1,
        stage: mode === 'request' ? 'tvmtRequest' as const : 'tvmtResult' as const,
        documentName: group.name,
        date,
        ...(mode === 'result' ? { result: rowResults[row.id] ?? '' } : {}),
      })),
    )
    return getWorkflowDraftRootCauseState({ rows: selectedRows, updates, settings: saveCheckSettings })
  }, [creationPlan, date, dateReason, mode, rowResults, saveCheckSettings, selectedRows])
  const effectiveDomainReason = domainReason || rootCauseState.message || ''
  useEffect(() => {
    if (selectedIds.size === 0 && rowsViewMode === 'selected') setRowsViewMode('all')
  }, [rowsViewMode, selectedIds.size])

  const mutation = useMutation({
    mutationFn: async (): Promise<SaveResult> => {
      const savedRows = await runDocumentSave('savePstoRepeatWorkflow', headers => savePstoRepeatWorkflow({ headers, data: {
        action: mode === 'request' ? 'tvmtRequest' : 'tvmtResult',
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
        results: mode === 'result'
          ? selectedRows.map((row) => ({ rowId: row.id, result: rowResults[row.id] ?? '' }))
          : [],
      } }))
      return { rows: savedRows as WeldRow[], documentCount: creationPlan.groups.length }
    },
    onSuccess: async (result) => {
      scheduleWeldDataRefresh(queryClient, { upsertRows: result.rows })
      await queryClient.invalidateQueries({ queryKey: SYSTEM_DOCUMENT_SEQUENCES_QUERY_KEY })
      onSaved(
        result.rows,
        mode === 'request'
          ? ['tvmtRequest', 'tvmtRequestDate', 'tvmtResult', 'finalStatus']
          : ['tvmtResult', 'tvmtConclusionDate', 'tvmtConclusion', 'finalStatus'],
        mode === 'request'
          ? `Создано заявок ТВМТ: ${result.documentCount} · стыков: ${result.rows.length}`
          : `Внесено результатов ТВМТ: ${result.rows.length} · заключений: ${result.documentCount}`,
      )
      onClose()
    },
    onError: (error) => {
      onSaved([], [], (error as Error).message)
    },
  })
  const effectiveSaveBlockReason = !isContextReady ? 'Загрузка выбранных стыков…' : getSaveBlockReason({
    selectedRowsCount: selectedRows.length,
    dateReason,
    creationPlanError: creationPlan.error,
    domainReason: effectiveDomainReason,
  })
  const runRootCauseAction = (action: WorkflowRootCauseAction) => {
    const target = action.target
    const currentStage = mode === 'request' ? 'tvmtRequest' : 'tvmtResult'
    const targetRow = target.kind === 'psto-cycle'
      ? rows.find((row) => row.id === target.rowId)
      : undefined
    const editsCurrentDraft = target.kind === 'psto-cycle' &&
      target.stage === currentStage &&
      target.sequence === (targetRow ? getCurrentPstoCycle(targetRow)?.sequence ?? 1 : 0) &&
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
    const nextIds = new Set(rowIds.filter((id) => allowedIds.has(id)))
    setSelectedIds(nextIds)
    if (mode === 'result' && defaultResult) {
      setRowResults((current) => {
        const next = { ...current }
        nextIds.forEach((id) => { if (!next[id]) next[id] = defaultResult })
        return next
      })
    }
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
    if (mode === 'result' && defaultResult) {
      setRowResults((current) => current[rowId] ? current : { ...current, [rowId]: defaultResult })
    }
  })
  const setRowsResult = useStableEventCallback((rowIds: number[], result: string) => {
    setRowResults((current) => {
      const next = { ...current }
      rowIds.forEach((rowId) => { next[rowId] = result })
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
      sourceLabel: mode === 'request' ? 'заявки ТВМТ' : 'результата ТВМТ',
      relatedSelection: mode === 'result' && selectedRequest
        ? { label: 'Выбрать доступные по этой заявке', rows: availableRows }
        : undefined,
      resultAssignment: mode === 'result'
        ? {
            values: TVMT_RESULT_OPTIONS,
            getDisabledReason: () => null,
            onAssign: (targetRows, value) => setRowsResult(targetRows.map((item) => item.id), value),
          }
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
      sourceLabel: mode === 'request' ? 'заявки ТВМТ' : 'заключения ТВМТ',
      onOpenJournalRows,
    }))
  })
  const changeRequest = (request: RequestDocumentIdentity | null) => {
    setSelectedRequest(request)
    setRowsViewMode('all')
  }
  const changeDefaultResult = (result: string) => {
    setDefaultResult(result)
    if (!result) return
    setRowsResult([...selectedIds], result)
  }
  useEffect(() => {
    if (mode !== 'result' || !defaultResult || selectedIds.size === 0) return
    setRowResults((current) => {
      const missingIds = [...selectedIds].filter((id) => !Object.hasOwn(current, id))
      if (missingIds.length === 0) return current
      const next = { ...current }
      missingIds.forEach((id) => { next[id] = defaultResult })
      return next
    })
  }, [defaultResult, mode, selectedIds])

  useWorkflowDraftNavigation(date, naming, defaultResult, Object.keys(rowResults).length > 0 || (mode === 'request' && rowChanges.changed), mutation.isPending)
  return (
    <WorkflowDialogShell>
      <WorkflowSelectionWarning message={selectionWarning} />
      {mode === 'request' ? (
        <RequestDialogHeader
          title="Заявка ТВМТ"
          subtitle={`После проведенной ПСТО · Выбрано стыков: ${selectedRows.length}`}
          onClose={onClose}
        />
      ) : (
        <ResultDialogHeader
          sources={requestSources.sourceProps}
          title="Внесение результатов ТВМТ"
          requestName={selectedRequests[0]?.name ?? ''}
          requestCount={selectedRequests.length}
          selectedCount={selectedRows.length}
          managerDisabled={!onOpenResultManager || managerRows.length === 0}
          managerDisabledReason="Нет стыков для просмотра результатов ТВМТ."
          onOpenManager={() => onOpenResultManager?.(managerRows)}
          onClose={onClose}
        />
      )}

      <section className={`grid shrink-0 gap-3 border-b border-slate-100 bg-slate-50/40 px-5 py-2.5 ${
        mode === 'result'
          ? 'grid-cols-[190px_220px_minmax(320px,1fr)]'
          : 'grid-cols-[190px]'
      }`}>
        <label className="block space-y-1.5 text-sm">
          <span className="text-[13px] font-medium leading-none text-slate-700">
            {mode === 'request' ? 'Дата заявки' : 'Дата ТВМТ'}
          </span>
          <Input
            ref={dateInputRef}
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="h-9 bg-white"
          />
        </label>
        {mode === 'result' ? (
          <label className="block space-y-1.5 text-sm">
            <span className="text-[13px] font-medium leading-none text-slate-700">Результат для выбранных</span>
            <Select
              aria-label="Результат для выбранных"
              value={defaultResult}
              onChange={(event) => changeDefaultResult(event.target.value)}
              className="h-9 bg-white"
            >
              <option value="">По строкам</option>
              {TVMT_RESULT_OPTIONS.map((result) => <option key={result} value={result}>{result}</option>)}
            </Select>
          </label>
        ) : null}
        {mode === 'result' ? (
          <label className="block min-w-0 space-y-1.5 text-sm">
            <span className="text-[13px] font-medium leading-none text-slate-700">Фильтр по заявке ТВМТ</span>
            <ResultRequestCombobox scope="tvmt"
              ariaLabel="Фильтр по заявке ТВМТ"
              value={requestKey}
              options={requestOptions}
              placeholder="Все заявки"
              emptyOptionLabel="Все заявки"
              onChange={changeRequest}
            />
          </label>
        ) : null}
      </section>

      <DocumentWorkspaceTabs
        activeTab={workspaceTab}
        specialists={mode === 'result'}
        ariaLabel={mode === 'request' ? 'Разделы заявки ТВМТ' : 'Разделы результата ТВМТ'}
        controls={<SystemDocumentSplitControl plan={creationPlan} naming={naming} onChange={setNaming} disabled={mutation.isPending} />}
        documentsLabel={mode === 'request' ? 'Заявки и имена' : 'Заключения и имена'}
        documentsCount={creationPlan.groups.length}
        documentsHaveError={Boolean(creationPlan.error)}
        onChange={setWorkspaceTab}
      />

      {workspaceTab === 'specialists' && creationPlan ? <DocumentSpecialistsPanel plan={creationPlan} naming={naming} onChange={setNaming} disabled={mutation.isPending} /> : workspaceTab === 'documents' ? (
        <SystemDocumentNamesPanel
          plan={creationPlan}
          naming={naming}
          documentNameLabel={mode === 'request' ? 'Наименование заявки' : 'Наименование заключения'}
          documentNameAriaLabel={mode === 'request' ? 'Название заявки ТВМТ' : 'Название заключения ТВМТ'}
          documentNamePlaceholder={mode === 'request' ? 'Название заявки' : 'Название заключения'}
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
            viewToggle={(
              <SelectedRowsViewToggle mode={rowsViewMode} selectedCount={selectedIds.size} onChange={mode => { requestSources.clear(); setRowsViewMode(mode) }} />
            )}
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
            emptyMessage={rowsViewMode === 'selected'
                ? 'Среди выбранных стыков ничего не найдено.'
                : 'Стыков для этого действия не найдено.'}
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
                <TvmtWorkflowRow
                  row={row}
                  mode={mode}
                  selected={selectedIds.has(row.id)}
                  disabled={!canSelectRow(row)}
                  disabledReason={getTvmtWorkflowBlockReason(row, mode)}
                  rowResult={rowResults[row.id] ?? ''}
                  onToggle={toggleRow}
                  onResultChange={(rowId, result) => setRowsResult([rowId], result)}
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

      {creationPlan.familySummary && (
        <p role="status" className="shrink-0 px-5 py-2 text-sm font-medium text-slate-800">{creationPlan.familySummary}</p>
      )}
      <RequestDialogFooter
        isPending={mutation.isPending}
        isCreateDisabled={Boolean(effectiveSaveBlockReason)}
        disabledReason={effectiveSaveBlockReason}
        disabledReasonActions={effectiveSaveBlockReason === effectiveDomainReason
          ? rootCauseState.actions.map((action) => ({
              key: action.key,
              label: action.label,
              onAction: () => runRootCauseAction(action),
            }))
          : undefined}
        disabledReasonActionLabel={creationPlan.error && workspaceTab !== 'documents'
          ? `Открыть ${mode === 'request' ? 'заявки' : 'заключения'} и имена`
          : undefined}
        submitLabel={creationPlan.batchSubmitLabel ?? (mode === 'request' ? 'Создать заявку' : 'Сохранить результат')}
        onDisabledReasonAction={creationPlan.error && workspaceTab !== 'documents'
          ? () => setWorkspaceTab('documents')
          : undefined}
        onClose={onClose}
        onSubmit={() => onRunProtectedEdit(
          mode === 'request' ? 'создание заявки ТВМТ' : 'сохранение результата ТВМТ',
          () => mutation.mutate(),
        )}
      />
      <DialogContextMenuLayer ref={contextMenuRef} />
    </WorkflowDialogShell>
  )
}

function getTvmtRequestOptions(rows: WeldRow[]) {
  return collectRequestDocumentIdentities(rows.flatMap((row) => {
    const current = getCurrentTvmtDocumentFields(row)
    const identity = createRequestDocumentIdentity(current.requestName, current.requestDate)
    return identity ? [identity] : []
  }))
}

function getInitialRequest(
  rows: WeldRow[],
  initialSelectedIds: ReadonlySet<number>,
  options: RequestDocumentIdentity[],
) {
  const selectedKeys = new Set(rows.flatMap((row) => {
    if (!initialSelectedIds.has(row.id) || !canAddTvmtResult(row)) return []
    const current = getCurrentTvmtDocumentFields(row)
    const identity = createRequestDocumentIdentity(current.requestName, current.requestDate)
    return identity ? [identity.key] : []
  }))
  if (selectedKeys.size === 1) return options.find(option => selectedKeys.has(option.key)) ?? null
  return options.length === 1 ? options[0] ?? null : null
}

function getInitialSelectedIds(
  mode: TvmtWorkflowRowMode,
  rows: WeldRow[],
  initialSelectedIds: ReadonlySet<number>,
) {
  return new Set(rows.flatMap((row) => {
    if (!initialSelectedIds.has(row.id)) return []
    if (mode === 'request') return canCreateTvmtRequest(row) ? [row.id] : []
    return canAddTvmtResult(row) ? [row.id] : []
  }))
}

function filterTvmtRows(rows: WeldRow[], search: string) {
  const query = normalizeSearchText(search)
  if (!query) return rows
  return rows.filter((row) => normalizeSearchText([
    row.projectTitle,
    row.subtitleCode,
    row.line,
    row.spool,
    row.joint,
    getCurrentTvmtDocumentFields(row).requestName,
    getCurrentTvmtDocumentFields(row).conclusionName,
  ].join(' ')).includes(query))
}

function validateTvmtRequestRow(
  row: WeldRow,
  requestName: string,
  requestDate: string,
  saveCheckSettings: ReturnType<typeof useSaveCheckSettings>,
) {
  if (getCurrentPstoCycle(row)?.source === 'repeat') {
    buildRepeatTvmtRequestCycle({ row, requestName, requestDate, saveCheckSettings })
    return
  }
  buildPrimaryTvmtRequestRows({ records: [row], requestName, requestDate, saveCheckSettings })
}

function validateTvmtResultRow(
  row: WeldRow,
  controlDate: string,
  result: string,
  conclusionName: string,
  saveCheckSettings: ReturnType<typeof useSaveCheckSettings>,
) {
  const blockReason = getTvmtWorkflowBlockReason(row, 'result')
  if (blockReason) throw new Error(blockReason)
  if (getCurrentPstoCycle(row)?.source === 'repeat') {
    buildRepeatTvmtResultCycle({ row, controlDate, result, conclusionName, saveCheckSettings })
    return
  }
  buildPrimaryTvmtResultRows({ records: [row], controlDate, result, conclusionName, saveCheckSettings })
}

function getSaveBlockReason({
  selectedRowsCount,
  dateReason,
  creationPlanError,
  domainReason,
}: {
  selectedRowsCount: number
  dateReason: string | null
  creationPlanError: string
  domainReason: string
}) {
  if (selectedRowsCount === 0) return 'Выберите хотя бы один доступный стык.'
  return [dateReason, creationPlanError].filter(Boolean).join('\n') || domainReason || ''
}
