import { useWorkspaceParam } from '@/lib/workspace-navigation'
import { useConfirmAction } from '@/lib/confirm-action-context'
import { discardWorkspaceDraftPrompt, useWorkspaceFormGuard } from '@/lib/use-workspace-form-navigation'
import { WorkClosureEditor } from './work-closure-editor'
import { previewControlRequestRemoval } from '@/server/weld-mutations-api'
import { getClearedControlAssignments } from '@/lib/control-assignment-request-removal'
import { formatControlRequestRemovals } from '@/lib/control-request-removal-preview'
import { getExpectedWeldRowVersions } from '@/lib/weld-save-utils'
import { isTopModalDialog } from '@/lib/modal-layer'
import { ConfirmActionDialog } from './confirm-action-dialog'
import { getControlAssignmentCancellations } from '@/lib/control-assignment-history'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type SetStateAction } from 'react'
import { LargeDialogShell } from '@/components/large-dialog-shell'
import { Button } from '@/components/ui/button'
import { WeldFormFooter } from '@/components/weld-form-footer'
import { WeldFormHeader } from '@/components/weld-form-header'
import { WeldFormSections, type WeldFormTab } from '@/components/weld-form-sections'
import {
  VISIBLE_FIELD_SECTIONS,
  type WeldFieldKey,
  type WeldInput,
  calculateFinalStatus,
} from '@/lib/weld-fields'
import { getRequiredRootStampMessage, withAutoVikForWeldDate } from '@/lib/weld-import-export'
import type { WeldDraft, WeldRow } from '@/lib/dispatcher-types'
import type { PageScrollPosition } from '@/lib/page-scroll-position'
import { useOtherSettings } from '@/lib/other-settings'
import { formatSaveCheckBlockReason, useSaveCheckSettings } from '@/lib/save-check-settings'
import { useSystemIndexSettings } from '@/lib/system-index-settings'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { isSystemWdiMode, withSystemWdi } from '@/lib/wdi'
import { CONTROL_BASIS_SUMMARY_FIELD_KEY } from '@/lib/control-assignment-basis'
import {
  getNewChronologyRootCauseState,
  type WorkflowRootCauseAction,
} from '@/lib/workflow-root-cause-actions'
import {
  getWeldFormCancellationResultHint,
  getWeldFormReactivationResultHint,
  getWeldFormSaveBlockReason,
  getWeldStampSaveBlockReason,
  isWeldFormFieldHidden,
  secondaryWeldFormFieldKeys,
  weldingMaterialWeldFormFieldKeys,
  withCalculatedFinalStatus,
  type StampSelectOptions,
  yesEmptyFieldKeys,
} from '@/lib/weld-form-utils'

export type { StampSelectOption, StampSelectOptions } from '@/lib/weld-form-utils'

const discardWeldDraftPrompt = { ...discardWorkspaceDraftPrompt, focusConfirm: true }

type WeldFormProps = {
  closureAccess?: 'view' | 'edit'
  onOpenRoot?: (id: number) => void
  value: WeldDraft
  focusField?: WeldFieldKey
  returnPageScrollPosition?: PageScrollPosition
  suggestionRows?: readonly WeldInput[]
  stampSelectOptions?: StampSelectOptions | ((value: WeldInput) => StampSelectOptions)
  getExternalSaveBlockReason?: (value: WeldInput) => string | null
  onLineIdentityChange?: (identity: WeldFormLineIdentity) => void
  preSaveDecision?: WeldFormPreSaveDecision | null
  onSave: (value: WeldInput) => void
  onCancel: () => void
  busy?: boolean
  elevated?: boolean
  onRunRootCauseAction?: (action: WorkflowRootCauseAction) => void
}

export type WeldFormLineIdentity = Pick<WeldInput, 'projectTitle' | 'subtitleCode' | 'line'> & { targetJoint?: string }

export type WeldFormPreSaveDecision = {
  status: 'required' | 'resolved' | 'error'
  message: string
  actionLabel: string
  onAction: () => void
}

export function WeldForm({
  closureAccess,
  onOpenRoot,
  value,
  focusField,
  returnPageScrollPosition,
  suggestionRows,
  stampSelectOptions,
  getExternalSaveBlockReason,
  onLineIdentityChange,
  preSaveDecision,
  onSave,
  onCancel,
  busy: saving,
  elevated = false,
  onRunRootCauseAction,
}: WeldFormProps) {
  const [checkingRequests, setCheckingRequests] = useState(false)
  const busy = saving || checkingRequests
  const checkingRef = useRef(false)
  const [confirmationText, setConfirmationText] = useState('')
  const [cancellationDraft, setCancellationDraft] = useState<(WeldInput & { controlRequestRemovalToken?: string }) | null>(null)
  const [{ draft, edited }, updateDraft] = useReducer(changeFormDraft, value, draft => ({ draft, edited: new Map() }))
  const setDraft = useCallback((next: SetStateAction<WeldInput>) => updateDraft({ next, manual: false }), [])
  const setUserDraft = useCallback((next: SetStateAction<WeldInput>) => updateDraft({ next, manual: true }), [])
  const latestDraft = useRef(draft); latestDraft.current = draft
  const otherSettings = useOtherSettings()
  const saveCheckSettings = useSaveCheckSettings()
  const systemIndexSettings = useSystemIndexSettings()
  const systemWdiEnabled = isSystemWdiMode(otherSettings)
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set())
  const [activeTab, setActiveTab] = useWorkspaceParam<WeldFormTab>('editTab',
    value.id && closureAccess ? ['joint', 'control', 'weldingMaterials', 'testing', 'closures'] : ['joint', 'control', 'weldingMaterials', 'testing'],
    getWeldFormTabForField(focusField))
  const [openedClosureJoint, setOpenedClosureJoint] = useState<number>()
  const contentRef = useRef<HTMLDivElement | null>(null)
  const fieldRefs = useRef<Partial<Record<WeldFieldKey, HTMLInputElement | HTMLSelectElement | HTMLButtonElement | null>>>({})
  const validationDraft = useDebouncedValue(draft, 120)
  const targetJoint = value.id && (draft.line !== value.line || draft.projectTitle !== value.projectTitle || draft.subtitleCode !== value.subtitleCode) &&
    draft.joint !== value.joint ? String(draft.joint ?? '') : undefined
  const lineIdentity = useMemo<WeldFormLineIdentity>(() => ({
    projectTitle: draft.projectTitle,
    subtitleCode: draft.subtitleCode,
    line: draft.line,
    ...(targetJoint !== undefined ? { targetJoint } : {}),
  }), [draft.line, draft.projectTitle, draft.subtitleCode, targetJoint])
  const debouncedLineIdentity = useDebouncedValue(lineIdentity, 320)
  const [immediateSaveBlockReason, setImmediateSaveBlockReason] = useState<string | null>(null)
  const fieldsByGroup = useMemo(
    () =>
      VISIBLE_FIELD_SECTIONS.map((group) => ({
        ...group,
        fields: group.fields.filter((field) => !isWeldFormFieldHidden(field)),
      })).filter((group) => group.fields.length > 0),
    [],
  )
  const isEditing = Boolean(value.id)
  const fieldStatusLabel = isEditing ? 'Изменено' : 'Заполнено'
  const fieldStatusKeys = useMemo(
    () => getWeldFormFieldStatusKeys(draft, value, fieldsByGroup, isEditing),
    [draft, fieldsByGroup, isEditing, value],
  )
  const dirty = edited.size > 0
  const confirm = useConfirmAction(true)
  const allowLeave = useWorkspaceFormGuard(dirty, busy, ['editor', 'field'], discardWeldDraftPrompt)
  const closeEditor = async () => {
    if (busy) return
    if (dirty) {
      if (!await confirm(discardWeldDraftPrompt)) return
      allowLeave()
    }
    onCancel()
  }

  const resolvedStampSelectOptions = useMemo(
    () => resolveStampSelectOptions(stampSelectOptions, validationDraft),
    [stampSelectOptions, validationDraft],
  )
  const externalSaveBlockReason = useMemo(
    () => getExternalSaveBlockReason?.(validationDraft) ?? null,
    [getExternalSaveBlockReason, validationDraft],
  )
  const deferredSaveBlockReason = useMemo(
    () =>
      getWeldSaveBlockReason({
        draft: validationDraft,
        initialValue: value,
        stampSelectOptions: resolvedStampSelectOptions,
        externalSaveBlockReason,
        saveCheckSettings,
        systemIndexSettings,
      }),
    [externalSaveBlockReason, resolvedStampSelectOptions, saveCheckSettings, systemIndexSettings, validationDraft, value],
  )
  const saveBlockReason = immediateSaveBlockReason ?? deferredSaveBlockReason
  const chronologyRootCauseState = useMemo(
    () => value.id
      ? getNewChronologyRootCauseState({
          previousRows: [value as WeldRow],
          proposedRows: [validationDraft as WeldRow],
          settings: saveCheckSettings,
        })
      : { message: null, actions: [] },
    [saveCheckSettings, validationDraft, value],
  )
  const cancellationResultHint = saveBlockReason ? null : getWeldFormCancellationResultHint(validationDraft, value)
  const reactivationResultHint = saveBlockReason ? null : getWeldFormReactivationResultHint(validationDraft, value)
  const saveHint = [cancellationResultHint, reactivationResultHint].filter(Boolean).join('; ') || null
  const handleSave = async () => {
    if (activeTab === 'closures' || busy || checkingRef.current || cancellationDraft) return

    const currentStampSelectOptions = resolveStampSelectOptions(stampSelectOptions, draft)
    const currentExternalSaveBlockReason = getExternalSaveBlockReason?.(draft) ?? null
    const currentSaveBlockReason = getWeldSaveBlockReason({
      draft,
      initialValue: value,
      stampSelectOptions: currentStampSelectOptions,
      externalSaveBlockReason: currentExternalSaveBlockReason,
      saveCheckSettings,
      systemIndexSettings,
    })
    if (currentSaveBlockReason) {
      setImmediateSaveBlockReason(currentSaveBlockReason)
      return
    }

    let token: string | undefined
    let removalText = ''
    if (value.id && getClearedControlAssignments(draft, value).length) {
      checkingRef.current = true; setCheckingRequests(true)
      try {
        const preview = await previewControlRequestRemoval({ data: { records: [draft], expectedVersions: getExpectedWeldRowVersions([value as WeldRow]) } })
        if (latestDraft.current !== draft) { setImmediateSaveBlockReason('Черновик изменился во время проверки заявок. Повторите сохранение.'); return }
        token = preview.token
        removalText = formatControlRequestRemovals(preview.removals, preview.hiddenRemovalCount)
      } catch (error) { setImmediateSaveBlockReason(error instanceof Error ? error.message : String(error)); return }
      finally { checkingRef.current = false; setCheckingRequests(false) }
    }
    const savedDraft = { ...draft, ...(token ? { controlRequestRemovalToken: token } : {}) }
    const cancellationText = getControlAssignmentCancellations(draft, value).length ? getWeldFormCancellationResultHint(draft, value) : ''
    if (removalText || cancellationText) {
      setConfirmationText([removalText, cancellationText].filter(Boolean).join('\n'))
      setCancellationDraft(savedDraft); return
    }
    onSave(withCalculatedFinalStatus(savedDraft))
  }
  const handleSaveRef = useRef(handleSave)
  handleSaveRef.current = handleSave

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || !isTopModalDialog(contentRef.current)) return

      if (event.isComposing || contentRef.current?.querySelector('[data-active-closure-editor]')) return

      const target = event.target
      if (event.key === 'Enter' && target instanceof HTMLElement && target.closest('[data-weld-editor-close]')) return
      const isTextArea = target instanceof HTMLTextAreaElement
      const isAltSave = event.altKey && (event.code === 'KeyS' || event.key.toLowerCase() === 's')
      const isSaveShortcut = event.key === 'Enter' || isAltSave
      if (!isTextArea && isSaveShortcut) {
        event.preventDefault()
        handleSaveRef.current()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  useEffect(() => {
    if (immediateSaveBlockReason) setImmediateSaveBlockReason(null)
  }, [draft])

  useEffect(() => {
    onLineIdentityChange?.(debouncedLineIdentity)
  }, [debouncedLineIdentity, onLineIdentityChange])

  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [value.id, focusField])

  useEffect(() => {
    if (!focusField) return

    const focusedSection = fieldsByGroup.find((group) => group.fields.some((field) => field.key === focusField))?.section
    if (focusedSection) {
      setCollapsedSections((current) => {
        if (!current.has(focusedSection)) return current
        const next = new Set(current)
        next.delete(focusedSection)
        return next
      })
    }

    window.requestAnimationFrame(() => {
      const element = fieldRefs.current[focusField]
      if (!element) return

      element.focus({ preventScroll: true })
      if (element instanceof HTMLInputElement) {
        element.select()
      }
    })
  }, [fieldsByGroup, focusField])

  const runRootCauseAction = (action: WorkflowRootCauseAction) => {
    const target = action.target
    if (target.kind !== 'weld-field' || target.rowId !== value.id) {
      onRunRootCauseAction?.(action)
      return
    }
    setActiveTab(getWeldFormTabForField(target.fieldKey))
    const focusedSection = fieldsByGroup.find((group) =>
      group.fields.some((field) => field.key === target.fieldKey),
    )?.section
    if (focusedSection) {
      setCollapsedSections((current) => {
        if (!current.has(focusedSection)) return current
        const next = new Set(current)
        next.delete(focusedSection)
        return next
      })
    }
    window.requestAnimationFrame(() => fieldRefs.current[target.fieldKey]?.focus())
  }

  useEffect(() => {
    setDraft((current) => {
      const nextDraft = systemWdiEnabled ? withSystemWdi(withAutoVikForWeldDate(current), otherSettings) : withAutoVikForWeldDate(current)
      const nextFinalStatus = calculateFinalStatus(nextDraft)
      if (current === nextDraft && current.finalStatus === nextFinalStatus) return current
      return { ...nextDraft, finalStatus: nextFinalStatus }
    })
  }, [draft, otherSettings, systemWdiEnabled])

  useEffect(() => {
    if (activeTab === 'closures' && value.id && closureAccess) setOpenedClosureJoint(value.id)
  }, [activeTab, value.id, closureAccess])

  function toggleSection(section: string) {
    setCollapsedSections((current) => {
      const next = new Set(current)
      if (next.has(section)) {
        next.delete(section)
      } else {
        next.add(section)
      }
      return next
    })
  }

  return (
    <LargeDialogShell onEscape={closeEditor} escapeDisabled={busy} ariaLabel={isEditing ? 'Редактирование стыка' : 'Новый стык'}
      maxWidthClassName="max-w-[min(1500px,96vw)]"
      maxHeightClassName="h-[calc(100dvh-2rem)] max-h-[96vh]"
      overlayClassName={elevated ? 'z-[110] bg-slate-950/30 py-4' : 'z-[70] bg-slate-950/20 py-4'}
      panelShadowClassName="shadow-slate-950/10"
      panelClassName="bg-slate-50"
      returnPageScrollPosition={returnPageScrollPosition}
    >
      <WeldFormHeader draft={draft} isEditing={isEditing} onCancel={closeEditor} />

      <div ref={contentRef} className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-0">
        <WeldFormSections
          allowTechnologyCardAutoAssignment={!String(value.weldDate ?? '').trim()}
          onOpenRoot={onOpenRoot}
          fieldsByGroup={fieldsByGroup}
          collapsedSections={collapsedSections}
          draft={draft}
          calculationDraft={validationDraft}
          suggestionRows={suggestionRows}
          stampSelectOptions={resolvedStampSelectOptions}
          stampCompatibilityReason={externalSaveBlockReason}
          systemWdiEnabled={systemWdiEnabled}
          fieldRefs={fieldRefs}
          onToggleSection={toggleSection}
          setDraft={setUserDraft}
          setDerivedDraft={setDraft}
          showClosures={!!value.id && !!closureAccess}
          activeTab={activeTab}
          onActiveTabChange={tab => {
            if (tab === 'closures' && value.id) setOpenedClosureJoint(value.id)
            setActiveTab(tab)
          }}
          fieldStatusKeys={fieldStatusKeys}
          fieldStatusLabel={fieldStatusLabel}
        />
        {value.id && openedClosureJoint === value.id && closureAccess && (
          <div hidden={activeTab !== 'closures'} data-active-closure-editor={activeTab === 'closures' ? true : undefined} className="mt-4">
            <WorkClosureEditor rows={[{ ...value, id: value.id }]} mode="card" editable={closureAccess === 'edit'} />
          </div>
        )}
      </div>

      {activeTab !== 'closures' && preSaveDecision ? (
        <div className={`flex items-center gap-3 border-t px-6 py-3 text-sm ${
          preSaveDecision.status === 'resolved'
            ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
            : preSaveDecision.status === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-950'
              : 'border-amber-200 bg-amber-50 text-amber-950'
        }`}>
          {preSaveDecision.status === 'resolved'
            ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            : <AlertTriangle className={`h-4 w-4 shrink-0 ${preSaveDecision.status === 'error' ? 'text-rose-700' : 'text-amber-700'}`} />}
          <span className="min-w-0 flex-1 leading-5">{preSaveDecision.message}</span>
          <Button type="button" variant="outline" size="sm" onClick={preSaveDecision.onAction}>
            {preSaveDecision.actionLabel}
          </Button>
        </div>
      ) : null}

      {activeTab !== 'closures' && <WeldFormFooter
        busy={busy}
        autoClearHint={saveHint}
        saveBlockReason={saveBlockReason}
        saveBlockActions={chronologyRootCauseState.message && saveBlockReason?.includes(chronologyRootCauseState.message)
          ? chronologyRootCauseState.actions.map((action) => ({
              key: action.key,
              label: action.label,
              onAction: () => runRootCauseAction(action),
            }))
          : undefined}
        fieldStatusCount={fieldStatusKeys.size}
        fieldStatusLabel={fieldStatusLabel}
        onCancel={closeEditor}
        onSave={handleSave}
      />}
      {cancellationDraft ? <ConfirmActionDialog title="Сохранить изменения назначений?" tone="warning" description={confirmationText} confirmLabel="Подтвердить и сохранить" cancelLabel="Вернуться к редактированию" onClose={() => setCancellationDraft(null)} onConfirm={() => { setCancellationDraft(null); onSave(withCalculatedFinalStatus(cancellationDraft)) }} /> : null}
    </LargeDialogShell>
  )
}

type DraftState = { draft: WeldInput; edited: Map<keyof WeldInput, unknown> }

function changeFormDraft(state: DraftState, { next, manual }: { next: SetStateAction<WeldInput>; manual: boolean }): DraftState {
  const draft = typeof next === 'function' ? next(state.draft) : next
  if (draft === state.draft) return state
  if (!manual && !state.edited.size) return { ...state, draft }
  const edited = new Map(state.edited)
  if (manual) {
    const remember = (key: keyof WeldInput) => {
      if (!edited.has(key) && !areWeldFormValuesEqual(state.draft[key], draft[key])) edited.set(key, state.draft[key])
    }
    for (const key of Object.keys(draft) as (keyof WeldInput)[]) remember(key)
    for (const key of Object.keys(state.draft) as (keyof WeldInput)[]) if (!(key in draft)) remember(key)
  }
  // Undoing an edit must compare with what the operator actually saw,
  // including defaults already supplied by the line program.
  for (const [key, original] of edited) if (areWeldFormValuesEqual(original, draft[key])) edited.delete(key)
  return { draft, edited }
}

export function getWeldFormFieldStatusKeys(
  draft: WeldInput,
  initialValue: WeldDraft,
  fieldsByGroup: Array<{ fields: Array<{ key: WeldFieldKey }> }>,
  isEditing: boolean,
) {
  const keys = new Set<WeldFieldKey>()
  for (const group of fieldsByGroup) {
    for (const field of group.fields) {
      const currentValue = draft[field.key]
      if (isEditing ? !areWeldFormValuesEqual(currentValue, initialValue[field.key]) : hasWeldFormValue(currentValue)) {
        keys.add(field.key)
      }
    }
  }
  return keys
}

function areWeldFormValuesEqual(left: unknown, right: unknown) {
  if (Object.is(left, right)) return true
  if ((left === null || left === undefined || left === '') && (right === null || right === undefined || right === '')) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((value, index) => Object.is(value, right[index]))
  }
  return false
}

function hasWeldFormValue(value: unknown) {
  if (Array.isArray(value)) return value.length > 0
  return value !== null && value !== undefined && String(value).trim() !== ''
}

function formatRequiredRootStampMessage(message: string | null) {
  return message ? formatSaveCheckBlockReason('requiredRootStampWithWeldDate', message) : null
}

function resolveStampSelectOptions(
  stampSelectOptions: WeldFormProps['stampSelectOptions'],
  draft: WeldInput,
) {
  return typeof stampSelectOptions === 'function' ? stampSelectOptions(draft) : stampSelectOptions
}

function getWeldSaveBlockReason({
  draft,
  initialValue,
  stampSelectOptions,
  externalSaveBlockReason,
  saveCheckSettings,
  systemIndexSettings,
}: {
  draft: WeldInput
  initialValue: WeldDraft
  stampSelectOptions?: StampSelectOptions
  externalSaveBlockReason?: string | null
  saveCheckSettings: ReturnType<typeof useSaveCheckSettings>
  systemIndexSettings: ReturnType<typeof useSystemIndexSettings>
}) {
  return (
    externalSaveBlockReason ??
    getWeldStampSaveBlockReason(draft, stampSelectOptions, {
      initialValue,
      saveCheckSettings,
    }) ??
    (saveCheckSettings.requiredRootStampWithWeldDate
      ? formatRequiredRootStampMessage(getRequiredRootStampMessage(draft))
      : null) ??
    getWeldFormSaveBlockReason(draft, initialValue, saveCheckSettings, { systemIndexSettings })
  )
}

export function getWeldFormTabForField(fieldKey?: WeldFieldKey): WeldFormTab {
  if (!fieldKey) return 'joint'
  if (fieldKey === CONTROL_BASIS_SUMMARY_FIELD_KEY || yesEmptyFieldKeys.has(fieldKey)) return 'control'
  if (weldingMaterialWeldFormFieldKeys.has(fieldKey)) return 'weldingMaterials'
  if (secondaryWeldFormFieldKeys.has(fieldKey)) return 'testing'
  return 'joint'
}
