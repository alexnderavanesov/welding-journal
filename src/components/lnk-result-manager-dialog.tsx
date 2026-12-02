import { ALL_LNK_FIELD_METHODS } from '@/lib/lnk-report-config'
import { LNK_CONCLUSION_DOCUMENTS } from '@/lib/workflow-document-choices'
import { WorkflowManagerViews, WorkflowDocumentLink, useWorkflowManagerView } from './workflow-manager-views'
import { useDocumentPositionChange } from '@/lib/use-document-position-change'
import { useControlledWorkflowPositionDraft, useWorkflowPositionDraft } from '@/lib/use-workflow-position-draft'
import type { LnkConclusionDrafts } from '@/lib/use-lnk-result-modal-state'
import { ConclusionPositionChangeHelp, ManagerEditPanel, ManagerEditSection, useDocumentJointCount } from './manager-edit-panel'
import { DocumentConnectionsButton } from './document-connections-button'
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MouseEvent, type SetStateAction } from 'react'
import { FileSpreadsheet, Layers3, ListFilter, Pencil, Plus, Search, Trash2 } from 'lucide-react'

import { DialogContextMenuLayer, type DialogContextMenuLayerHandle } from '@/components/dialog-context-menu-layer'
import { DialogHeader } from '@/components/dialog-header'
import { DialogVirtualizedRows } from '@/components/dialog-virtualized-rows'
import { WorkflowDialogShell } from '@/components/workflow-dialog-shell'
import { LnkControlStageSwitch } from '@/components/lnk-control-stage-switch'
import { LnkResultManagerActions } from '@/components/lnk-result-manager-actions'
import {
  type LnkResultChangeHintState,
  type LnkResultManagerEntryData,
  type LnkResultMethod,
} from '@/components/lnk-result-manager-entry'
import { LnkResultManagerFooter } from '@/components/lnk-result-manager-footer'
import { LnkPendingResultBadge, LnkResultManagerSummary } from '@/components/lnk-result-manager-summary'
import { RequestManagerEmptyState } from '@/components/request-manager-panels'
import { BufferedFilterInput } from '@/components/result-filters'
import { ResultManagerDocumentEditor } from '@/components/result-manager-document-editor'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { formatDisplayDate, parseDateLikeToIso } from '@/lib/date-format'
import { getDocumentRequisiteErrors } from '@/lib/document-requisites'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getDialogMenuPoint } from '@/lib/dialog-context-menu-items'
import { buildManagerContextMenu, isNativeContextMenuTarget } from '@/lib/manager-context-menu-items'
import { getLnkResultBadgeClass } from '@/lib/report-badges'
import { formatCustomDocumentName } from '@/lib/report-request-naming'
import type { WeldFieldKey } from '@/lib/weld-fields'
import type { LayeredControlRemovalFeedback } from '@/lib/use-layered-control-removal'
import {
  getSystemDocumentReferenceForField,
  type SystemDocumentReference,
} from '@/lib/system-document-types'
import type {
  WorkflowRootCauseAction,
  WorkflowRootCauseTarget,
} from '@/lib/workflow-root-cause-actions'

type ResultFilter = 'all' | 'годен' | 'ремонт' | 'вырез'

export type LnkResultManagerDialogProps = {
  embedded?: boolean
  elevated?: boolean
  rows: WeldRow[]
  registryScope?: 'all' | 'selected'
  methods: LnkResultMethod[]
  entries: LnkResultManagerEntryData[]
  pendingEntries: LnkResultManagerEntryData[]
  isContextReady: boolean
  methodKey: WeldFieldKey | ''
  initialEntryKey: string
  conclusionDrafts: LnkConclusionDrafts
  pendingResultChanges: Record<string, string | null>
  changeHint: LnkResultChangeHintState
  isResultReplacementPending: boolean
  isConclusionCorrectionPending: boolean
  isRequestCorrectionPending?: boolean
  onRemoveLayeredControl?: (row: WeldRow) => void
  isLayeredControlRemovalPending?: boolean
  layeredControlRemovalFeedback?: LayeredControlRemovalFeedback | null
  onClose: () => void
  onStageChange?: () => void
  onOpenAddResult: () => void
  onOpenRows: (row: WeldRow) => void
  onOpenDocument: (row: WeldRow, fieldKey: WeldFieldKey) => void
  onOpenJournalRows: (rows: readonly WeldRow[], sourceLabel: string) => void
  onOpenPstoHistory?: (row: WeldRow) => void
  onCopyDocumentName: (documentName: string) => void
  canOpenDocument: (fieldKey: WeldFieldKey) => boolean
  onMethodChange: (methodKey: WeldFieldKey | '') => void
  setConclusionDrafts: Dispatch<SetStateAction<LnkConclusionDrafts>>
  onRenameConclusion: (row: WeldRow, methodKey: WeldFieldKey, conclusionName: string, conclusionDate?: string) => void
  onRepairRequest?: (row: WeldRow, methodKey: WeldFieldKey, requestName: string, requestDate: string) => void
  onReplaceResult: (row: WeldRow, methodKey: WeldFieldKey, result: string) => void
  onClearResult: (row: WeldRow, methodKey: WeldFieldKey) => void
  onResetPendingChanges: () => void
  onSaveChanges: () => void
  rootCauseTarget?: Extract<WorkflowRootCauseTarget, { kind: 'lnk-control' }>
  onRunRootCauseAction?: (action: WorkflowRootCauseAction) => void
  onDocumentDateSaved?: () => void
  onMessage?: (message: string) => void
  hasMoreRows?: boolean
  onLoadMoreRows?: () => void
  onRegistrySearchChange?: (value: string) => void
  onRegistryResultFilterChange?: (value: ResultFilter) => void
}

export function LnkResultManagerDialog({
  embedded = false,
  elevated = false,
  rows,
  registryScope = 'selected',
  methods,
  entries,
  isContextReady,
  methodKey,
  initialEntryKey,
  conclusionDrafts,
  pendingResultChanges,
  changeHint,
  isResultReplacementPending,
  isConclusionCorrectionPending,
  isRequestCorrectionPending = false,
  onRemoveLayeredControl,
  isLayeredControlRemovalPending = false,
  layeredControlRemovalFeedback,
  onClose,
  onStageChange,
  onOpenAddResult,
  onOpenRows,
  onOpenDocument,
  onOpenJournalRows,
  onOpenPstoHistory,
  onCopyDocumentName,
  canOpenDocument,
  onMethodChange,
  setConclusionDrafts,
  onRenameConclusion,
  onRepairRequest,
  onReplaceResult,
  onClearResult,
  onResetPendingChanges,
  onSaveChanges,
  rootCauseTarget,
  onRunRootCauseAction,
  onDocumentDateSaved,
  onMessage,
  hasMoreRows = false,
  onLoadMoreRows,
  onRegistrySearchChange,
  onRegistryResultFilterChange,
}: LnkResultManagerDialogProps) {
  const confirmPositionChange = useDocumentPositionChange()
  const [isEditing, setIsEditing] = useState(false)
  const registryFilterDescription = registryScope === 'all'
    ? 'Поиск и фильтр результата отбирают стыки во всём реестре.'
    : 'Поиск и фильтры применяются только к выбранным стыкам.'
  const methodFilterDescription = registryScope === 'all'
    ? 'Вид контроля применяется к загруженной части.'
    : 'Вид контроля применяется только к выбранным стыкам.'
  const documentReferences = useMemo(() => {
    if (registryScope !== 'selected') return undefined
    const methods = ALL_LNK_FIELD_METHODS.filter(method => method.code !== 'ТВМТ')
    return rows.flatMap(row => methods.flatMap(method => {
      const reference = getSystemDocumentReferenceForField(row, method.conclusionKey)
      return reference ? [reference] : []
    }))
  }, [rows, registryScope])
  const managerView = useWorkflowManagerView()
  const contextMenuRef = useRef<DialogContextMenuLayerHandle>(null)
  const [search, setSearch] = useState('')
  const [resultFilter, setResultFilter] = useState<ResultFilter>('all')
  const [dateEditorTarget, setDateEditorTarget] = useState<{ entryKey: string; token: number } | null>(null)
  const [selectedEntryKey, setSelectedEntryKey] = useState(
    () => initialEntryKey || entries[0]?.changeKey || '',
  )
  const filteredEntries = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('ru')
    return entries.filter(({ row, method }) => {
      const result = String(row[method.resultKey] ?? '').trim().toLocaleLowerCase('ru')
      if (resultFilter !== 'all' && result !== resultFilter) return false
      if (!query) return true
      return [
        row.projectTitle,
        row.subtitleCode,
        row.line,
        row.spool,
        row.joint,
        method.code,
        row[method.requestKey],
        row[method.requestDateKey],
        row[method.resultKey],
        row[method.conclusionKey],
        row[method.conclusionDateKey],
      ]
        .map((value) => String(value ?? '').trim())
        .join(' ')
        .toLocaleLowerCase('ru')
        .includes(query)
    })
  }, [entries, resultFilter, search])

  useEffect(() => {
    if (initialEntryKey && entries.some((entry) => entry.changeKey === initialEntryKey)) {
      setSelectedEntryKey(initialEntryKey)
    }
  }, [entries, initialEntryKey])

  useEffect(() => {
    if (selectedEntryKey && filteredEntries.some((entry) => entry.changeKey === selectedEntryKey)) return
    setSelectedEntryKey(filteredEntries[0]?.changeKey ?? '')
  }, [filteredEntries, selectedEntryKey])

  const selectedEntry = useMemo(
    () => filteredEntries.find((entry) => entry.changeKey === selectedEntryKey) ?? filteredEntries[0],
    [filteredEntries, selectedEntryKey],
  )
  const activeSelectedEntryKey = selectedEntry?.changeKey ?? ''
  const editingEntryKey = useRef('')
  const handleEditingChange = useCallback((open: boolean) => {
    editingEntryKey.current = open ? activeSelectedEntryKey : ''
    setIsEditing(open)
  }, [activeSelectedEntryKey])
  const selectedRow = selectedEntry?.row
  const selectedMethod = selectedEntry?.method
  const selectedResult = selectedEntry
    ? String(selectedEntry.row[selectedEntry.method.resultKey] ?? '').trim()
    : ''
  const selectedPendingResult = selectedEntry ? pendingResultChanges[selectedEntry.changeKey] : undefined
  const pendingChangesCount = Object.keys(pendingResultChanges).length
  const metadataBlocked = pendingChangesCount > 0 || isResultReplacementPending
  const selectedConclusion = selectedEntry
    ? String(selectedEntry.row[selectedEntry.method.conclusionKey] ?? '').trim()
    : ''
  const selectedConclusionDate = selectedEntry
    ? String(selectedEntry.row[selectedEntry.method.conclusionDateKey] ?? '').trim()
    : ''
  const selectedRequest = selectedEntry
    ? String(selectedEntry.row[selectedEntry.method.requestKey] ?? '').trim()
    : ''
  const version = String(selectedRow?.rowVersion ?? '')
  const conclusionEditor = useControlledWorkflowPositionDraft(activeSelectedEntryKey, version, {
    name: selectedConclusion, date: parseDateLikeToIso(selectedConclusionDate) ?? '',
  }, conclusionDrafts, setConclusionDrafts)
  const repairConclusionDate = conclusionEditor.value.date
  const conclusionName = conclusionEditor.value.name
  const setConclusionName = (name: string) => conclusionEditor.change({ name })
  const selectedRequestDate = selectedEntry
    ? String(selectedEntry.row[selectedEntry.method.requestDateKey] ?? '').trim()
    : ''
  const layeredRemovalBusy = isLayeredControlRemovalPending || isResultReplacementPending || isConclusionCorrectionPending || isRequestCorrectionPending
  const layeredRemovalDraftReason = Object.keys(pendingResultChanges).length > 0
    ? 'Сначала сохраните или отмените изменения результатов.'
    : selectedEntry && formatCustomDocumentName(conclusionName) !== formatCustomDocumentName(selectedConclusion)
      ? 'Сначала примените переименование или верните прежнее название заключения.'
      : null
  const selectedLayeredFeedback = selectedMethod?.requestKey === 'pvkRequest' && layeredControlRemovalFeedback?.rowId === selectedRow?.id &&
    (layeredControlRemovalFeedback?.tone !== 'success' || !selectedRow?.layeredControlAssigned)
    ? layeredControlRemovalFeedback
    : null
  const requestEditor = useWorkflowPositionDraft(activeSelectedEntryKey, version, {
    name: selectedRequest, date: parseDateLikeToIso(selectedRequestDate) ?? '',
  })
  const requestRepairDraft = requestEditor.value
  const isRequestIntegrityRepair = Boolean(
    selectedEntry &&
    rootCauseTarget?.documentPart === 'request' &&
    rootCauseTarget.rowId === selectedEntry.row.id &&
    rootCauseTarget.methodCode === selectedEntry.method.code &&
    (!selectedRequest || requestEditor.stale),
  )
  const selectedDocumentReference = useMemo(
    () => selectedRow && selectedMethod
      ? getSystemDocumentReferenceForField(selectedRow, selectedMethod.conclusionKey)
      : null,
    [selectedMethod, selectedRow],
  )
  const { jointCount, onCompositionLoaded } = useDocumentJointCount(JSON.stringify(selectedDocumentReference))
  const openResultContextMenu = (event: MouseEvent<HTMLElement>, entry: LnkResultManagerEntryData) => {
    const point = getDialogMenuPoint(event)
    const { row, method, changeKey } = entry
    const currentResult = String(row[method.resultKey] ?? '').trim()
    const pendingResult = pendingResultChanges[changeKey]
    const conclusionName = String(row[method.conclusionKey] ?? '').trim()
    const actionPending = isResultReplacementPending || isLayeredControlRemovalPending
    const documentReason = !conclusionName
      ? 'Заключение не указано'
      : !canOpenDocument(method.conclusionKey)
        ? 'Сначала загрузите шаблон этого заключения в настройках документов'
        : null

    setSelectedEntryKey(changeKey)
    contextMenuRef.current?.open(buildManagerContextMenu({
      ...point,
      heading: `${String(row.line ?? '-').trim() || '-'} · ${String(row.joint ?? '-').trim() || '-'}`,
      description: `${method.code} · ${currentResult}${pendingResult === null ? ' · Будет удалён' : pendingResult ? ` · Будет: ${pendingResult}` : ''}`,
      documentName: conclusionName,
      documentLabel: 'заключение',
      rows: [row],
      sourceLabel: `результат ${method.code} · стык ${String(row.joint ?? row.id)}`,
      actions: [
        {
          id: 'edit-entry',
          label: 'Внести изменения',
          icon: Pencil,
          disabled: actionPending,
          onSelect: () => setDateEditorTarget((current) => ({
            entryKey: changeKey, token: (current?.token ?? 0) + 1,
          })),
        },
      ],
      openDocumentDisabledReason: documentReason,
      onOpenDocument: () => onOpenDocument(row, method.conclusionKey),
      onCopyDocumentName,
      onOpenJournalRows,
      onOpenPstoHistory,
    }))
  }

  const loadMoreResults = hasMoreRows && onLoadMoreRows ? (
    <Button variant="outline" className="w-full" onClick={onLoadMoreRows}>
      Загрузить ещё результаты
    </Button>
  ) : null
  const resultSaveControls = (<LnkResultManagerFooter
        pendingEntriesCount={pendingChangesCount}
        isResultReplacementPending={isResultReplacementPending || isLayeredControlRemovalPending || isConclusionCorrectionPending || isRequestCorrectionPending}
        onResetPendingChanges={onResetPendingChanges}
        onSaveChanges={onSaveChanges}
      />
  )

  const content = (
    <>
      <DialogHeader
        title={registryScope === 'all' ? 'Все результаты ЛНК' : 'Результаты выбранных стыков ЛНК'}
        subtitle="Выберите результат для просмотра. Чтобы изменить документ или выбранную позицию, нажмите «Редактировать»."
        onClose={onClose}
        actions={onStageChange ? <LnkControlStageSwitch value="primary" onChange={(stage) => {
          if (stage === 'beforeHeatTreatment') onStageChange()
        }} /> : null}
      />

      <WorkflowManagerViews view={managerView} documents={{ choices: LNK_CONCLUSION_DOCUMENTS,
        references: documentReferences,
        disabled: metadataBlocked || isConclusionCorrectionPending || isLayeredControlRemovalPending,
        disabledReason: pendingChangesCount > 0 ? 'Сначала сохраните или отмените изменения результатов на вкладке «Стыки».' : undefined,
        onSaved: onDocumentDateSaved, onMessage, onRunRootCauseAction, onOpenJournalRows }}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[360px_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-1 flex-col overflow-y-auto border-b border-slate-200 bg-slate-50/70 lg:overflow-visible lg:border-b-0 lg:border-r">
          <div className="space-y-3 border-b border-slate-200 p-4">
            <Button className="w-full" onClick={onOpenAddResult}>
              <Plus className="mr-2 h-4 w-4" />
              Внести результаты
            </Button>
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <BufferedFilterInput
                value={search}
                onValueChange={(value) => {
                  setSearch(value)
                  onRegistrySearchChange?.(value)
                }}
                placeholder="Стык, линия, заявка или заключение"
                title={registryFilterDescription}
                aria-description={registryFilterDescription}
                className="h-10 bg-white pl-9"
              />
            </label>
            <Select
              aria-label="Вид контроля в реестре"
              title={methodFilterDescription}
              aria-description={methodFilterDescription}
              value={methodKey}
              onChange={(event) => {
                setSelectedEntryKey('')
                onMethodChange(event.target.value as WeldFieldKey)
              }}
              disabled={methods.length === 0}
            >
              <option value="">Все виды контроля</option>
              {methods.map((method) => (
                <option key={method.requestKey} value={method.requestKey}>{method.code}</option>
              ))}
            </Select>
            <div className="grid grid-cols-4 rounded-md border border-slate-200 bg-white p-1 text-xs" role="group" aria-label="Фильтр результатов" title={registryFilterDescription} aria-description={registryFilterDescription}>
              {(['all', 'годен', 'ремонт', 'вырез'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={resultFilter === value}
                  onClick={() => {
                    setSelectedEntryKey('')
                    setResultFilter(value)
                    onRegistryResultFilterChange?.(value)
                  }}
                  className={`min-h-8 rounded px-1.5 font-medium transition ${
                    resultFilter === value ? 'bg-sky-50 text-sky-800 shadow-sm' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {value === 'all' ? 'Все' : value}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>{registryScope === 'all' ? 'Загружено стыков' : 'Стыков в выборе'}: {rows.length}</span>
              <span>{registryScope === 'all' ? 'Результатов в загруженной части' : 'Результатов по фильтрам'}: {filteredEntries.length}</span>
            </div>
          </div>

          <div className="flex min-h-32 flex-1 flex-col p-2 lg:min-h-0">
            {!isContextReady ? (
              <div className="px-3 py-10 text-center text-sm text-slate-500">
                Загружаю результаты ЛНК...
              </div>
            ) : filteredEntries.length === 0 ? (
              <>
                <div className="px-3 py-10 text-center text-sm text-slate-500">
                  {registryScope === 'all'
                    ? hasMoreRows ? 'В загруженной части нет подходящих результатов. Загрузите ещё или уточните поиск.' : 'В загруженной части нет подходящих результатов.'
                    : entries.length === 0 ? 'В выбранных стыках нет внесённых результатов.' : 'В выбранных стыках нет результатов по заданным условиям.'}
                </div>
                {loadMoreResults}
              </>
            ) : (
              <DialogVirtualizedRows
                items={filteredEntries}
                estimateRowHeight={112}
                getItemKey={(entry) => entry.changeKey}
                renderItem={(entry) => {
                  const { row, method, changeKey } = entry
                  const currentResult = String(row[method.resultKey] ?? '').trim()
                  const pendingResult = pendingResultChanges[changeKey]
                  const conclusion = String(row[method.conclusionKey] ?? '').trim()
                  const conclusionDate = String(row[method.conclusionDateKey] ?? '').trim()
                  const selected = changeKey === activeSelectedEntryKey
                  return (
                    <button
                      type="button"
                      onClick={() => setSelectedEntryKey(changeKey)}
                      onContextMenu={(event) => openResultContextMenu(event, entry)}
                      className={`mb-1 w-full rounded-md border px-3 py-3 text-left transition ${
                        selected
                          ? 'border-sky-300 bg-white shadow-sm ring-1 ring-sky-100'
                          : 'border-transparent hover:border-slate-200 hover:bg-white'
                      }`}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-slate-900">
                            {String(row.line ?? '-').trim() || '-'} · {String(row.joint ?? '-').trim() || '-'}
                          </span>
                          <span className="mt-0.5 block text-xs text-slate-500">{method.code}</span>
                        </span>
                        <span className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getLnkResultBadgeClass(currentResult)}`}>
                          {currentResult}
                        </span>
                      </span>
                      <LnkPendingResultBadge result={pendingResult} currentResult={currentResult} />
                      <span className="mt-2 block truncate text-xs text-slate-600">
                        {conclusion || 'Заключение не указано'}
                      </span>
                      <span className="mt-1 block text-xs text-slate-400">
                        {conclusionDate ? formatDisplayDate(conclusionDate) : 'Дата контроля не указана'}
                      </span>
                    </button>
                  )
                }}
                footer={loadMoreResults}
              />
            )}
          </div>
        </aside>

        <main className="min-h-0 flex-1 overflow-y-auto bg-white">
          {!isContextReady ? (
            <div className="flex min-h-[420px] items-center justify-center p-8">
              <RequestManagerEmptyState>Загружаю реестр и карточки результатов ЛНК...</RequestManagerEmptyState>
            </div>
          ) : !selectedEntry || !selectedRow || !selectedMethod ? (
            <div className="flex min-h-[420px] items-center justify-center p-8">
              <RequestManagerEmptyState>Выберите результат в списке, чтобы открыть его карточку.</RequestManagerEmptyState>
            </div>
          ) : (
            <div className="space-y-5 p-5 lg:p-6">
              <section className="border-b border-slate-200 pb-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-800">
                        {selectedMethod.code}
                      </span>
                      <span className={`rounded-md border px-2 py-1 text-xs font-semibold ${getLnkResultBadgeClass(selectedResult)}`}>
                        {selectedResult}
                      </span>
                      <LnkPendingResultBadge result={selectedPendingResult} currentResult={selectedResult} />
                      <span className="text-xs font-medium text-slate-500">
                        {selectedConclusionDate ? formatDisplayDate(selectedConclusionDate) : 'Дата контроля не указана'}
                      </span>
                    </div>
                    <h2 className="break-words text-xl font-semibold text-slate-950">
                      {String(selectedRow.line ?? '-').trim() || '-'} · {String(selectedRow.joint ?? '-').trim() || '-'}
                    </h2>
                    <p className="mt-1 text-sm leading-5 text-slate-500">
                      Проект: {String(selectedRow.projectTitle ?? '-').trim() || '-'} · Шифр: {String(selectedRow.subtitleCode ?? '-').trim() || '-'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" onClick={() => onOpenRows(selectedRow)}>
                      <ListFilter className="mr-2 h-4 w-4" />
                      Показать в ЛНК
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => onOpenDocument(selectedRow, selectedMethod.conclusionKey)}
                      disabled={!selectedConclusion || !canOpenDocument(selectedMethod.conclusionKey)}
                      title={!canOpenDocument(selectedMethod.conclusionKey) ? 'Сначала загрузите шаблон этого заключения в настройках документов' : undefined}
                    >
                      <FileSpreadsheet className="mr-2 h-4 w-4" />
                      Открыть документ
                    </Button>
                  </div>
                </div>

                <div className="mt-5 grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(260px,0.85fr)]">
                  <ResultMetric label="Заявка" value={selectedRequest || '-'} />
                  <div className="grid grid-cols-2 overflow-hidden rounded-md border border-slate-200 bg-slate-50">
                    <ResultDateMetric
                      label="Дата заявки"
                      value={selectedRequestDate ? formatDisplayDate(selectedRequestDate) : '-'}
                    />
                    <ResultDateMetric
                      label="Дата контроля"
                      value={selectedConclusionDate ? formatDisplayDate(selectedConclusionDate) : '-'}
                      separated
                    />
                  </div>
                </div>
              </section>

              {isRequestIntegrityRepair ? (
                <section className="rounded-md border border-amber-200 bg-amber-50/60 p-4">
                  <h3 className="text-sm font-semibold text-slate-900">Восстановление заявки</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-600">
                    У этой позиции есть результат НК, но реквизиты заявки неполные. Заполните оба поля одновременно.
                  </p>
                  <div className="mt-4 grid gap-3 sm:grid-cols-[180px_minmax(260px,1fr)]">
                    <label className="space-y-1.5 text-xs font-medium text-slate-600">
                      <span>Дата заявки</span>
                      <Input
                        type="date"
                        value={requestRepairDraft.date}
                        autoFocus={rootCauseTarget?.focus === 'date'}
                        disabled={metadataBlocked || isRequestCorrectionPending || isLayeredControlRemovalPending}
                        onChange={(event) => requestEditor.change({ date: event.target.value })}
                      />
                    </label>
                    <label className="space-y-1.5 text-xs font-medium text-slate-600">
                      <span>Наименование заявки</span>
                      <Input
                        value={requestRepairDraft.name}
                        autoFocus={rootCauseTarget?.focus === 'name'}
                        disabled={metadataBlocked || isRequestCorrectionPending || isLayeredControlRemovalPending}
                        onChange={(event) => requestEditor.change({ name: event.target.value })}
                      />
                    </label>
                  </div>
                  <div className="mt-4 flex justify-end border-t border-amber-200 pt-4">
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        requestEditor.stale || metadataBlocked || isRequestCorrectionPending ||
                        isLayeredControlRemovalPending ||
                        !requestRepairDraft.name.trim() ||
                        !requestRepairDraft.date ||
                        !onRepairRequest
                      }
                      onClick={() => onRepairRequest?.(
                        { ...selectedEntry.row, rowVersion: requestEditor.version },
                        selectedEntry.method.requestKey,
                        requestRepairDraft.name.trim(),
                        requestRepairDraft.date,
                      )}
                    >
                      Восстановить заявку
                    </Button>
                  </div>
                </section>
              ) : null}

              <div onContextMenu={(event) => {
                if (!isNativeContextMenuTarget(event.target)) openResultContextMenu(event, selectedEntry)
              }}>
                {requestEditor.stale || conclusionEditor.stale ? <div role="alert" className="text-sm text-amber-800">
                  Стык изменён другим пользователем. Ваши правки остались в форме.{' '}
                  <Button variant="outline" size="sm" onClick={() => {
                    if (requestEditor.stale) requestEditor.reset()
                    if (conclusionEditor.stale) conclusionEditor.reset()
                  }}>Загрузить текущие реквизиты</Button>
                </div> : null}
                <ManagerEditPanel key={selectedEntry.changeKey} title="Результат и заключение" onEditingChange={handleEditingChange}
                  defaultOpen={editingEntryKey.current === selectedEntry.changeKey}
                  requestToken={dateEditorTarget?.entryKey === selectedEntry.changeKey ? dateEditorTarget.token
                    : rootCauseTarget?.rowId === selectedRow.id && rootCauseTarget.methodCode === selectedMethod.code
                      ? `${rootCauseTarget.documentPart}:${rootCauseTarget.focus}` : undefined}
                  summary={<div className="rounded-md border border-slate-200 bg-slate-50/60 p-4">
                  <LnkResultManagerSummary
                    row={selectedRow}
                    methodCode={selectedMethod.code}
                    currentResult={selectedResult}
                    pendingResult={selectedPendingResult === undefined ? '' : selectedPendingResult}
                    activeChangeHint={changeHint?.changeKey === selectedEntry.changeKey ? changeHint : null}
                    conclusionName={selectedConclusion}
                    conclusionDate={selectedConclusionDate}
                  />
                  <DocumentConnectionsButton reference={selectedDocumentReference} />
                  </div>}>
                  {selectedDocumentReference ? <WorkflowDocumentLink reference={selectedDocumentReference}
                    onOpen={managerView.openDocument} onCompositionLoaded={onCompositionLoaded} focusDate={rootCauseTarget?.documentPart === 'conclusion' && rootCauseTarget?.focus === 'date'} /> : null}
                  <ManagerEditSection title={`Редактирование результата стыка · ${String(selectedRow.joint ?? '-')} · ${selectedMethod.code}`}
                    description="Изменения применяются только к выбранной позиции. Результаты остальных стыков сохраняются.">
                    <LnkResultManagerActions
                      row={selectedRow}
                      method={selectedMethod}
                      currentResult={selectedResult}
                      pendingResult={selectedPendingResult === undefined ? '' : selectedPendingResult}
                      isResultReplacementPending={isResultReplacementPending || isLayeredControlRemovalPending}
                      onReplaceResult={onReplaceResult}
                      onClearResult={onClearResult}
                    />
                  {resultSaveControls}
                  {(!selectedDocumentReference || (jointCount ?? 0) > 1) ? <details className="rounded-md border border-slate-200 bg-white p-3" open={!selectedConclusion || rootCauseTarget?.focus === 'name'}>
                    <summary className="cursor-pointer text-sm font-medium text-slate-700">
                      <span className="inline-flex items-center gap-2">Изменить заключение только этого стыка
                        {selectedDocumentReference ? <ConclusionPositionChangeHelp /> : null}
                      </span>
                    </summary>
                  <div>
                    {!selectedConclusion && selectedResult ? (
                      <section aria-label="Дозаполнение реквизитов результата" className="space-y-2">
                        <p className="text-xs text-slate-600">Сохраните название и дату вместе. Результат и история останутся без изменений.</p>
                        <label className="block text-xs">Наименование заключения
                          <Input value={conclusionName}
                            disabled={metadataBlocked || isConclusionCorrectionPending}
                            onChange={(event) => setConclusionName(event.target.value)} />
                        </label>
                        <label className="block text-xs">Дата контроля
                          <Input type="date" value={repairConclusionDate} disabled={metadataBlocked || isConclusionCorrectionPending}
                            onChange={(event) => conclusionEditor.change({ date: event.target.value })} />
                        </label>
                        <Button type="button" disabled={conclusionEditor.stale || metadataBlocked || isConclusionCorrectionPending || getDocumentRequisiteErrors({
                          name: conclusionName, date: repairConclusionDate,
                        }).length > 0}
                          onClick={() => onRenameConclusion({ ...selectedRow, rowVersion: conclusionEditor.version }, selectedMethod.requestKey,
                            conclusionName, repairConclusionDate)}>
                          {isConclusionCorrectionPending ? 'Сохраняем…' : 'Дозаполнить реквизиты'}
                        </Button>
                      </section>
                    ) : <ResultManagerDocumentEditor
                      value={conclusionName}
                      placeholder="Заключение только этого стыка"
                      actionLabel="Изменить заключение этого стыка"
                      hint={metadataBlocked ? 'Сначала сохраните или отмените изменения результатов.' : 'Другое название перенесёт только эту позицию в отдельное заключение или присоединит к существующему с той же датой. Остальные позиции останутся в прежнем документе.'}
                      disabled={metadataBlocked || isConclusionCorrectionPending || isLayeredControlRemovalPending}
                      canRename={Boolean(
                        !isConclusionCorrectionPending && !conclusionEditor.stale &&
                        !metadataBlocked &&
                        !isLayeredControlRemovalPending &&
                        formatCustomDocumentName(conclusionName) &&
                        formatCustomDocumentName(conclusionName) !== selectedConclusion
                      )}
                      onChange={setConclusionName}
                      onRename={(value) => void confirmPositionChange({ previousName: selectedConclusion, nextName: value,
                        position: `${selectedRow.line} · ${selectedRow.joint} · ${selectedMethod.code}`,
                        save: () => onRenameConclusion({ ...selectedRow, rowVersion: conclusionEditor.version }, selectedMethod.requestKey, value) })}
                    />}
                  </div>
                  </details> : null}
                  {selectedMethod.requestKey === 'pvkRequest' && selectedRow.layeredControlAssigned && onRemoveLayeredControl ? (
                    <section aria-label="Послойный контроль" className="mt-4 border-t border-slate-200 pt-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-start gap-2.5">
                          <Layers3 className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />
                          <div>
                            <p className="text-sm font-medium text-slate-700">Послойный контроль назначен</p>
                            <p className="mt-0.5 text-xs leading-5 text-slate-500">ВИК и ПВК кромок и слоёв · обычный ПВК сохранится</p>
                          </div>
                        </div>
                        <Button type="button" variant="outline" size="sm"
                          disabled={layeredRemovalBusy || Boolean(layeredRemovalDraftReason)}
                          title={layeredRemovalDraftReason ?? 'Снять отметку и удалить только четыре послойных заключения'}
                          className="gap-2 rounded-lg border-rose-200 bg-white text-rose-700 shadow-none hover:bg-rose-50 hover:text-rose-800"
                          onClick={() => onRemoveLayeredControl(selectedRow)}>
                          <Trash2 className="h-3.5 w-3.5" />
                          {isLayeredControlRemovalPending ? 'Удаление…' : 'Убрать послойный контроль'}
                        </Button>
                      </div>
                      {layeredRemovalDraftReason ? <p className="mt-2 text-xs text-amber-700">{layeredRemovalDraftReason}</p> : null}
                    </section>
                  ) : null}
                  {selectedLayeredFeedback ? <p role={selectedLayeredFeedback.tone === 'error' ? 'alert' : 'status'} className={`mt-3 text-sm ${selectedLayeredFeedback.tone === 'error' ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {selectedLayeredFeedback.message}
                  </p> : null}
                  </ManagerEditSection>
                </ManagerEditPanel>
              </div>
            </div>
          )}
          {pendingChangesCount > 0 && (!selectedEntry || !isEditing) ? (
            <ManagerEditSection title="Подготовленные изменения результатов" description="Здесь сохраняются изменения результатов, подготовленные в этом окне, в том числе скрытые текущим фильтром.">
              {resultSaveControls}
            </ManagerEditSection>
          ) : null}
        </main>
      </div>

      </WorkflowManagerViews>
      <DialogContextMenuLayer ref={contextMenuRef} />
    </>
  )

  return embedded ? content : <WorkflowDialogShell variant="manager" elevated={elevated}>{content}</WorkflowDialogShell>
}

function ResultMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-h-14 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
      <span className="block text-xs font-medium text-slate-500">{label}</span>
      <strong className="mt-1 block break-words text-sm font-semibold leading-5 text-slate-900" >{value}</strong>
    </div>
  )
}

function ResultDateMetric({
  label,
  value,
  separated = false,
}: {
  label: string
  value: string
  separated?: boolean
}) {
  return (
    <div className={`min-w-0 px-3 py-2 ${separated ? 'border-l border-slate-200' : ''}`}>
      <span className="block truncate text-xs font-medium text-slate-500">{label}</span>
      <strong className="mt-1 block whitespace-nowrap text-sm font-semibold leading-5 text-slate-900">
        {value}
      </strong>
    </div>
  )
}
