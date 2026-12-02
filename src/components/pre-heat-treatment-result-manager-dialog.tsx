import { WorkflowManagerViews, WorkflowDocumentLink, useWorkflowManagerView } from './workflow-manager-views'
import { useDocumentPositionChange } from '@/lib/use-document-position-change'
import { useWorkflowPositionDraft } from '@/lib/use-workflow-position-draft'
import { ConclusionPositionChangeHelp, ManagerEditPanel, ManagerEditSection, useDocumentJointCount } from './manager-edit-panel'
import { DocumentConnectionsButton } from './document-connections-button'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { getDocumentRequisiteErrors } from '@/lib/document-requisites'
import { Pencil, FileSpreadsheet, Plus, Search, Trash2 } from 'lucide-react'

import { DialogContextMenuLayer, type DialogContextMenuLayerHandle } from '@/components/dialog-context-menu-layer'
import { DialogHeader } from '@/components/dialog-header'
import { JointConnectionTypeMeta, MetaSeparator } from '@/components/joint-meta'
import { DialogRowPagination } from '@/components/dialog-row-pagination'
import { DialogVirtualizedRows } from '@/components/dialog-virtualized-rows'
import { WorkflowDialogShell } from '@/components/workflow-dialog-shell'
import { LnkControlStageSwitch } from '@/components/lnk-control-stage-switch'
import { LnkResultManagerFooter } from '@/components/lnk-result-manager-footer'
import { LnkPendingResultBadge } from '@/components/lnk-result-manager-summary'
import type { PreHeatTreatmentResultEditDraft } from '@/lib/lnk-result-edit-plan'
import { WorkflowResultOptionPicker } from '@/components/workflow-result-option-picker'
import { getLnkResultRestrictionReasons } from '@/lib/lnk-result-policy'
import { useControlProcessSettings } from '@/lib/control-process-settings'
import { useSystemIndexSettings } from '@/lib/system-index-settings'
import { getSystemRuleSettingsHref } from '@/lib/system-rule-catalog'
import { RequestManagerEmptyState } from '@/components/request-manager-panels'
import { BufferedFilterInput } from '@/components/result-filters'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { formatDisplayDate, parseDateLikeToIso } from '@/lib/date-format'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getDialogMenuPoint } from '@/lib/dialog-context-menu-items'
import {
  getPreHeatTreatmentControls,
  isPreHeatTreatmentLnkMethodCode,
  PRE_HEAT_TREATMENT_LNK_METHODS,
  type PreHeatTreatmentControlRecord,
  type PreHeatTreatmentLnkMethodCode,
} from '@/lib/lnk-control-stage'
import { buildManagerContextMenu } from '@/lib/manager-context-menu-items'
import {
  getPreHeatTreatmentRequestRemovalBlockReason,
  getPreHeatTreatmentResultRemovalBlockReason,
  PRE_HEAT_TREATMENT_RESULT_OPTIONS,
} from '@/lib/pre-heat-treatment-control-updates'
import { PRE_HEAT_TREATMENT_REPORT_FIELDS } from '@/lib/pre-heat-treatment-report-fields'
import { getLnkResultBadgeClass } from '@/lib/report-badges'
import { normalizeSearchText } from '@/lib/report-row-utils'
import { useSaveCheckSettings } from '@/lib/save-check-settings'
import { usePagePagination } from '@/lib/use-page-pagination'
import type { PreHeatTreatmentRegistryFilters } from '@/lib/pre-heat-treatment-registry'
import type { WeldFieldKey } from '@/lib/weld-fields'
import { useAccess } from '@/lib/security-context'
import {
  getSystemDocumentReferenceForField,
  type SystemDocumentReference,
} from '@/lib/system-document-types'
import type {
  WorkflowRootCauseAction,
  WorkflowRootCauseTarget,
} from '@/lib/workflow-root-cause-actions'
import type { CorrectPreHeatTreatmentLnkResultPayload } from '@/server/pre-heat-treatment-lnk-workflow'

type PreResultEntry = {
  row: WeldRow
  control: PreHeatTreatmentControlRecord
  methodCode: PreHeatTreatmentLnkMethodCode
}

type PreHeatTreatmentRegistryMode = 'request' | 'result'
type RequestFilter = 'all' | 'open' | 'fixed'
type ResultFilter = 'all' | 'годен' | 'ремонт' | 'вырез'

export type PreHeatTreatmentResultManagerDialogProps = {
  embedded?: boolean
  elevated?: boolean
  rows: WeldRow[]
  registryMode: PreHeatTreatmentRegistryMode
  registryScope?: 'all' | 'selected'
  readOnly?: boolean
  initialRelationId?: number | null
  isPending: boolean
  pendingResultChanges: Record<string, PreHeatTreatmentResultEditDraft | null>
  pendingResultCount: number
  onStageResultChange: (row: WeldRow, control: PreHeatTreatmentControlRecord, patch: PreHeatTreatmentResultEditDraft | null) => void
  onSaveChanges: () => void
  onResetChanges: () => void
  serverPage?: {
    filters: PreHeatTreatmentRegistryFilters
    page: number
    hasMore: boolean
    isLoading: boolean
    error?: string
    onRetry: () => void
    onPageChange: (page: number) => void
    onFiltersChange: (filters: PreHeatTreatmentRegistryFilters) => void
  }
  onClose: () => void
  onStageChange?: () => void
  onOpenWorkflow: () => void
  onCorrect: (payload: CorrectPreHeatTreatmentLnkResultPayload) => void
  onDeleteRequest: (row: WeldRow, control: PreHeatTreatmentControlRecord) => void
  onOpenDocument: (row: WeldRow, fieldKey: WeldFieldKey) => void
  onOpenJournalRows: (rows: readonly WeldRow[], sourceLabel: string) => void
  onOpenPstoHistory?: (row: WeldRow) => void
  onCopyDocumentName: (documentName: string) => void
  canOpenDocument: (fieldKey: WeldFieldKey) => boolean
  rootCauseTarget?: Extract<WorkflowRootCauseTarget, { kind: 'lnk-control' }>
  onRunRootCauseAction?: (action: WorkflowRootCauseAction) => void
  onDocumentDateSaved?: () => void
  onMessage?: (message: string) => void
}

export function PreHeatTreatmentResultManagerDialog({
  embedded = false,
  elevated = false,
  rows,
  registryMode,
  registryScope = 'all',
  readOnly = false,
  initialRelationId,
  isPending,
  pendingResultChanges,
  pendingResultCount,
  onStageResultChange,
  onSaveChanges,
  onResetChanges,
  serverPage,
  onClose,
  onStageChange,
  onOpenWorkflow,
  onCorrect,
  onDeleteRequest,
  onOpenDocument,
  onOpenJournalRows,
  onOpenPstoHistory,
  onCopyDocumentName,
  canOpenDocument,
  rootCauseTarget,
  onRunRootCauseAction,
  onDocumentDateSaved,
  onMessage,
}: PreHeatTreatmentResultManagerDialogProps) {
  const confirmPositionChange = useDocumentPositionChange()
  const [isEditing, setIsEditing] = useState(false)
  const { can } = useAccess()
  const deletePermissionReason = can('lnk.delete') ? '' : 'Нет права удаления в ЛНК. Обратитесь к администратору.'
  const saveCheckSettings = useSaveCheckSettings()
  const managerView = useWorkflowManagerView()
  const contextMenuRef = useRef<DialogContextMenuLayerHandle>(null)
  const [localSearch, setSearch] = useState('')
  const [isSearchPending, setIsSearchPending] = useState(false)
  const [localMethodFilter, setMethodFilter] = useState('')
  const [localRequestFilter, setRequestFilter] = useState<RequestFilter>('all')
  const [localResultFilter, setResultFilter] = useState<ResultFilter>('all')
  const search = serverPage?.filters.search ?? localSearch
  const methodFilter = serverPage?.filters.methodCode ?? localMethodFilter
  const requestFilter = serverPage?.filters.requestFilter ?? localRequestFilter
  const resultFilter = serverPage?.filters.resultFilter ?? localResultFilter
  const changeFilters = (patch: Partial<PreHeatTreatmentRegistryFilters>) => {
    const next = { search, methodCode: methodFilter, requestFilter, resultFilter, ...patch }
    setSearch(next.search)
    setMethodFilter(next.methodCode)
    setRequestFilter(next.requestFilter)
    setResultFilter(next.resultFilter)
    serverPage?.onFiltersChange(next)
  }
  const [dateEditorTarget, setDateEditorTarget] = useState<{ relationId: number; token: number } | null>(null)
  const entries = useMemo(() => buildEntries(rows, registryMode), [registryMode, rows])
  const documentReferences = useMemo(() => {
    if (registryScope !== 'selected') return undefined
    return rows.flatMap(row => PRE_HEAT_TREATMENT_LNK_METHODS.flatMap(method => {
      const field = getPreFieldKey(method.code, registryMode === 'request' ? 'requestName' : 'conclusionName')
      const reference = field ? getSystemDocumentReferenceForField(row, field) : null
      return reference ? [reference] : []
    }))
  }, [rows, registryMode, registryScope])
  const filteredEntries = useMemo(() => {
    const query = normalizeSearchText(search)
    return entries.filter((entry) => {
      if (methodFilter && entry.methodCode !== methodFilter) return false
      if (registryMode === 'request') {
        const completed = isFinalResult(entry.control.result)
        if (requestFilter === 'open' && completed) return false
        if (requestFilter === 'fixed' && !completed) return false
      } else if (resultFilter !== 'all' && text(entry.control.result).toLocaleLowerCase('ru-RU') !== resultFilter) {
        return false
      }
      if (!query) return true
      return normalizeSearchText([
        entry.row.projectTitle,
        entry.row.subtitleCode,
        entry.row.line,
        entry.row.spool,
        entry.row.joint,
        entry.methodCode,
        entry.control.requestName,
        entry.control.requestDate,
        entry.control.conclusionName,
        entry.control.conclusionDate,
        entry.control.result,
      ].join(' ')).includes(query)
    })
  }, [entries, methodFilter, registryMode, requestFilter, resultFilter, search])
  const pagination = usePagePagination({
    items: filteredEntries,
    defaultPageSize: 50,
    resetKeys: [methodFilter, registryMode, requestFilter, resultFilter, search],
  })
  const pageEntries = serverPage ? filteredEntries : pagination.pageItems
  const [selectedRelationId, setSelectedRelationId] = useState<number | null>(initialRelationId ?? null)
  const selectedEntry = useMemo(
    () => filteredEntries.find((entry) => entry.control.id === selectedRelationId)
      ?? filteredEntries[0]
      ?? null,
    [filteredEntries, selectedRelationId],
  )
  const positionKey = selectedEntry ? String(selectedEntry.control.id) : ''
  const version = String(selectedEntry?.row.rowVersion ?? '')
  const requestEditor = useWorkflowPositionDraft(positionKey, version, createRequestDraft(selectedEntry?.control))
  const requestDraft = requestEditor.value
  const editingRelationId = useRef<number | null>(null)
  const handleEditingChange = useCallback((open: boolean) => {
    editingRelationId.current = open ? selectedEntry?.control.id ?? null : null
    setIsEditing(open)
  }, [selectedEntry?.control.id])
  // Requisites remain a dedicated operation. Keep unsaved text when moving
  // between cards; result selection itself belongs to the shared batch state.
  const savedResult = createResultDraft(selectedEntry?.control)
  const resultEditor = useWorkflowPositionDraft(positionKey, version, { name: savedResult.name, date: savedResult.date })
  const selectedPendingResult = selectedEntry ? pendingResultChanges[String(selectedEntry.control.id)] : undefined
  const resultDraft = {
    ...resultEditor.value,
    result: selectedPendingResult?.result ?? text(selectedEntry?.control.result),
  }
  const changeResultDocumentDraft = resultEditor.change
  const activeDocumentEditor = registryMode === 'request' ? requestEditor : resultEditor
  const metadataBlocked = pendingResultCount > 0 || isPending
  const processSettings = useControlProcessSettings()
  const systemIndexSettings = useSystemIndexSettings()
  const getDisabledResultReason = (result: string) => selectedEntry ? [
    ...getLnkResultRestrictionReasons(selectedEntry.row, selectedEntry.methodCode, result, {
      systemIndexSettings, pvkGoodOnly: processSettings.pvkGoodOnly,
    }),
    readOnly ? 'История доступна только для просмотра.' : undefined,
    isPending ? 'Дождитесь сохранения изменений.' : undefined,
  ].filter(Boolean).join('\n') || undefined : undefined

  useEffect(() => {
    if (initialRelationId && entries.some((entry) => entry.control.id === initialRelationId)) {
      setSelectedRelationId(initialRelationId)
    }
  }, [entries, initialRelationId])
  useEffect(() => {
    if (selectedEntry && selectedEntry.control.id !== selectedRelationId) {
      setSelectedRelationId(selectedEntry.control.id)
    }
  }, [selectedEntry, selectedRelationId])
  const openContextMenu = (event: MouseEvent<HTMLElement>, entry: PreResultEntry) => {
    // The whole registry row is a button, not an embedded native control.
    if (event.target instanceof Element &&
      event.target.closest('input, textarea, select, button, [contenteditable="true"]') !== event.currentTarget) return
    setSelectedRelationId(entry.control.id)
    const point = getDialogMenuPoint(event)
    const managesResult = registryMode === 'result'
    const documentField = getPreFieldKey(
      entry.methodCode,
      managesResult ? 'conclusionName' : 'requestName',
    )
    const documentName = text(managesResult ? entry.control.conclusionName : entry.control.requestName)

    contextMenuRef.current?.open(buildManagerContextMenu({
      ...point,
      heading: `${text(entry.row.line) || '-'} · ${text(entry.row.joint) || '-'}`,
      description: `${entry.methodCode} до ТО · ${managesResult ? text(entry.control.result) : text(entry.control.requestName)}`,
      documentName,
      documentLabel: managesResult ? 'заключение до ТО' : 'заявку до ТО',
      rows: [entry.row],
      sourceLabel: `НК ${entry.methodCode} до ТО · стык ${text(entry.row.joint) || entry.row.id}`,
      actions: [
        {
          id: 'edit-entry',
          label: 'Внести изменения',
          icon: Pencil,
          disabled: isPending || readOnly || isSearchPending || Boolean(serverPage?.isLoading),
          onSelect: () => {
            setSelectedRelationId(entry.control.id)
            setDateEditorTarget((current) => ({
              relationId: entry.control.id,
              token: (current?.token ?? 0) + 1,
            }))
          },
        },
      ],
      openDocumentDisabledReason: !documentField
        ? 'Поле документа не найдено'
        : !canOpenDocument(documentField)
          ? 'Сначала загрузите шаблон этого документа в настройках документов'
          : null,
      onOpenDocument: () => {
        if (documentField) onOpenDocument(entry.row, documentField)
      },
      onCopyDocumentName,
      onOpenJournalRows,
      onOpenPstoHistory,
    }))
  }

  const selectedConclusionField = selectedEntry
    ? getPreFieldKey(selectedEntry.methodCode, 'conclusionName')
    : null
  const selectedRequestField = selectedEntry
    ? getPreFieldKey(selectedEntry.methodCode, 'requestName')
    : null
  const selectedDocumentField = registryMode === 'request' ? selectedRequestField : selectedConclusionField
  const selectedDocumentReference = selectedEntry && selectedDocumentField
    ? getSystemDocumentReferenceForField(selectedEntry.row, selectedDocumentField)
    : null
  const { jointCount, onCompositionLoaded } = useDocumentJointCount(JSON.stringify(selectedDocumentReference))
  const canMovePosition = !selectedDocumentReference || (jointCount ?? 0) > 1
  const resultDeleteReason = deletePermissionReason || (selectedEntry
    ? getPreHeatTreatmentResultRemovalBlockReason(
        selectedEntry.row,
        selectedEntry.control,
        saveCheckSettings,
      )
    : '')
  const requestDeleteReason = deletePermissionReason || (selectedEntry
    ? getPreHeatTreatmentRequestRemovalBlockReason(selectedEntry.row, selectedEntry.control)
    : '')
  const hasRequestChanges = Boolean(selectedEntry) && (
    (!selectedDocumentReference && requestDraft.date !== (parseDateLikeToIso(selectedEntry.control.requestDate) ?? '')) ||
    requestDraft.name !== text(selectedEntry.control.requestName)
  )
  const hasResultDocumentChanges = Boolean(selectedEntry) && (
    (!selectedDocumentReference && resultDraft.date !== (parseDateLikeToIso(selectedEntry.control.conclusionDate) ?? '')) ||
    resultDraft.name !== text(selectedEntry.control.conclusionName)
  )
  const resultRequisiteErrors = getDocumentRequisiteErrors({ name: resultDraft.name, date: resultDraft.date })

  const resultSaveControls = (<LnkResultManagerFooter
        pendingEntriesCount={pendingResultCount}
        isResultReplacementPending={isPending}
        saveDisabledReason={readOnly ? 'История доступна только для просмотра.' : undefined}
        onResetPendingChanges={onResetChanges}
        onSaveChanges={onSaveChanges}
      />
  )

  const content = (
    <>
      <DialogHeader
        title={registryMode === 'request'
          ? readOnly ? 'История заявок ЛНК до ТО' : registryScope === 'all' ? 'Все заявки ЛНК до ТО' : 'Заявки выбранных стыков ЛНК до ТО'
          : readOnly ? 'История результатов ЛНК до ТО' : registryScope === 'all' ? 'Все результаты ЛНК до ТО' : 'Результаты выбранных стыков ЛНК до ТО'}
        subtitle={readOnly
          ? 'Процесс выключен в настройках проекта. Документы и сохраненные данные доступны без изменений.'
          : registryMode === 'request'
            ? 'Найдите заявку, проверьте ее состав или выполните доступное действие.'
            : 'Выберите результат для просмотра. Для изменений нажмите «Редактировать».'}
        onClose={onClose}
        actions={onStageChange ? <LnkControlStageSwitch value="beforeHeatTreatment" onChange={(stage) => {
          if (stage === 'primary') onStageChange()
        }} /> : null}
      />
      <WorkflowManagerViews view={managerView} documents={{ choices: [{ key: `before-${registryMode}`, label: registryMode === 'request' ? 'Заявки ЛНК до ТО' : 'Заключения ЛНК до ТО', type: registryMode === 'request' ? 'lnkRequest' : 'lnkConclusion', stage: 'До ТО' }],
        references: documentReferences,
        disabled: metadataBlocked || readOnly,
        disabledReason: readOnly ? 'История доступна только для просмотра.' : pendingResultCount > 0 ? 'Сначала сохраните или отмените изменения результатов на вкладке «Стыки».' : undefined,
        onSaved: onDocumentDateSaved, onMessage, onRunRootCauseAction, onOpenJournalRows }}>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[360px_minmax(0,1fr)]">
        <aside className="flex min-h-0 flex-col overflow-y-auto border-b border-slate-200 bg-slate-50/70 lg:overflow-visible lg:border-b-0 lg:border-r">
          <div className="space-y-3 border-b border-slate-200 p-4">
            <Button className="w-full" onClick={onOpenWorkflow} disabled={isPending || readOnly}>
              <Plus className="mr-2 h-4 w-4" />
              {readOnly
                ? 'Процесс выключен'
                : registryMode === 'request' ? 'Новая заявка' : 'Внести результаты'}
            </Button>
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <BufferedFilterInput
                value={search}
                onPendingChange={setIsSearchPending}
                onValueChange={(search) => changeFilters({ search })}
                placeholder={registryMode === 'request'
                  ? 'Название, дата, стык или линия'
                  : 'Стык, линия, заявка или заключение'}
                className="h-10 bg-white pl-9"
              />
            </label>
            <Select
              aria-label="Вид контроля в реестре"
              value={methodFilter}
              onChange={(event) => changeFilters({ methodCode: event.target.value })}
            >
              <option value="">Все виды контроля</option>
              {PRE_HEAT_TREATMENT_LNK_METHODS.map((method) => (
                <option key={method.code} value={method.code}>{method.code}</option>
              ))}
            </Select>
            {registryMode === 'request' ? (
              <div className="grid grid-cols-3 rounded-md border border-slate-200 bg-white p-1 text-xs" role="group" aria-label="Фильтр заявок">
                {([
                  ['all', 'Все'],
                  ['open', 'Открытые'],
                  ['fixed', 'Закрытые'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={requestFilter === value}
                    onClick={() => changeFilters({ requestFilter: value })}
                    className={`min-h-8 rounded px-2 font-medium transition ${requestFilter === value
                      ? 'bg-sky-50 text-sky-800 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-4 rounded-md border border-slate-200 bg-white p-1 text-xs" role="group" aria-label="Фильтр результатов">
                {(['all', 'годен', 'ремонт', 'вырез'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={resultFilter === value}
                    onClick={() => changeFilters({ resultFilter: value })}
                    className={`min-h-8 rounded px-1.5 font-medium transition ${resultFilter === value
                      ? 'bg-sky-50 text-sky-800 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    {value === 'all' ? 'Все' : value}
                  </button>
                ))}
              </div>
            )}
            <div className="flex justify-between text-xs text-slate-500">
              <span>{serverPage ? 'Позиций на странице' : 'Найдено'}: {filteredEntries.length}</span>
              <span>{serverPage ? 'Стыков на странице' : 'Стыков в области'}: {rows.length}</span>
            </div>
          </div>
          <div className="flex min-h-0 flex-1 flex-col p-2">
            {serverPage?.error ? (
              <div role="alert" className="space-y-2 p-3 text-sm text-rose-800">
                <p>{serverPage.error}</p>
                <Button variant="outline" onClick={serverPage.onRetry}>Повторить загрузку</Button>
              </div>
            ) : serverPage?.isLoading ? (
              <RequestManagerEmptyState>Загрузка НК до ТО…</RequestManagerEmptyState>
            ) : pageEntries.length > 0 ? (
              <DialogVirtualizedRows
                items={pageEntries}
                estimateRowHeight={112}
                getItemKey={(entry) => entry.control.id}
                renderItem={(entry) => {
                  const selected = entry.control.id === selectedEntry?.control.id
                  return (
                    <button
                      key={entry.control.id}
                      type="button"
                      onClick={() => setSelectedRelationId(entry.control.id)}
                      onContextMenu={(event) => openContextMenu(event, entry)}
                      className={`mb-1 w-full rounded-md border px-3 py-3 text-left transition ${selected
                        ? 'border-sky-300 bg-white shadow-sm ring-1 ring-sky-100'
                        : 'border-transparent hover:border-slate-200 hover:bg-white'}`}
                    >
                      <span className="flex items-start justify-between gap-2">
                        <span className="min-w-0">
                          <strong className="block truncate text-sm text-slate-900">
                            {registryMode === 'request'
                              ? text(entry.control.requestName) || 'Заявка не указана'
                              : `${text(entry.row.line) || '-'} · ${text(entry.row.joint) || '-'}`}
                          </strong>
                          <span className="mt-0.5 block text-xs text-slate-500">
                            {registryMode === 'request'
                              ? `${formatDisplayDate(entry.control.requestDate)} · ${entry.methodCode}`
                              : `${entry.methodCode} до ТО`}
                          </span>
                        </span>
                        {registryMode === 'request' ? (
                          <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${isFinalResult(entry.control.result)
                            ? 'border-slate-200 bg-slate-100 text-slate-600'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
                            {isFinalResult(entry.control.result) ? 'Закрыта' : 'Открыта'}
                          </span>
                        ) : (
                          <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getLnkResultBadgeClass(entry.control.result)}`}>
                            {text(entry.control.result)}
                          </span>
                        )}
                      </span>
                      {registryMode === 'result' ? <LnkPendingResultBadge
                        result={pendingResultChanges[String(entry.control.id)] === null ? null : pendingResultChanges[String(entry.control.id)]?.result}
                        currentResult={text(entry.control.result)} /> : null}
                      <span className="mt-2 block truncate text-xs text-slate-600">
                        {registryMode === 'request'
                          ? `${text(entry.row.line) || '-'} · ${text(entry.row.joint) || '-'}`
                          : text(entry.control.conclusionName) || 'Заключение не указано'}
                      </span>
                      <span className="mt-1 block text-xs text-slate-400">
                        {registryMode === 'request'
                          ? entry.control.requestDate
                            ? formatDisplayDate(entry.control.requestDate)
                            : 'Дата заявки не указана'
                          : entry.control.conclusionDate
                            ? formatDisplayDate(entry.control.conclusionDate)
                            : 'Дата контроля не указана'}
                      </span>
                    </button>
                  )
                }}
                footer={null}
              />
            ) : (
              <RequestManagerEmptyState>
                {entries.length === 0
                  ? registryMode === 'request'
                    ? 'В выбранной области нет заявок ЛНК до ТО.'
                    : 'В выбранной области нет внесенных результатов ЛНК до ТО.'
                  : 'Позиции не найдены.'}
              </RequestManagerEmptyState>
            )}
          </div>
          {serverPage ? (
            <div className="space-y-2 border-t border-slate-200 p-3 text-xs text-slate-500">
              <p>Страница {serverPage.page + 1} · до 50 стыков. Поиск и фильтры — по всей выбранной области.</p>
              <div className="flex justify-between gap-2">
                <Button variant="outline" size="sm" disabled={serverPage.page === 0 || serverPage.isLoading || isPending}
                  onClick={() => serverPage.onPageChange(serverPage.page - 1)}>Предыдущие стыки</Button>
                <Button variant="outline" size="sm" disabled={!serverPage.hasMore || serverPage.isLoading || isPending}
                  onClick={() => serverPage.onPageChange(serverPage.page + 1)}>Следующие стыки</Button>
              </div>
            </div>
          ) : <DialogRowPagination
            totalCount={pagination.totalCount}
            firstItemNumber={pagination.firstItemNumber}
            lastItemNumber={pagination.lastItemNumber}
            page={pagination.page}
            pageCount={pagination.pageCount}
            pageSize={pagination.pageSize}
            onPreviousPage={pagination.goToPreviousPage}
            onNextPage={pagination.goToNextPage}
            onPageSizeChange={pagination.setPageSize}
            itemLabel="позиций"
          />}
        </aside>
        <main className="min-h-0 overflow-y-auto bg-white p-5 lg:p-6">
          {!selectedEntry ? (
            <div className="flex min-h-[420px] items-center justify-center">
              <RequestManagerEmptyState>Выберите позицию НК до ТО слева.</RequestManagerEmptyState>
            </div>
          ) : (
            <div className="space-y-5">
              <section className="border-b border-slate-200 pb-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-semibold text-sky-800">
                        {selectedEntry.methodCode} до ТО
                      </span>
                      {registryMode === 'request' ? (
                        <span className={`rounded-md border px-2 py-1 text-xs font-semibold ${isFinalResult(selectedEntry.control.result)
                          ? 'border-slate-200 bg-slate-100 text-slate-600'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
                          {isFinalResult(selectedEntry.control.result) ? 'Закрыта' : 'Открыта'}
                        </span>
                      ) : (
                        <span className={`rounded-md border px-2 py-1 text-xs font-semibold ${getLnkResultBadgeClass(selectedEntry.control.result)}`}>
                          {text(selectedEntry.control.result)}
                        </span>
                      )}
                      {registryMode === 'result' ? <LnkPendingResultBadge
                        result={selectedPendingResult === null ? null : selectedPendingResult?.result}
                        currentResult={text(selectedEntry.control.result)} /> : null}
                    </div>
                    <h2 className="break-words text-xl font-semibold text-slate-950">
                      {registryMode === 'request'
                        ? text(selectedEntry.control.requestName) || 'Заявка не указана'
                        : `${text(selectedEntry.row.line) || '-'} · ${text(selectedEntry.row.joint) || '-'}`}
                    </h2>
                    <p className="mt-1 text-sm text-slate-500">
                      {registryMode === 'request'
                        ? `Стык: ${text(selectedEntry.row.line) || '-'} · ${text(selectedEntry.row.joint) || '-'} · Проект: ${text(selectedEntry.row.projectTitle) || '-'}`
                        : `Проект: ${text(selectedEntry.row.projectTitle) || '-'} · Шифр: ${text(selectedEntry.row.subtitleCode) || '-'}`}
                      <MetaSeparator /><JointConnectionTypeMeta row={selectedEntry.row} />
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {registryMode === 'request' ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!selectedRequestField || !canOpenDocument(selectedRequestField)}
                        onClick={() => {
                          if (selectedRequestField) onOpenDocument(selectedEntry.row, selectedRequestField)
                        }}
                      >
                        <FileSpreadsheet className="mr-2 h-4 w-4" />
                        Открыть документ
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={!selectedConclusionField || !canOpenDocument(selectedConclusionField)}
                        onClick={() => {
                          if (selectedConclusionField) onOpenDocument(selectedEntry.row, selectedConclusionField)
                        }}
                      >
                        <FileSpreadsheet className="mr-2 h-4 w-4" />
                        Открыть документ
                      </Button>
                    )}
                  </div>
                </div>
              </section>
              <DocumentConnectionsButton reference={selectedDocumentReference} />
              <ManagerEditPanel key={`${registryMode}:${selectedEntry.control.id}`}
                onEditingChange={handleEditingChange}
                defaultOpen={editingRelationId.current === selectedEntry.control.id}
                title={registryMode === 'request' ? 'Заявка и выбранная позиция' : 'Результат и заключение'} disabled={readOnly || isSearchPending || Boolean(serverPage?.isLoading)}
                requestToken={dateEditorTarget?.relationId === selectedEntry.control.id ? dateEditorTarget.token
                  : rootCauseTarget?.rowId === selectedEntry.row.id && rootCauseTarget.methodCode === selectedEntry.methodCode &&
                    (!rootCauseTarget.relationId || rootCauseTarget.relationId === selectedEntry.control.id)
                    ? `${rootCauseTarget.documentPart}:${rootCauseTarget.focus}` : undefined}
                summary={<p className="break-words text-sm text-slate-600">
                  {registryMode === 'request' ? text(selectedEntry.control.requestName) : text(selectedEntry.control.conclusionName)}
                  {' · '}{formatDisplayDate(registryMode === 'request' ? selectedEntry.control.requestDate : selectedEntry.control.conclusionDate) || 'Дата не указана'}
                </p>}>
                {activeDocumentEditor.stale ? <div role="alert" className="text-sm text-amber-800">
                  Стык изменён другим пользователем. Ваши правки остались в форме.{' '}
                  <Button variant="outline" size="sm" onClick={activeDocumentEditor.reset}>Загрузить текущие реквизиты</Button>
                </div> : null}
                {selectedDocumentReference ? <WorkflowDocumentLink reference={selectedDocumentReference}
                  onOpen={managerView.openDocument} onCompositionLoaded={onCompositionLoaded} focusDate={rootCauseTarget?.documentPart === (registryMode === 'request' ? 'request' : 'conclusion') && rootCauseTarget?.focus === 'date'} /> : null}
              {registryMode === 'request' ? (
                <section className="rounded-md border border-slate-200 bg-slate-50/60 p-4">
                <h3 className="text-sm font-semibold text-slate-900">Редактирование позиции заявки · {text(selectedEntry.row.joint)} · {selectedEntry.methodCode}</h3>
                <p className="mt-1 text-xs leading-5 text-slate-500">Изменения относятся только к выбранной позиции. Другое название перенесёт её в отдельную заявку или присоединит к существующей с теми же реквизитами. Остальные позиции сохраняются в прежней заявке.</p>

                <div className={`mt-4 grid gap-3 ${selectedDocumentReference ? '' : 'md:grid-cols-[180px_minmax(280px,1fr)]'}`}>
                  {!selectedDocumentReference ? (
                    <label className="space-y-1.5 text-xs font-medium text-slate-600">
                      <span>Дата заявки</span>
                      <Input
                        type="date"
                        value={requestDraft.date}
                        autoFocus={rootCauseTarget?.focus === 'date'}
                        disabled={isPending || readOnly}
                        onChange={(event) => requestEditor.change({ date: event.target.value })}
                      />
                    </label>
                  ) : null}
                  {canMovePosition ? <label className="space-y-1.5 text-xs font-medium text-slate-600">
                    <span>Заявка только этого стыка</span>
                    <Input
                      value={requestDraft.name}
                      disabled={isPending || readOnly}
                      onChange={(event) => requestEditor.change({ name: event.target.value })}
                    />
                  </label> : null}
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                  <p className="max-w-2xl text-xs leading-5 text-slate-500">
                    {deletePermissionReason && !readOnly
                      ? deletePermissionReason
                      : 'Заявку можно исправить при сохранении хронологии. Для удаления сначала удалите результат этого вида НК.'}
                  </p>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100"
                      disabled={isPending || readOnly || Boolean(requestDeleteReason)}
                      title={readOnly ? 'История доступна только для просмотра.' : requestDeleteReason || undefined}
                      onClick={() => onDeleteRequest(selectedEntry.row, selectedEntry.control)}
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      Удалить заявку
                    </Button>
                    {canMovePosition ? <Button
                      type="button"
                      disabled={isPending || requestEditor.stale || readOnly || !hasRequestChanges || !requestDraft.date || !requestDraft.name}
                      onClick={() => void confirmPositionChange({
                        previousName: text(selectedEntry.control.requestName), nextName: requestDraft.name,
                        position: `${text(selectedEntry.row.line)} · ${text(selectedEntry.row.joint)} · ${selectedEntry.methodCode} до ТО`,
                        save: () => onCorrect({
                        relationId: selectedEntry.control.id,
                        expectedVersion: requestEditor.version,
                        stage: 'request',
                        action: 'update',
                        requestDate: requestDraft.date,
                        requestName: requestDraft.name,
                      }) })}
                    >
                      Изменить заявку этого стыка
                    </Button> : null}
                  </div>
                </div>
                </section>
              ) : null}
              {registryMode === 'result' ? (
                <section className="rounded-md border border-slate-200 bg-slate-50/60 p-4">
                  <h3 className="text-sm font-semibold text-slate-900">Редактирование результата стыка · {text(selectedEntry.row.joint)} · {selectedEntry.methodCode}</h3>
                  <p className="mt-1 text-xs leading-5 text-slate-500">Изменения применяются только к выбранной позиции. Результаты остальных стыков сохраняются.</p>

                  <div className="mt-4 grid gap-4 rounded-lg border border-slate-200 bg-white p-4 lg:grid-cols-2">
                    <div className="min-w-0 space-y-2">
                      <WorkflowResultOptionPicker compact label="Результат выбранного стыка"
                        value={resultDraft.result} options={PRE_HEAT_TREATMENT_RESULT_OPTIONS}
                        restrictionHelpHref={getSystemRuleSettingsHref('СП-07')}
                        getDisabledReason={getDisabledResultReason}
                        onChange={(result) => onStageResultChange(selectedEntry.row, selectedEntry.control, {
                          result, conclusionName: text(selectedEntry.control.conclusionName),
                          conclusionDate: parseDateLikeToIso(selectedEntry.control.conclusionDate) ?? '',
                        })} />
                      <p className="text-xs leading-5 text-slate-500">Выберите новый результат и нажмите «Сохранить изменения» в этом блоке.</p>
                    </div>
                    <div className="min-w-0 space-y-2 border-t border-slate-200 pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-0">
                      <Button type="button" variant="outline" size="sm"
                        className="gap-2 border-rose-200 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                        disabled={isPending || readOnly || selectedPendingResult === null || Boolean(resultDeleteReason)}
                        title={readOnly ? 'История доступна только для просмотра.' : resultDeleteReason || 'Удаление будет применено после сохранения и подтверждения.'}
                        onClick={() => onStageResultChange(selectedEntry.row, selectedEntry.control, null)}>
                        <Trash2 className="h-3.5 w-3.5" />
                        {selectedPendingResult === null ? 'Будет удалён' : 'Удалить результат'}
                      </Button>
                      <p className={`text-xs leading-5 ${resultDeleteReason ? 'text-amber-700' : 'text-slate-500'}`}>
                        {resultDeleteReason || 'После сохранения и подтверждения у этой позиции очистятся результат, дата контроля и заключение.'}
                      </p>
                    </div>
                  </div>
                  {canMovePosition ? <details className="mt-4 rounded-md border border-slate-200 bg-white p-3"
                    open={!selectedDocumentReference || rootCauseTarget?.focus === 'name'}>
                    <summary className="cursor-pointer text-sm font-medium text-slate-700">
                      <span className="inline-flex items-center gap-2">Изменить заключение только этого стыка
                        {selectedDocumentReference ? <ConclusionPositionChangeHelp /> : null}
                      </span>
                    </summary>
                    <div className="mt-3 space-y-3">
                      <p className="text-xs leading-5 text-slate-500">Другое название перенесёт только эту позицию в отдельный документ или присоединит к существующему с теми же реквизитами. Остальные позиции останутся в прежнем документе.</p>
                      {!selectedDocumentReference ? <label className="block space-y-1.5 text-xs font-medium text-slate-600">
                        <span>Дата контроля</span>
                        <Input type="date" value={resultDraft.date} aria-invalid={!resultDraft.date}
                          className="aria-invalid:border-rose-400" autoFocus={rootCauseTarget?.focus === 'date'}
                          disabled={metadataBlocked || readOnly}
                          onChange={(event) => changeResultDocumentDraft({ date: event.target.value })} />
                      </label> : null}
                      <label className="block space-y-1.5 text-xs font-medium text-slate-600">
                        <span>Заключение только этого стыка</span>
                        <Input value={resultDraft.name} aria-invalid={!resultDraft.name.trim()}
                          className="aria-invalid:border-rose-400" disabled={metadataBlocked || readOnly}
                          onChange={(event) => changeResultDocumentDraft({ name: event.target.value })} />
                      </label>
                      {hasResultDocumentChanges && resultRequisiteErrors.length > 0 ? <p className="whitespace-pre-line text-xs text-rose-700" role="alert">{resultRequisiteErrors.join('\n')}</p> : null}
                      {pendingResultCount > 0 ? <p className="text-xs text-amber-700">Сначала сохраните или отмените изменения результатов, затем исправляйте реквизиты.</p> : null}
                      <Button type="button" disabled={metadataBlocked || resultEditor.stale || readOnly || !hasResultDocumentChanges || resultRequisiteErrors.length > 0}
                        onClick={() => void confirmPositionChange({
                          previousName: text(selectedEntry.control.conclusionName), nextName: resultDraft.name,
                          position: `${text(selectedEntry.row.line)} · ${text(selectedEntry.row.joint)} · ${selectedEntry.methodCode} до ТО`,
                          save: () => onCorrect({ relationId: selectedEntry.control.id,
                            expectedVersion: resultEditor.version, stage: 'result', action: 'update',
                            result: text(selectedEntry.control.result), conclusionDate: resultDraft.date, conclusionName: resultDraft.name,
                          }),
                        })}>Изменить заключение этого стыка</Button>
                    </div>
                  </details> : null}
                  {resultSaveControls}
                </section>
              ) : null}
              </ManagerEditPanel>
            </div>
          )}
          {registryMode === 'result' && pendingResultCount > 0 && (!selectedEntry || !isEditing) ? (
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

function buildEntries(rows: WeldRow[], registryMode: PreHeatTreatmentRegistryMode): PreResultEntry[] {
  return rows.flatMap((row) => getPreHeatTreatmentControls(row).flatMap((control) => {
    const methodCode = text(control.method).toLocaleUpperCase('ru-RU')
    const belongsToRegistry = registryMode === 'request'
      ? Boolean(
          text(control.requestName) ||
          text(control.requestDate) ||
          text(control.result) ||
          text(control.conclusionDate) ||
          text(control.conclusionName),
        )
      : isFinalResult(control.result)
    return isPreHeatTreatmentLnkMethodCode(methodCode) && belongsToRegistry
      ? [{ row, control, methodCode }]
      : []
  }))
}

function getPreFieldKey(
  methodCode: PreHeatTreatmentLnkMethodCode,
  valueKey: 'requestName' | 'conclusionName',
) {
  return PRE_HEAT_TREATMENT_REPORT_FIELDS.find(
    (field) => field.methodCode === methodCode && field.valueKey === valueKey,
  )?.fieldKey ?? null
}

function createRequestDraft(control?: PreHeatTreatmentControlRecord) {
  return {
    date: parseDateLikeToIso(control?.requestDate) ?? '',
    name: text(control?.requestName),
  }
}

function createResultDraft(control?: PreHeatTreatmentControlRecord) {
  return {
    result: text(control?.result),
    date: parseDateLikeToIso(control?.conclusionDate) ?? '',
    name: text(control?.conclusionName),
  }
}

function isFinalResult(value: unknown) {
  return PRE_HEAT_TREATMENT_RESULT_OPTIONS.includes(
    text(value).toLocaleLowerCase('ru-RU') as (typeof PRE_HEAT_TREATMENT_RESULT_OPTIONS)[number],
  )
}

function text(value: unknown) {
  return String(value ?? '').trim()
}
