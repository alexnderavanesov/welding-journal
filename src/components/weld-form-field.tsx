import { getControlPairAssignmentIssues } from '@/lib/control-pair-assignment'
import { ConfirmActionDialog } from '@/components/confirm-action-dialog'
import { getAssignmentWarning, type AssignmentWarning } from '@/lib/assignment-warnings'
import { loadAssignmentWarningSettings } from '@/lib/assignment-warning-settings'
import { FileText } from 'lucide-react'
import { isTConnectionType } from '@/lib/connection-type'
import { isSupportRepair, SUPPORT_REPAIR_LENGTH_REASON } from '@/lib/support-weld-length'
import { memo, useEffect, useMemo, useState, type Dispatch, type KeyboardEvent, type MutableRefObject, type SetStateAction } from 'react'
import { Input } from '@/components/ui/input'
import { Select } from '@/components/ui/select'
import { WeldFormActualityField } from './weld-form-actuality-field'
import { WeldFormConnectionTypeField } from '@/components/weld-form-connection-type-field'
import { WeldFormMaterialGroupField } from '@/components/weld-form-material-group-field'
import { WeldFormMaterialGroupHelp } from '@/components/weld-form-material-group-help'
import { WeldFormTechnologyCardField } from '@/components/weld-form-technology-card-field'
import { WeldFormTestTypesField, WeldFormWeldingMethodField } from '@/components/weld-form-welding-method-field'
import { MIN_ALLOWED_DATE_ISO } from '@/lib/date-format'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { cn } from '@/lib/utils'
import { useRemoteWeldFormSuggestions } from '@/lib/use-remote-weld-form-suggestions'
import { getControlBasisFieldByAssignmentKey } from '@/lib/control-assignment-basis'
import { getControlAssignmentRemovalReason, HISTORY_ASSIGNMENTS } from '@/lib/control-assignment-history'
import { getNewControlAvailabilityReportHistoryReason } from '@/lib/weld-form-save-reasons'
import { loadSaveCheckSettings } from '@/lib/save-check-settings'
import { getLayeredControlSaveError } from '@/lib/layered-control-rules'
import { getProgramRepairAssignmentIssues, REPAIR_CONTROL_FIELDS } from '@/lib/line-program-repair-requirements'
import { EDITABLE_NK_ASSIGNMENT_FIELDS, EXCLUDED_CONTROL_ASSIGNMENT_REASON, isActiveOfficialWeld } from '@/lib/control-assignment-eligibility'
import {
  getWeldFormSuggestionQueryFieldKeys,
  getWeldFormSuggestions,
  canSuggestWeldFormField,
  type WeldFormSuggestion,
} from '@/lib/weld-form-suggestions'
import {
  FINAL_STATUS_OPTIONS,
  RESULT_FIELD_KEYS,
  RESULT_STATUS_OPTIONS,
  type WeldField,
  type WeldFieldKey,
  type WeldInput,
  calculateFinalStatus,
} from '@/lib/weld-fields'
import {
  getFinalStatusValue,
  getResultStatusValue,
  getStampSelectValue,
  isAdditionalValue,
  isCancelledValue,
  isYesValue,
  yesEmptyFieldKeys,
  type StampSelectOptions,
} from '@/lib/weld-form-utils'

type WeldFormFieldProps = {
  field: WeldField & { key: WeldFieldKey }
  draft: WeldInput
  suggestionDraft?: WeldInput
  suggestionRows?: readonly WeldInput[]
  stampSelectOptions?: StampSelectOptions
  systemWdiEnabled?: boolean
  fieldRefs: MutableRefObject<Partial<Record<WeldFieldKey, HTMLInputElement | HTMLSelectElement | HTMLButtonElement | null>>>
  setDraft: Dispatch<SetStateAction<WeldInput>>
  setDerivedDraft?: Dispatch<SetStateAction<WeldInput>>
  hideLabel?: boolean
  controlPickerLayout?: 'grid' | 'row'
  allowTechnologyCardAutoAssignment?: boolean
}

function WeldFormFieldComponent({
  field,
  draft,
  suggestionDraft = draft,
  suggestionRows,
  stampSelectOptions,
  systemWdiEnabled = false,
  fieldRefs,
  setDraft,
  setDerivedDraft = setDraft,
  hideLabel = false,
  controlPickerLayout = 'grid',
  allowTechnologyCardAutoAssignment = false,
}: WeldFormFieldProps) {
  const [pendingAssignment, setPendingAssignment] = useState<{ value: string | boolean; warning: AssignmentWarning; source: WeldInput } | null>(null)
  const finishAssignmentWarning = (confirmed: boolean) => {
    if (!pendingAssignment) return
    const pending = pendingAssignment
    setPendingAssignment(null)
    setDraft(current => {
      // Keep unrelated edits, and never apply a confirmation to changed inputs.
      if ([field.key, 'id', 'connectionType', 'd1', 'd2'].some(key => current[key as WeldFieldKey] !== pending.source[key as WeldFieldKey])) return current
      return { ...current, [field.key]: confirmed ? pending.value : null }
    })
  }
  const stampOptions = stampSelectOptions?.[field.key]
  const stampValue = stampOptions ? getStampSelectValue(draft[field.key]) : ''
  const label = hideLabel ? null : ['weldingMethod', 'connectionType', 'materialGroup'].includes(field.key)
    ? <div className="flex h-5 items-center gap-1.5 text-[13px] font-medium text-slate-700">
      {getFormFieldLabel(field)}{field.key === 'materialGroup' ? <WeldFormMaterialGroupHelp /> : null}
    </div>
    : <span className="text-[13px] font-medium leading-none text-slate-700">{getFormFieldLabel(field)}</span>
  if (field.key === 'hasRk' && isTConnectionType(draft.connectionType)) return <div className="space-y-1.5 text-sm">{label}<Input readOnly aria-label={field.label} value={String(draft.hasRk ?? '')} title="РК не назначается на Т-стыки; исторические сведения не изменяются автоматически." /></div>
  const readOnlyReason = getReadOnlyReason(field.key, draft)
  if (readOnlyReason) {
    return <div className="space-y-1.5 text-sm">{label}<Input readOnly aria-label={field.label}
      className="cursor-default bg-slate-100/70 shadow-none"
      title={readOnlyReason}
      value={field.key === 'hasVik' ? 'да' : String(draft[field.key] ?? '')} /></div>
  }
  return (
    <div className={cn('space-y-1.5 text-sm', field.key === 'weldingJournalNote' && 'col-span-full min-w-0')}>
      {pendingAssignment ? <ConfirmActionDialog title="Подтвердить назначение контроля" tone="warning"
        itemName={pendingAssignment.warning.detail} description={pendingAssignment.warning.text}
        confirmLabel="Да, назначить" cancelLabel="Нет, оставить пусто"
        onConfirm={() => finishAssignmentWarning(true)} onClose={() => finishAssignmentWarning(false)} /> : null}
      {label}
      {field.key === 'revisionActuality' ? <WeldFormActualityField draft={draft} setDraft={setDraft} inputRef={element => { fieldRefs.current[field.key] = element }} /> : field.key === 'technologyCardNumber' ? <WeldFormTechnologyCardField draft={draft} setDraft={setDraft} setDerivedDraft={setDerivedDraft} fieldRefs={fieldRefs} allowAutoAssignment={allowTechnologyCardAutoAssignment} /> : stampOptions ? (
        <Select
          searchable
          aria-label={field.label}
          ref={(element) => {
            fieldRefs.current[field.key] = element
          }}
          value={stampValue}
          onChange={(event) => {
            const value = event.target.value || null
            setDraft(current => ({ ...current, [field.key]: value }))
          }}
        >
          <option value="">Пусто</option>
          {stampValue && !stampOptions.some(option => option.value === stampValue) ? (
            <option value={stampValue} disabled title="Сохранённое значение отсутствует в текущем списке. Его можно очистить или заменить.">
              {stampValue} (нет в списке)
            </option>
          ) : null}
          {stampOptions.map((option) => (
            <option
              key={option.value}
              value={option.value}
              disabled={option.disabled}
              title={option.disabled ? option.reason : undefined}
              className={option.disabled ? 'bg-slate-100 text-slate-400' : undefined}
            >
              {option.label ?? option.value}
            </option>
          ))}
        </Select>
      ) : field.key === 'weldingMethod' ? (
        <WeldFormWeldingMethodField
          single={isTConnectionType(draft.connectionType)}
          value={getTextDraftValue(draft.weldingMethod)}
          inputRef={(element) => {
            fieldRefs.current[field.key] = element
          }}
          onChange={(weldingMethod) =>
            setDraft((current) => ({
              ...current,
              weldingMethod,
            }))
          }
        />
      ) : field.key === 'testTypes' ? (
        <WeldFormTestTypesField
          value={getTextDraftValue(draft.testTypes)}
          inputRef={(element) => {
            fieldRefs.current[field.key] = element
          }}
          onChange={(testTypes) =>
            setDraft((current) => ({
              ...current,
              testTypes,
            }))
          }
        />
      ) : field.key === 'connectionType' ? (
        <WeldFormConnectionTypeField
          fixedFamily={draft.id && /^[СУТ]/i.test(String(draft.connectionType ?? '').trim()) ? isTConnectionType(draft.connectionType) ? 'supports' : 'welds' : undefined}
          value={getTextDraftValue(draft.connectionType)}
          inputRef={(element) => {
            fieldRefs.current[field.key] = element
          }}
          onChange={(connectionType) =>
            setDraft((current) => ({
              ...current,
              connectionType,
            }))
          }
        />
      ) : field.key === 'materialGroup' ? (
        <WeldFormMaterialGroupField
          single={isTConnectionType(draft.connectionType)}
          value={getTextDraftValue(draft.materialGroup)}
          inputRef={(element) => {
            fieldRefs.current[field.key] = element
          }}
          onChange={(materialGroup) =>
            setDraft((current) => ({
              ...current,
              materialGroup,
            }))
          }
        />
      ) : RESULT_FIELD_KEYS.has(field.key) ? (
        <Select
          ref={(element) => {
            fieldRefs.current[field.key] = element
          }}
          value={field.key === 'finalStatus' ? getFinalStatusValue(calculateFinalStatus(draft)) : getResultStatusValue(draft[field.key])}
          disabled={field.key === 'finalStatus'}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              [field.key]: event.target.value || null,
            }))
          }
        >
          <option value="">Пусто</option>
          {(field.key === 'finalStatus' ? FINAL_STATUS_OPTIONS : RESULT_STATUS_OPTIONS).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </Select>
      ) : yesEmptyFieldKeys.has(field.key) ? (
        <ControlAvailabilityPicker
          value={getControlAvailabilityValue(draft[field.key])}
          basisValue={getControlBasisValue(draft, field.key)}
          removalReason={getAssignmentRemovalReason(draft, field.key)}
          cancellationReason={getAssignmentCancellationReason(draft, field.key)}
          requiredReason={getRepairRequiredReason(draft, field.key)}
          optionReasons={getAssignmentOptionReasons(draft, field.key)}
          layout={controlPickerLayout}
          inputRef={(element) => {
            fieldRefs.current[field.key] = element
          }}
          onChange={(value) => {
            const nextValue = value === 'yes' ? field.kind === 'boolean' ? true : 'да'
              : value === 'additional' ? 'дополнительный' : value === 'cancelled' ? 'отменен' : null
            const warning = getAssignmentWarning(draft, field.key, nextValue, loadAssignmentWarningSettings())
            if (warning && nextValue !== null) setPendingAssignment({ value: nextValue, warning, source: draft })
            else setDraft(current => ({ ...current, [field.key]: nextValue }))
          }}
          onBasisChange={(value) => {
            const basisField = getControlBasisFieldByAssignmentKey(field.key)
            if (!basisField) return
            setDraft((current) => ({
              ...current,
              [basisField.basisKey]: value || null,
            }))
          }}
        />
      ) : field.kind === 'boolean' ? (
        <Select
          ref={(element) => {
            fieldRefs.current[field.key] = element
          }}
          value={draft[field.key] === true ? 'true' : draft[field.key] === false ? 'false' : ''}
          onChange={(event) =>
            setDraft((current) => ({
              ...current,
              [field.key]: event.target.value === '' ? null : event.target.value === 'true',
            }))
          }
        >
          <option value="">Пусто</option>
          <option value="true">да</option>
          <option value="false">нет</option>
        </Select>
      ) : (
        <FreeTextField
          field={field}
          draft={draft}
          suggestionDraft={suggestionDraft}
          suggestionRows={suggestionRows}
          disabled={systemWdiEnabled && field.key === 'wdi'}
          fieldRefs={fieldRefs}
          setDraft={setDraft}
        />
      )}
    </div>
  )
}

export const WeldFormField = memo(WeldFormFieldComponent, areWeldFormFieldPropsEqual)
export { FreeTextField as WeldFormFreeTextField }

function getTextDraftValue(value: WeldInput[WeldFieldKey]) {
  return typeof value === 'string' ? value : null
}

function FreeTextField({
  field,
  draft,
  suggestionDraft,
  suggestionRows,
  disabled,
  fieldRefs,
  setDraft,
}: {
  field: WeldField & { key: WeldFieldKey }
  draft: WeldInput
  suggestionDraft: WeldInput
  suggestionRows?: readonly WeldInput[]
  disabled?: boolean
  fieldRefs: MutableRefObject<Partial<Record<WeldFieldKey, HTMLInputElement | HTMLSelectElement | HTMLButtonElement | null>>>
  setDraft: Dispatch<SetStateAction<WeldInput>>
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [remoteResult, setRemoteResult] = useState<RemoteSuggestionResult | null>(null)
  const value = String(draft[field.key] ?? '')
  const canShowSuggestions = !disabled && canSuggestWeldFormField(field.key) && (field.kind === 'text' || field.kind === 'number')
  const hasLocalSuggestionRows = suggestionRows !== undefined
  const suggestionsAreCurrent = Object.is(draft[field.key], suggestionDraft[field.key])
  const localSuggestions = useMemo(
    () =>
      open && canShowSuggestions && hasLocalSuggestionRows && suggestionsAreCurrent
        ? getWeldFormSuggestions({
            fieldKey: field.key,
            value: suggestionDraft[field.key],
            draft: suggestionDraft,
            rows: suggestionRows ?? [],
          })
        : [],
    [canShowSuggestions, field.key, hasLocalSuggestionRows, open, suggestionDraft, suggestionRows, suggestionsAreCurrent],
  )
  const suggestions = hasLocalSuggestionRows
    ? localSuggestions
    : suggestionsAreCurrent && remoteResult?.draft === suggestionDraft
      ? remoteResult.suggestions
      : []
  const visibleSuggestions = open ? suggestions : []

  function updateValue(nextValue: string | null) {
    setDraft((current) => ({
      ...current,
      [field.key]: nextValue,
    }))
  }

  function selectSuggestion(suggestion: WeldFormSuggestion) {
    setDraft((current) => ({
      ...current,
      ...(field.key === 'line' && suggestion.lineIdentity && !current.id ? suggestion.lineIdentity : {}),
      [field.key]: suggestion.value,
    }))
    setOpen(false)
    setActiveIndex(0)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (canShowSuggestions && !open && event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      setActiveIndex(0)
      setOpen(true)
      return
    }
    if (!visibleSuggestions.length) return

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      event.stopPropagation()
      setActiveIndex((current) => (current + 1) % visibleSuggestions.length)
      return
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault()
      event.stopPropagation()
      setActiveIndex((current) => (current - 1 + visibleSuggestions.length) % visibleSuggestions.length)
      return
    }

    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      selectSuggestion(visibleSuggestions[activeIndex] ?? visibleSuggestions[0])
      return
    }

    if (event.key === 'Escape') {
      // Suggestions are part of this editor, not a separate modal. Let its
      // existing Escape handler cancel the form in the same key press.
      setOpen(false)
    }
  }

  return (
    <div className="relative">
      <Input
        ref={(element) => {
          fieldRefs.current[field.key] = element
        }}
        type={field.kind === 'date' ? 'date' : 'text'}
        inputMode={field.kind === 'number' ? 'decimal' : undefined}
        min={field.kind === 'date' ? MIN_ALLOWED_DATE_ISO : undefined}
        value={value}
        aria-label={field.label}
        autoComplete="off"
        disabled={disabled}
        title={disabled && field.key === 'wdi' ? 'WDI считается автоматически по выбранному режиму в настройках.' : undefined}
        onFocus={() => {
          if (canShowSuggestions) setOpen(true)
        }}
        onClick={() => {
          if (canShowSuggestions) setOpen(true)
        }}
        onBlur={() => {
          setOpen(false)
        }}
        onKeyDown={handleKeyDown}
        onChange={(event) => {
          if (disabled) return
          updateValue(event.target.value)
          setActiveIndex(0)
          setOpen(true)
        }}
      />
      {open && canShowSuggestions && !hasLocalSuggestionRows ? (
        <RemoteSuggestionSource fieldKey={field.key} draft={suggestionDraft} onResult={setRemoteResult} />
      ) : null}
      {visibleSuggestions.length > 0 ? (
        <div className="absolute left-0 right-0 top-[calc(100%+4px)] z-50 overflow-hidden rounded-md border border-slate-200 bg-white shadow-xl shadow-slate-200/70">
          <div className="max-h-64 overflow-auto py-1">
            {visibleSuggestions.map((suggestion, index) => {
              const active = index === activeIndex
              return (
                <button
                  key={`${suggestion.value}:${index}`}
                  type="button"
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectSuggestion(suggestion)}
                  className={cn(
                    'grid w-full gap-1 px-3 py-2 text-left text-sm transition-colors',
                    active ? 'bg-sky-50 text-slate-950' : 'text-slate-700 hover:bg-slate-50',
                  )}
                >
                  <span className="flex min-w-0 items-center justify-between gap-3">
                    <span className="truncate font-medium">{suggestion.value}</span>
                    {suggestion.count > 1 ? (
                      <span className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
                        {suggestion.count}
                      </span>
                    ) : null}
                  </span>
                  {suggestion.context ? <span className="whitespace-normal break-words text-xs text-slate-500">{suggestion.context}</span> : null}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}

type RemoteSuggestionResult = { draft: WeldInput; suggestions: WeldFormSuggestion[] }
const EMPTY_SUGGESTIONS: WeldFormSuggestion[] = []

// Only the active remote field subscribes to the query cache. Closed fields and
// forms with already loaded suggestion rows create no query observers or timers.
function RemoteSuggestionSource({ fieldKey, draft, onResult }: {
  fieldKey: WeldFieldKey
  draft: WeldInput
  onResult: Dispatch<SetStateAction<RemoteSuggestionResult | null>>
}) {
  const queryDraft = useMemo(() => ({ id: draft.id, ...Object.fromEntries(
    getWeldFormSuggestionQueryFieldKeys(fieldKey).map((key) => [key, draft[key]]),
  ) }) as WeldInput, [fieldKey, draft])
  const debounced = useDebouncedValue(queryDraft, 180)
  const query = useRemoteWeldFormSuggestions({ fieldKey, draft: debounced, enabled: debounced === queryDraft })
  const suggestions = debounced === queryDraft ? query.data ?? EMPTY_SUGGESTIONS : EMPTY_SUGGESTIONS
  useEffect(() => {
    onResult((current) => current?.draft === draft && current.suggestions === suggestions
      ? current : { draft, suggestions })
  }, [draft, suggestions, onResult])
  return null
}

type ControlAvailabilityValue = '' | 'yes' | 'cancelled' | 'additional'

type ControlAvailabilityOption = {
  value: ControlAvailabilityValue
  label: string
  shortLabel: string
  description: string
  disabled?: boolean
  disabledReason?: string
}

function ControlAvailabilityPicker({
  value,
  basisValue,
  layout,
  inputRef,
  onChange,
  onBasisChange,
  removalReason,
  cancellationReason,
  requiredReason,
  optionReasons,
}: {
  value: ControlAvailabilityValue
  basisValue: string
  layout: 'grid' | 'row'
  inputRef: (element: HTMLButtonElement | null) => void
  onChange: (value: ControlAvailabilityValue) => void
  onBasisChange: (value: string) => void
  removalReason: string
  cancellationReason: string
  requiredReason: string
  optionReasons: Partial<Record<ControlAvailabilityValue, string>>
}) {
  const options = getControlAvailabilityOptions().map(option => optionReasons[option.value]
    ? { ...option, disabled: true, disabledReason: optionReasons[option.value] } : option.value === '' && removalReason
      ? { ...option, disabled: true, disabledReason: removalReason } : option.value === 'cancelled' && cancellationReason
        ? { ...option, disabled: true, disabledReason: cancellationReason } : option)

  return (
    <div className={`rounded-md border ${requiredReason ? 'border-amber-400 ring-1 ring-inset ring-amber-200' : 'border-slate-200'} bg-slate-50/60 p-2 shadow-sm shadow-slate-200/30`}>
      {requiredReason ? <p className="mb-2 text-xs text-amber-800">Правило назначения: {requiredReason}</p> : null}
      <div className={cn('grid gap-1.5', layout === 'row' ? 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-5' : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3')}>
        {options.map((option, index) => {
          const active = value === option.value
          return (
            <button
              key={option.value || 'empty'}
              ref={index === 0 ? inputRef : undefined}
              type="button"
              disabled={option.disabled}
              aria-label={option.label}
              aria-pressed={active}
              onClick={() => {
                if (!option.disabled) onChange(option.value)
              }}
              className={cn(
                'min-h-[58px] rounded-md border bg-white px-2.5 py-2 text-left transition',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-300',
                active
                  ? 'border-sky-300 bg-sky-50 text-sky-900 shadow-sm'
                  : 'border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-white',
                option.disabled
                  ? 'cursor-not-allowed border-slate-200 bg-slate-100/80 text-slate-400 hover:border-slate-200 hover:bg-slate-100/80'
                  : '',
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold leading-tight">{option.label}</span>
                {active ? <span className="h-2 w-2 rounded-full bg-sky-500" /> : null}
              </span>
              <span className="mt-1 block text-[11px] leading-snug text-slate-500">{option.disabled ? option.disabledReason : option.description}</span>
            </button>
          )
        })}
        <label
          className={cn(
            'flex min-h-[58px] flex-col rounded-md border border-slate-200 bg-white px-3 py-2 text-left transition',
            'focus-within:border-sky-300 focus-within:bg-sky-50/40 focus-within:ring-2 focus-within:ring-sky-100',
            layout === 'grid' ? 'sm:col-span-2 xl:col-span-2' : '',
          )}
        >
          <span className="flex items-center gap-1.5 text-[12px] font-semibold leading-tight text-slate-700">
            <FileText className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            Основание / документ{value === 'cancelled' || value === 'additional' ? ' *' : ''}
          </span>
          <textarea
            value={basisValue}
            rows={2}
            placeholder="Техрешение, пересогласование или другое основание"
            aria-label="Основание или документ для назначения контроля"
            onChange={(event) => onBasisChange(event.target.value)}
            className="mt-1 min-h-0 w-full flex-1 resize-none appearance-none border-0 bg-transparent p-0 text-[13px] leading-5 text-slate-800 shadow-none outline-none ring-0 placeholder:text-slate-400 focus:border-0 focus:outline-none focus:ring-0 focus-visible:outline-none"
            style={{ outline: 'none', boxShadow: 'none' }}
          />
        </label>
      </div>
    </div>
  )
}

function getControlAvailabilityOptions(): ControlAvailabilityOption[] {
  return [
    {
      value: '',
      label: 'Пусто',
      shortLabel: 'пусто',
      description: 'Контроль не назначен.',
    },
    {
      value: 'yes',
      label: 'Да',
      shortLabel: 'да',
      description: 'Обычный обязательный контроль.',
    },
    {
      value: 'additional',
      label: 'Дополнительный',
      shortLabel: 'доп.',
      description: 'Контроль сверх проекта или процента.',
    },
    {
      value: 'cancelled',
      label: 'Отменен',
      shortLabel: 'отменен',
      description: 'Контроль официально отменен.',
    },
  ]
}

function getControlAvailabilityValue(value: unknown): ControlAvailabilityValue {
  if (isAdditionalValue(value)) return 'additional'
  if (isYesValue(value)) return 'yes'
  if (isCancelledValue(value)) return 'cancelled'
  return ''
}

function getControlBasisValue(draft: WeldInput, assignmentKey: WeldFieldKey) {
  const basisField = getControlBasisFieldByAssignmentKey(assignmentKey)
  return basisField ? String(draft[basisField.basisKey] ?? '') : ''
}

function getFormFieldLabel(field: WeldField & { key: WeldFieldKey }) {
  return field.label
}

function getReadOnlyReason(fieldKey: WeldFieldKey, draft: WeldInput) {
  if (fieldKey === 'weldLength' && isSupportRepair(draft)) return SUPPORT_REPAIR_LENGTH_REASON
  if (fieldKey === 'hasVik') return 'ВИК всегда назначен.'
  if (EDITABLE_NK_ASSIGNMENT_FIELDS.some(key => key === fieldKey) && !isActiveOfficialWeld(draft)) return EXCLUDED_CONTROL_ASSIGNMENT_REASON
  if (['category', 'groupName', 'weldControlPercent'].includes(fieldKey)) return 'Общее свойство программы линии. Изменяется в «Программе линий».'
  if (draft.id && (fieldKey === 'projectTitle' || fieldKey === 'subtitleCode')) return 'Принадлежность существующего стыка к проекту и шифру — только для просмотра в карточке.'
  return null
}

function getAssignmentRemovalReason(draft: WeldInput, field: WeldFieldKey) {
  if (!HISTORY_ASSIGNMENTS.some(item => item.enabledKey === field)) return ''
  const next = { ...draft, [field]: null }
  return getControlAssignmentRemovalReason(next, draft) || getLayeredControlSaveError(next, draft) ||
    (loadSaveCheckSettings().controlHistoryProtection ? getNewControlAvailabilityReportHistoryReason(next, draft) : '') || ''
}

function getAssignmentCancellationReason(draft: WeldInput, field: WeldFieldKey) {
  if (!HISTORY_ASSIGNMENTS.some(item => item.enabledKey === field)) return ''
  return getControlAssignmentRemovalReason({ ...draft, [field]: 'отменен' }, draft)
}

function getAssignmentOptionReasons(draft: WeldInput, field: WeldFieldKey) {
  if (!HISTORY_ASSIGNMENTS.some(item => item.enabledKey === field)) return {}
  return Object.fromEntries(([['', null], ['yes', 'да'], ['additional', 'дополнительный'], ['cancelled', 'отменен']] as const).map(([key, value]) => {
    const next = { ...draft, [field]: value }
    const issues = [...getControlPairAssignmentIssues(next, draft), ...getProgramRepairAssignmentIssues(next, draft)]
    return [key, issues.filter(issue => (issue.fieldKeys as readonly string[]).includes(field)).map(issue => issue.message).join('\n')]
  }))
}

function getRepairRequiredReason(draft: WeldInput, field: WeldFieldKey) {
  return draft.programRepairRequirements?.find(item => REPAIR_CONTROL_FIELDS[item.method] === field)?.reason ?? ''
}

function areWeldFormFieldPropsEqual(previous: WeldFormFieldProps, next: WeldFormFieldProps) {
  const controlBasisField = getControlBasisFieldByAssignmentKey(previous.field.key)
  if (
    previous.field !== next.field ||
    previous.suggestionRows !== next.suggestionRows ||
    previous.systemWdiEnabled !== next.systemWdiEnabled ||
    previous.fieldRefs !== next.fieldRefs ||
    previous.setDraft !== next.setDraft ||
    previous.setDerivedDraft !== next.setDerivedDraft ||
    previous.hideLabel !== next.hideLabel ||
    previous.controlPickerLayout !== next.controlPickerLayout ||
    previous.allowTechnologyCardAutoAssignment !== next.allowTechnologyCardAutoAssignment ||
    (['hasRk', 'hasUzk'].includes(previous.field.key) && ['id', 'connectionType', 'd1', 'd2'].some(key => previous.draft[key as WeldFieldKey] !== next.draft[key as WeldFieldKey])) ||
    JSON.stringify(getAssignmentOptionReasons(previous.draft, previous.field.key)) !== JSON.stringify(getAssignmentOptionReasons(next.draft, next.field.key)) ||
    getRepairRequiredReason(previous.draft, previous.field.key) !== getRepairRequiredReason(next.draft, next.field.key) ||
    getAssignmentRemovalReason(previous.draft, previous.field.key) !== getAssignmentRemovalReason(next.draft, next.field.key) ||
    getAssignmentCancellationReason(previous.draft, previous.field.key) !== getAssignmentCancellationReason(next.draft, next.field.key) ||
    getReadOnlyReason(previous.field.key, previous.draft) !== getReadOnlyReason(next.field.key, next.draft) ||
    (['hasRk', 'materialGroup', 'weldingMethod'].includes(previous.field.key) && previous.draft.connectionType !== next.draft.connectionType) ||
    previous.stampSelectOptions?.[previous.field.key] !== next.stampSelectOptions?.[next.field.key] ||
    !Object.is(previous.draft[previous.field.key], next.draft[next.field.key]) ||
    Boolean(
      controlBasisField &&
      !Object.is(previous.draft[controlBasisField.basisKey], next.draft[controlBasisField.basisKey]),
    )
  ) {
    return false
  }

  if (getReadOnlyReason(next.field.key, next.draft)) return true

  if (next.field.key === 'technologyCardNumber') return previous.draft === next.draft

  if (previous.field.key === 'finalStatus') {
    return calculateFinalStatus(previous.draft) === calculateFinalStatus(next.draft)
  }

  if (previous.field.kind === 'text' || previous.field.kind === 'number') {
    const previousSuggestionDraft = previous.suggestionDraft ?? previous.draft
    const nextSuggestionDraft = next.suggestionDraft ?? next.draft
    return getWeldFormSuggestionQueryFieldKeys(next.field.key).every((fieldKey) =>
      Object.is(previousSuggestionDraft[fieldKey], nextSuggestionDraft[fieldKey]),
    )
  }

  return true
}
