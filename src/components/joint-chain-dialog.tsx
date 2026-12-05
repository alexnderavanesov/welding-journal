import { useWorkspaceQueryValue, useWorkspaceUpdate, useWorkspaceParam } from '@/lib/workspace-navigation'
import { useAccess } from '@/lib/security-context'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { CoilRestorationHistory } from './coil-restoration-dialog'
import { GitFork, History, ListTodo, LoaderCircle, RotateCcw, ShieldAlert, X } from 'lucide-react'

import { DialogCloseFooter } from '@/components/dialog-close-footer'
import { DialogInlineEmptyState } from '@/components/dialog-inline-empty-state'
import { JointChainCard } from '@/components/joint-chain-card'
import { JointHistoryOverview } from '@/components/joint-history-overview'
import {
  JointDispatcherTasksPanel,
  type JointDispatcherTaskActionHandler,
} from '@/components/joint-dispatcher-tasks-panel'
import { LargeDialogShell } from '@/components/large-dialog-shell'
import { LinePictureOverview } from '@/components/line-picture-overview'
import { RemoteLinePicture } from '@/components/remote-line-picture'
import { Button } from '@/components/ui/button'
import type { ControlProcessSettings } from '@/lib/control-process-settings'
import type {
  RepeatedJointCreateTask,
  RepeatedJointRenameTask,
  RepeatedJointTask,
  WeldRow,
} from '@/lib/dispatcher-types'
import { getJointChainSubtitle, isUnofficialJoint } from '@/lib/joint-display'
import { getUnofficialDuplicateControlBlockReason } from '@/lib/duplicate-control-officiality'
import { buildChainActualityGroups } from '@/lib/chain-actuality'
import { isRevisionNotActual } from '@/lib/revision-actuality'
import { hasRejectedLnkResult } from '@/lib/lnk-status'
import {
  getJointBranchRows,
  getJointCoilRelations,
  type JointCoilTransition,
} from '@/lib/joint-chain-transitions'
import type { JointNextAction } from '@/lib/joint-next-actions'
import type { JointPictureTab } from '@/lib/joint-picture-navigation'
import { buildJointPictureTaskCollection } from '@/lib/joint-picture-tasks'
import type { WeldFieldKey } from '@/lib/weld-fields'
import { getDispatcherTasksForLinePicture } from '@/lib/dispatcher-task-row-codes'
import type { WeldJointChainEarlyCoilCandidate } from '@/server/weld-contracts'

type JointChainDialogProps = {
  record: WeldRow
  initialTab: JointPictureTab
  focusedTaskKey?: string | null
  rows: WeldRow[]
  chainNotice?: string
  transitions: JointCoilTransition[]
  earlyCoilCandidates: WeldJointChainEarlyCoilCandidate[]
  dispatcherTasks: RepeatedJointTask[]
  taskContextRevision?: number | null
  taskContextPending?: boolean
  taskContextError?: string
  controlProcessSettings?: Pick<ControlProcessSettings, 'preHeatTreatmentMode'>
  errorMessage: string | null
  isLoading: boolean
  onClose: () => void
  onOpenBase: (row: WeldRow) => void
  onOpenRow: (row: WeldRow) => void
  onOpenDocument: (row: WeldRow, fieldKey: WeldFieldKey) => void
  onOpenReport: (row: WeldRow, report: 'weldingJournal' | 'lnk' | 'heatTreatment') => void
  onOpenLineInDispatcher: (row: WeldRow) => void
  onEditRow: (row: WeldRow) => void
  onOpenCoilCorrection?: (row: WeldRow) => void
  onRunNextAction: (row: WeldRow, action: JointNextAction) => void
  onRunDispatcherTaskAction: JointDispatcherTaskActionHandler
  canCreateRepeatedJoint: boolean
  isRepeatedJointPending: boolean
  onCreateRepeatedJoint: (task: RepeatedJointCreateTask) => void
  canRenameRepeatedJoint: boolean
  isRenameRepeatedJointPending: boolean
  onRenameRepeatedJoint: (task: RepeatedJointRenameTask) => void
  canCreateEarlyCoil: boolean
  isEarlyCoilPending: boolean
  onCreateEarlyCoil: (row: WeldRow, candidate: WeldJointChainEarlyCoilCandidate) => void
  onOpenOfficiality: (row: WeldRow, officiality: 'official' | 'unofficial') => void
  onRetry: () => void
}

export function JointChainDialog({
  record,
  initialTab,
  focusedTaskKey: initialTaskKey,
  rows,
  chainNotice,
  transitions,
  earlyCoilCandidates,
  dispatcherTasks,
  taskContextRevision,
  taskContextPending,
  taskContextError,
  controlProcessSettings,
  errorMessage,
  isLoading,
  onClose,
  onOpenBase,
  onOpenRow,
  onOpenDocument,
  onOpenReport,
  onOpenLineInDispatcher,
  onEditRow,
  onOpenCoilCorrection,
  onRunNextAction,
  onRunDispatcherTaskAction,
  canCreateRepeatedJoint,
  isRepeatedJointPending,
  onCreateRepeatedJoint,
  canRenameRepeatedJoint,
  isRenameRepeatedJointPending,
  onRenameRepeatedJoint,
  canCreateEarlyCoil,
  isEarlyCoilPending,
  onCreateEarlyCoil,
  onOpenOfficiality,
  onRetry,
}: JointChainDialogProps) {
  const { can } = useAccess()
  const [selectedRowId, setSelectedRowId] = useState(record.id)
  const update = useWorkspaceUpdate()
  const taskAddress = useWorkspaceQueryValue('pictureTask')
  const focusedTaskKey = taskAddress && taskAddress.length <= 2000 ? taskAddress : initialTaskKey
  const [pictureMode, setPictureMode] = useWorkspaceParam<JointPictureTab>('jointTab', ['joint', 'actions', 'line'], initialTab)
  function selectRow(row: WeldRow) {
    setSelectedRowId(row.id)
    update({ joint: String(row.id), jointTab: pictureMode, pictureTask: null })
  }
  const [remoteLineCount, setRemoteLineCount] = useState<{ rowId: number; revision: number | null | undefined; total: number } | null>(null)
  const selectedRow = rows.find((row) => row.id === selectedRowId)
    ?? rows.find((row) => row.id === record.id)
    ?? rows[0]
    ?? record
  const branchRows = getJointBranchRows(rows, selectedRow)
  const physicalRoot = rows.find(row => row.id === selectedRow.programChainState?.physicalRootId) ?? selectedRow
  const coilParent = rows.find(row => row.id === physicalRoot.programChainState?.coilParentId)
  const hasCoilCorrection = (root: WeldRow) => root.programChainState?.replacedByCoil || rows.some(row =>
    row.programChainState?.coilParentId === root.id || (row.id === root.id || row.programChainState?.physicalRootId === root.id) && row.earlyCoilDecisionAccepted)
  const correctionRoot = hasCoilCorrection(physicalRoot) ? physicalRoot : coilParent && hasCoilCorrection(coilParent) ? coilParent : null
  const actualityGroups = useMemo(() => buildChainActualityGroups(rows).groups, [rows])
  const actualityGroup = actualityGroups.find(group => group.rows.some(row => row.id === selectedRow.id))
  const hasInactiveHistory = actualityGroup?.rows.some(row => isRevisionNotActual(row.revisionActuality))
  const relations = getJointCoilRelations(selectedRow, rows, transitions)
  const branchRowIds = new Set(branchRows.map((row) => row.id))
  const repeatedJointCreateTasks = dispatcherTasks.filter(
    (task): task is RepeatedJointCreateTask => task.kind === 'create' && branchRowIds.has(task.row.id),
  )
  const repeatedJointRenameTasks = dispatcherTasks.filter(
    (task): task is RepeatedJointRenameTask => task.kind === 'rename' && branchRowIds.has(task.row.id),
  )
  const earlyCoilCandidate = earlyCoilCandidates.find((candidate) =>
    branchRowIds.has(candidate.sourceRowId),
  ) ?? null
  const hasSelectedRowContinuationAction = repeatedJointCreateTasks.some(
    (task) => task.row.id === selectedRow.id,
  ) || dispatcherTasks.some(
    (task) => task.kind === 'coil' && task.row.id === selectedRow.id,
  )
  const hasOfficialityAction = hasSelectedRowContinuationAction && (
    isUnofficialJoint(selectedRow) || hasRejectedLnkResult(selectedRow)
  )
  const hasChainContinuationAction = (
    (canCreateRepeatedJoint && repeatedJointCreateTasks.length > 0) ||
    (canRenameRepeatedJoint && repeatedJointRenameTasks.length > 0) ||
    (canCreateEarlyCoil && Boolean(earlyCoilCandidate)) ||
    hasOfficialityAction
  )
  const dispatcherTaskCodes = String(selectedRow.activeDispatcherTasks ?? '').trim() ||
    String(selectedRow.dispatcherTasks ?? '').trim()
  const jointTaskCollection = buildJointPictureTaskCollection({
    row: selectedRow,
    tasks: dispatcherTasks,
    fallbackCodes: dispatcherTaskCodes,
  })
  const lineTaskCount = getDispatcherTasksForLinePicture(dispatcherTasks, selectedRow).length
  const remoteLineTaskCount = remoteLineCount?.rowId === selectedRow.id && remoteLineCount.revision === taskContextRevision
    ? remoteLineCount.total : null
  const setRemoteLineTaskCount = useCallback((total: number) => {
    setRemoteLineCount({ rowId: selectedRow.id, revision: taskContextRevision, total })
  }, [selectedRow.id, taskContextRevision])

  useEffect(() => {
    setSelectedRowId(record.id)
  }, [record.id, initialTab, focusedTaskKey])

  return (
    <LargeDialogShell onEscape={onClose} ariaLabel={`Картина стыка ${String(selectedRow.joint ?? '-').trim() || '-'}`}
      maxWidthClassName="max-w-[1180px]"
      maxHeightClassName="h-full max-h-none"
      overlayClassName="z-[70] bg-slate-950/25 !items-stretch !justify-end !px-0 !py-0"
      panelRadiusClassName="rounded-l-lg rounded-r-none"
      panelShadowClassName="shadow-[-18px_0_45px_-20px_rgba(15,23,42,0.35)]"
      panelClassName="ml-auto !h-full !max-h-none border-y-0 border-r-0"
    >
      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900">
            Картина стыка {String(selectedRow.joint ?? '-').trim() || '-'}
          </h2>
          <p className="mt-1 text-sm text-slate-500">{getJointChainSubtitle(selectedRow)}</p>
          {can('history.joint') && can('welding.view') ? <a href={`/activity?jointId=${selectedRow.id}`} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-sm text-sky-700 underline">История изменений</a> : null}
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть картину">
          <X className="h-4 w-4" />
        </Button>
      </div>

      <JointPictureTabs
        activeTab={pictureMode}
        actionCount={taskContextPending || taskContextError ? null : jointTaskCollection.totalCount}
        lineTaskCount={taskContextRevision !== undefined ? remoteLineTaskCount : lineTaskCount}
        onChange={setPictureMode}
      />

      {chainNotice && pictureMode !== 'line' ? (
        <p role="status" className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
          Показана история выбранной записи №{selectedRow.id}. {chainNotice}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-hidden">
        {pictureMode === 'line' ? (
          <main
            id="joint-picture-panel-line"
            role="tabpanel"
            aria-labelledby="joint-picture-tab-line"
            className="h-full min-h-0 overflow-y-auto px-5 py-4"
          >
            {taskContextRevision !== undefined ? <RemoteLinePicture
              row={selectedRow} revision={taskContextRevision} onTotal={setRemoteLineTaskCount}
              contextError={taskContextError}
              onRunAction={onRunDispatcherTaskAction} onRetry={onRetry}
              onOpenInDispatcher={() => onOpenLineInDispatcher(selectedRow)}
              highlightedTaskKey={selectedRow.id === record.id ? focusedTaskKey : null}
            /> : <LinePictureOverview
              row={selectedRow}
              tasks={dispatcherTasks}
              onRunAction={onRunDispatcherTaskAction}
              onOpenInDispatcher={() => onOpenLineInDispatcher(selectedRow)}
              highlightedTaskKey={selectedRow.id === record.id ? focusedTaskKey : null}
            />}
          </main>
        ) : isLoading || taskContextPending ? (
          <div className="p-5">
            <DialogInlineEmptyState>
              <span className="inline-flex items-center gap-2">
                <LoaderCircle className="h-4 w-4 animate-spin" />
                Загружаем историю и действия стыка...
              </span>
            </DialogInlineEmptyState>
          </div>
        ) : errorMessage || taskContextError ? (
          <div className="p-5">
            <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-5 text-center">
              <p className="text-sm font-medium text-rose-800">Не удалось загрузить историю и действия стыка.</p>
              <p className="mt-1 text-xs text-rose-700">{errorMessage || taskContextError}</p>
              <Button type="button" variant="outline" size="sm" className="mt-3 gap-2 bg-white" onClick={onRetry}>
                <RotateCcw className="h-4 w-4" />
                Повторить
              </Button>
            </div>
          </div>
        ) : rows.length === 0 ? (
          <div className="p-5">
            <DialogInlineEmptyState>По этому стыку история не найдена.</DialogInlineEmptyState>
          </div>
        ) : (
          <div className="grid h-full min-h-0 lg:grid-cols-[380px_minmax(0,1fr)]">
            <aside className="flex min-h-0 flex-col overflow-y-auto border-b border-slate-200 bg-slate-50/70 p-4 lg:border-b-0 lg:border-r">
              <div>
                <div className="mb-2 text-xs font-semibold uppercase text-slate-500">{branchRows.length === 1 ? 'Стык' : 'Цепочка ремонта и выреза'}</div>
                {hasInactiveHistory ? <section aria-label="Актуальность по ИЗМу" className="mb-3 text-sm text-slate-600">
                  <p>{actualityGroup?.mixed
                    ? 'Актуальность записей различается. Измените её в карточке стыка в сварочном журнале.'
                    : actualityGroup?.rows.length === 1 ? 'Стык неактуален по ИЗМу.' : 'Все записи цепочки неактуальны по ИЗМу.'}</p>
                </section> : null}
                {!chainNotice && onOpenCoilCorrection && correctionRoot ? <Button className="mb-2" variant="outline" size="sm" onClick={() => onOpenCoilCorrection(correctionRoot)}>Исправить ошибочную катушку</Button> : null}
                {physicalRoot.programChainState ? <CoilRestorationHistory key={physicalRoot.id} rootId={physicalRoot.id} /> : null}
                <div className="space-y-2">
                  {branchRows.map((row, index) => (
                    <JointChainCard
                      key={row.id}
                      row={row}
                      index={index}
                      isCurrent={row.id === selectedRow.id}
                      onOpenRow={onOpenRow}
                      onSelect={selectRow}
                    />
                  ))}
                </div>
                {pictureMode === 'joint' && !chainNotice && hasChainContinuationAction ? (
                  <ChainContinuationActionsPanel
                    selectedRow={selectedRow}
                    repeatedJointTasks={canCreateRepeatedJoint ? repeatedJointCreateTasks : []}
                    repeatedJointRenameTasks={canRenameRepeatedJoint ? repeatedJointRenameTasks : []}
                    earlyCoilCandidate={canCreateEarlyCoil ? earlyCoilCandidate : null}
                    showOfficialityAction={hasOfficialityAction}
                    rows={rows}
                    isRepeatedJointPending={isRepeatedJointPending}
                    isRenameRepeatedJointPending={isRenameRepeatedJointPending}
                    isEarlyCoilPending={isEarlyCoilPending}
                    onCreateRepeatedJoint={onCreateRepeatedJoint}
                    onRenameRepeatedJoint={onRenameRepeatedJoint}
                    onCreateEarlyCoil={onCreateEarlyCoil}
                    onOpenOfficiality={onOpenOfficiality}
                  />
                ) : null}
              </div>
              <div className="mt-auto">
                {relations.outgoing?.targetRowIds.some(Boolean) ? (
                  <CoilContinuationPanel
                    transition={relations.outgoing}
                    rows={rows}
                    onSelect={selectRow}
                  />
                ) : null}
                <JointBranchRelations
                  relations={relations}
                  onSelect={selectRow}
                />
              </div>
            </aside>
            <main
              id={`joint-picture-panel-${pictureMode}`}
              role="tabpanel"
              aria-labelledby={`joint-picture-tab-${pictureMode}`}
              className="min-h-0 overflow-y-auto px-5 py-4"
            >
              {pictureMode === 'actions' ? (
                <JointDispatcherTasksPanel
                  row={selectedRow}
                  tasks={dispatcherTasks}
                  fallbackCodes={dispatcherTaskCodes}
                  onRunAction={chainNotice ? undefined : onRunDispatcherTaskAction}
                  highlightedTaskKey={selectedRow.id === record.id ? focusedTaskKey : null}
                />
              ) : (
                <JointHistoryOverview
                  row={selectedRow}
                  dispatcherTasks={dispatcherTasks}
                  controlProcessSettings={controlProcessSettings}
                  onOpenDocument={onOpenDocument}
                  onOpenReport={onOpenReport}
                  onShowInReport={onOpenBase}
                  onEditRow={onEditRow}
                  onRunNextAction={chainNotice ? undefined : onRunNextAction}
                  onOpenTasks={() => setPictureMode('actions')}
                />
              )}
            </main>
          </div>
        )}
      </div>

      <DialogCloseFooter onClose={onClose} borderClassName="border-slate-200" />
    </LargeDialogShell>
  )
}

function JointPictureTabs({
  activeTab,
  actionCount,
  lineTaskCount,
  onChange,
}: {
  activeTab: JointPictureTab
  actionCount: number | null
  lineTaskCount: number | null
  onChange: (tab: JointPictureTab) => void
}) {
  const tabs = [
    { id: 'joint' as const, label: 'Стык', icon: History, count: null },
    { id: 'actions' as const, label: 'Требует действия', icon: ShieldAlert, count: actionCount },
    { id: 'line' as const, label: 'Картина линии', icon: ListTodo, count: lineTaskCount },
  ]

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const direction = event.key === 'ArrowRight' ? 1 : -1
    const nextIndex = (index + direction + tabs.length) % tabs.length
    const nextTab = tabs[nextIndex]!
    onChange(nextTab.id)
    document.getElementById(`joint-picture-tab-${nextTab.id}`)?.focus()
  }

  return (
    <div className="overflow-x-auto border-y border-slate-200 bg-slate-50/70 px-5">
      <div className="flex min-w-max" role="tablist" aria-label="Разделы картины стыка">
        {tabs.map((tab, index) => {
          const Icon = tab.icon
          const selected = tab.id === activeTab
          return (
            <button
              key={tab.id}
              id={`joint-picture-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-label={tab.count === null ? tab.label : `${tab.label} · ${tab.count}`}
              aria-selected={selected}
              aria-controls={`joint-picture-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className={selected
                ? 'flex h-11 items-center gap-2 border-b-2 border-sky-600 px-3 text-sm font-semibold text-sky-900'
                : 'flex h-11 items-center gap-2 border-b-2 border-transparent px-3 text-sm font-medium text-slate-600 hover:border-slate-300 hover:bg-white/70 hover:text-slate-900'}
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
              {tab.count !== null ? (
                <span aria-hidden="true" className={selected
                  ? 'rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800'
                  : 'rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-600'}>
                  {tab.count}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function CoilContinuationPanel({
  transition,
  rows,
  onSelect,
}: {
  transition: JointCoilTransition
  rows: WeldRow[]
  onSelect: (row: WeldRow) => void
}) {
  const targetRows = transition.targetRowIds.map((rowId) =>
    rowId ? rows.find((row) => row.id === rowId) ?? null : null,
  )
  return (
    <section className={COIL_RELATION_PANEL_CLASS_NAME} aria-label="Продолжение цепочки катушкой">
      <div className="flex items-start gap-2.5">
        <GitFork className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">Стык превратился в катушку</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            После {transition.sourceJoint || transition.parentBranchJoint} созданы две новые ветки
            {transition.mode === 'early-decision' ? ' по принятому досрочному решению' : ''}.
          </p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {transition.targetJoints.map((joint, index) => {
          const row = targetRows[index]
          return (
            <Button
              key={joint}
              type="button"
              size="sm"
              variant="outline"
              className="h-8 min-w-0 border-sky-200 bg-white px-2 text-xs font-semibold text-sky-800 hover:bg-sky-50"
              disabled={!row}
              onClick={() => row && onSelect(row)}
            >
              <span className="truncate">{joint}</span>
            </Button>
          )
        })}
      </div>
    </section>
  )
}

function ChainContinuationActionsPanel({
  selectedRow,
  repeatedJointTasks,
  repeatedJointRenameTasks,
  earlyCoilCandidate,
  showOfficialityAction,
  rows,
  isRepeatedJointPending,
  isRenameRepeatedJointPending,
  isEarlyCoilPending,
  onCreateRepeatedJoint,
  onRenameRepeatedJoint,
  onCreateEarlyCoil,
  onOpenOfficiality,
}: {
  selectedRow: WeldRow
  repeatedJointTasks: RepeatedJointCreateTask[]
  repeatedJointRenameTasks: RepeatedJointRenameTask[]
  earlyCoilCandidate: WeldJointChainEarlyCoilCandidate | null
  showOfficialityAction: boolean
  rows: WeldRow[]
  isRepeatedJointPending: boolean
  isRenameRepeatedJointPending: boolean
  isEarlyCoilPending: boolean
  onCreateRepeatedJoint: (task: RepeatedJointCreateTask) => void
  onRenameRepeatedJoint: (task: RepeatedJointRenameTask) => void
  onCreateEarlyCoil: (row: WeldRow, candidate: WeldJointChainEarlyCoilCandidate) => void
  onOpenOfficiality: (row: WeldRow, officiality: 'official' | 'unofficial') => void
}) {
  const earlyCoilSourceRow = earlyCoilCandidate
    ? rows.find((row) => row.id === earlyCoilCandidate.sourceRowId) ?? null
    : null
  const hasRepeatedJointAction = repeatedJointTasks.length > 0
  const hasRenameAction = repeatedJointRenameTasks.length > 0
  const hasEarlyCoilAction = Boolean(earlyCoilCandidate && earlyCoilSourceRow)
  const officialityAction = showOfficialityAction
    ? isUnofficialJoint(selectedRow)
      ? { value: 'official' as const, label: `Сделать ${String(selectedRow.joint ?? '-')} официальным` }
      : hasRejectedLnkResult(selectedRow)
        ? { value: 'unofficial' as const, label: `Сделать ${String(selectedRow.joint ?? '-')} неофициальным` }
        : null
    : null
  const replacementJoint = earlyCoilCandidate?.replacementJoint ?? null
  const officialityBlockReason = officialityAction?.value === 'unofficial'
    ? getUnofficialDuplicateControlBlockReason(selectedRow) : null
  const canChangeOfficiality = officialityAction && !officialityBlockReason
  if (!hasRepeatedJointAction && !hasRenameAction && !hasEarlyCoilAction && !officialityAction) return null
  const title = hasRenameAction
    ? 'Исправить имена цепочки'
    : hasRepeatedJointAction && hasEarlyCoilAction
      ? 'Выберите продолжение цепочки'
      : hasRepeatedJointAction
        ? 'Продолжить цепочку'
        : replacementJoint
          ? `Заменить пустой ${replacementJoint} на катушку`
          : officialityAction
            ? 'Управление цепочкой'
            : 'Нужна катушка до лимита ремонтов'
  return (
    <section className="mt-4 border-t border-amber-200 pt-4" aria-label="Продолжение цепочки стыка">
      <div className="flex items-start gap-2.5">
        <GitFork className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900">{title}</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            {hasRenameAction
              ? 'Диспетчер повторно прошел фактические результаты: порядок R/W отражает их историю, а номера каждого вида пересчитаны заново.'
              : hasRepeatedJointAction && hasEarlyCoilAction
              ? canChangeOfficiality
                  ? `Можно продолжить цепочку по счетчику, сменить официальность выбранного стыка либо завершить ветку ${earlyCoilCandidate!.sourceJoint} катушкой.`
                  : `Можно продолжить цепочку по счетчику либо завершить ветку ${earlyCoilCandidate!.sourceJoint} катушкой.`
              : hasRepeatedJointAction
                ? canChangeOfficiality
                  ? 'Можно продолжить цепочку по счетчику либо сменить официальность выбранного стыка.'
                  : 'Диспетчер подтвердил допустимое продолжение цепочки.'
                : replacementJoint
                  ? `Будут созданы ${earlyCoilCandidate!.targetJoints.join(' и ')} по негодному результату ${earlyCoilCandidate!.sourceJoint}.`
                  : hasEarlyCoilAction
                    ? `Можно завершить ветку ${earlyCoilCandidate!.sourceJoint} и создать ${earlyCoilCandidate!.targetJoints.join(' + ')}.`
                    : officialityBlockReason ?? 'Официальность выбранного стыка можно изменить с предварительной проверкой всей цепочки.'}
          </p>
        </div>
      </div>
      <div className="mt-3 space-y-2">
        {repeatedJointRenameTasks.map((task) => (
          <Button
            key={task.key}
            type="button"
            size="sm"
            variant="outline"
            className="h-auto min-h-8 w-full whitespace-normal border-amber-300 bg-amber-50 px-2 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            disabled={isRenameRepeatedJointPending}
            onClick={() => onRenameRepeatedJoint(task)}
          >
            Переименовать {task.currentJoint} -&gt; {task.targetJoint}
            {task.changes.length > 1 ? ` (+${task.changes.length - 1} далее)` : ''}
          </Button>
        ))}
        {repeatedJointTasks.map((task) => (
          <div key={task.key} className="space-y-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 w-full border-sky-300 bg-sky-50 text-xs font-semibold text-sky-900 hover:bg-sky-100"
              disabled={isRepeatedJointPending}
              onClick={() => onCreateRepeatedJoint(task)}
            >
              Создать {task.targetJoint}
            </Button>
          </div>
        ))}
        {officialityAction ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto min-h-8 w-full whitespace-normal border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            disabled={Boolean(officialityBlockReason) || isRepeatedJointPending || isRenameRepeatedJointPending || isEarlyCoilPending}
            title={officialityBlockReason ?? undefined}
            onClick={() => onOpenOfficiality(selectedRow, officialityAction.value)}
          >
            {officialityAction.label}
          </Button>
        ) : null}
        {officialityBlockReason && (hasRepeatedJointAction || hasEarlyCoilAction || hasRenameAction) ? (
          <p className="text-xs leading-5 text-slate-600">{officialityBlockReason}</p>
        ) : null}
        {earlyCoilCandidate && earlyCoilSourceRow ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 w-full border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100"
            disabled={isEarlyCoilPending}
            onClick={() => onCreateEarlyCoil(earlyCoilSourceRow, earlyCoilCandidate)}
          >
            Врезать катушку досрочно
          </Button>
        ) : null}
      </div>
    </section>
  )
}

function JointBranchRelations({
  relations,
  onSelect,
}: {
  relations: ReturnType<typeof getJointCoilRelations>
  onSelect: (row: WeldRow) => void
}) {
  if (!relations.incoming) return null
  const sourceRow = relations.sourceRow
  const siblingRow = relations.siblingRow
  const currentJoint = String(relations.currentBranchRoot?.joint ?? relations.branchJoint).trim()
  return (
    <section className={COIL_RELATION_PANEL_CLASS_NAME} aria-label="Связи стыка катушки">
      <div className="flex items-start gap-2.5">
        <GitFork className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-900">{currentJoint} является стыком катушки</p>
          <p className="mt-1 text-xs leading-5 text-slate-600">
            Предыдущий стык: {relations.incoming.sourceJoint || relations.incoming.parentBranchJoint}.
            {relations.siblingJoint ? ` Парный стык: ${relations.siblingJoint}.` : ''}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {sourceRow ? (
              <RelationButton label={`Предыдущий: ${String(sourceRow.joint ?? '-')}`} onClick={() => onSelect(sourceRow)} />
            ) : null}
            {siblingRow ? (
              <RelationButton label={`Парный: ${relations.siblingJoint}`} onClick={() => onSelect(siblingRow)} />
            ) : null}
          </div>
        </div>
      </div>
    </section>
  )
}

const COIL_RELATION_PANEL_CLASS_NAME = 'min-h-[132px] border-t border-sky-200 bg-sky-50/60 px-3.5 py-3'

function RelationButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-7 border-sky-200 bg-white px-2.5 text-xs font-semibold text-sky-800 hover:bg-sky-100"
      onClick={onClick}
    >
      {label}
    </Button>
  )
}
