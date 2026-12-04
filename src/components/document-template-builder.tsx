import {useWorkspaceNavigation, useWorkspaceParam} from '@/lib/workspace-navigation'
import {useWorkspaceFormGuard} from '@/lib/use-workspace-form-navigation'
import { PARTICIPANT_CATEGORY_LABELS, PARTICIPANT_FIELDS, PARTICIPANT_KINDS, isParticipantField, getParticipantTemplateIssues, normalizeParticipantKinds } from '@/lib/document-template-participants'
import { Checkbox } from '@/components/ui/checkbox'
import { useSettingsDirty } from './settings-draft'
import { useConfirmAction } from '@/lib/confirm-action-context'
import { isCopyShortcut, isPasteShortcut } from '@/lib/copy-shortcut'
import { userStorage, scopedStorageKey } from '@/lib/user-storage'
import { Select } from '@/components/ui/select'
import { useCallback, useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  ClipboardPaste,
  Copy,
  FileText,
  ListChecks,
  MousePointer2,
  Plus,
  RotateCcw,
  Save,
  TableProperties,
  Trash2,
  X,
} from 'lucide-react'

import { ContextActionMenu, type ContextActionMenuState } from '@/components/context-action-menu'
import { LargeDialogShell } from '@/components/large-dialog-shell'
import { buttonVariants } from '@/components/ui/button'
import {
  DOCUMENT_TEMPLATE_CELL_CLIPBOARD_STORAGE_KEY,
  cloneDocumentTemplateCellBinding,
  createDocumentTemplateCellClipboardPayload,
  readDocumentTemplateCellClipboard,
  writeDocumentTemplateCellClipboard,
  type DocumentTemplateCellClipboardPayload,
} from '@/lib/document-template-cell-clipboard'
import {
  convertDocumentTemplateBindingToGroupSummary,
  convertDocumentTemplateBindingToJointRow,
  createDefaultDocumentTemplateNameConfig,
  readDocumentTemplateWorkbookPreview,
  normalizeDocumentTemplateConstructorConfig,
  type DocumentTemplateCellBinding,
  type DocumentTemplateCellPart,
  type DocumentTemplateConstructorConfig,
  type DocumentTemplateFieldKey,
  type DocumentTemplateNameFieldKey,
  type DocumentTemplateNamePart,
  type DocumentTemplateWorkbookPreview,
  type StoredDocumentTemplate,
} from '@/lib/document-template-storage'
import {
  isGeneratedDocumentFieldKey,
  isManualGeneratedDocumentType,
  isLayeredControlDocumentType,
} from '@/lib/generated-document-types'
import { Button } from '@/components/ui/button'
import { cellContent, mapCellContents, supportCellBinding } from '@/lib/document-template-model'
import { isLnkConclusionTemplateId, isSystemDocumentTemplateId } from '@/lib/system-document-template-types'
import { getSpecialistTemplateFields, SPECIALIST_TEMPLATE_FIELDS } from '@/lib/document-specialists'
import { WELD_FIELDS, isVirtualWeldField, type WeldInput } from '@/lib/weld-fields'
import { STAMP_NAME_TEMPLATE_FIELDS } from '@/lib/welder-stamp-names'
import { CONTROL_BASIS_SUMMARY_FIELD_KEY } from '@/lib/control-assignment-basis'
import { PRE_HEAT_TREATMENT_DEFECT_DESCRIPTION_FIELD_KEYS } from '@/lib/pre-heat-treatment-report-fields'
import { normalizeDocumentTemplateStageField } from '@/lib/document-template-model'
import { supportsDocumentNumberStages } from '@/lib/system-document-sequence-id'

type DocumentTemplateBuilderProps = {
  template: StoredDocumentTemplate
  onClose: () => void
  onSave: (config: DocumentTemplateConstructorConfig) => Promise<boolean>
}

const SPECIAL_FIELDS: Array<{ key: DocumentTemplateFieldKey; label: string; group: string }> = [
  { key: '__index', label: '№ п/п', group: 'Системные поля' },
  { key: '__groupIndex', label: '№ группы/блока', group: 'Системные поля' },
  { key: '__rkExposureCoordinate', label: 'Снимок/координаты РК', group: 'РК по снимкам' },
  { key: '__rkExposureDescription', label: 'Описание по снимку РК', group: 'РК по снимкам' },
  ...STAMP_NAME_TEMPLATE_FIELDS.map((field) => ({
    key: `__welderName:${field.key}` as DocumentTemplateFieldKey,
    label: `${field.label} ФИО сварщика`,
    group: 'ФИО по официальному клейму',
  })),
]

const SYSTEM_DOCUMENT_FIELDS: Array<{
  key: DocumentTemplateFieldKey
  label: string
  group: string
  kind: 'text'
}> = [
  { key: '__systemDocumentTitle', label: 'Наименование документа', group: 'Текущий системный документ', kind: 'text' },
  { key: '__systemDocumentDate', label: 'Дата документа', group: 'Текущий системный документ', kind: 'text' },
  { key: '__systemDocumentNumber', label: '№ документа', group: 'Текущий системный документ', kind: 'text' },
]

type TemplateFieldOption = {
  key: DocumentTemplateFieldKey
  label: string
  group: string
  kind: 'text' | 'number'
}

const BASE_FIELD_OPTIONS: TemplateFieldOption[] = [
  ...SPECIAL_FIELDS.map((field) => ({
    ...field,
    kind: field.key === '__index' || field.key === '__groupIndex' ? 'number' as const : 'text' as const,
  })),
  ...WELD_FIELDS.filter(
    (field) =>
      !isVirtualWeldField(field) ||
      isGeneratedDocumentFieldKey(field.key) ||
      field.key === CONTROL_BASIS_SUMMARY_FIELD_KEY ||
      PRE_HEAT_TREATMENT_DEFECT_DESCRIPTION_FIELD_KEYS.has(field.key),
  ).map((field) => ({
    key: field.key as DocumentTemplateFieldKey,
    label: field.label,
    group: field.group,
    kind: field.kind === 'number' ? 'number' as const : 'text' as const,
  })),
]

const TEMPLATE_FIELD_LABELS = new Map<DocumentTemplateFieldKey, string>(
  [...PARTICIPANT_FIELDS, ...SPECIALIST_TEMPLATE_FIELDS, ...SYSTEM_DOCUMENT_FIELDS, ...BASE_FIELD_OPTIONS]
    .map(field => [field.key, field.label]),
)

const NUMERIC_TEMPLATE_FIELD_KEYS = new Set(
  BASE_FIELD_OPTIONS.filter((field) => field.kind === 'number').map((field) => field.key),
)

function isNumericTemplateField(field: DocumentTemplateFieldKey | undefined) {
  return Boolean(field && NUMERIC_TEMPLATE_FIELD_KEYS.has(field))
}

function isValidTemplateMultiplier(value: string | undefined) {
  if (!value?.trim()) return true
  const normalized = value.trim().replace(/\s+/g, '').replace(',', '.')
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized) && Number.isFinite(Number(normalized))
}

export type DocumentTemplateRepeatTarget = 'joint' | 'projectTitle' | 'subtitleCode' | 'line' | 'participants'

const REPEAT_TARGET_OPTIONS: Array<{
  value: DocumentTemplateRepeatTarget
  label: string
  description: string
}> = [
  { value: 'participants', label: 'Каждого участника работ', description: 'По участникам работ: одна строка на человека по выбранным стыкам. Повторяющиеся участники объединяются.' },
  {
    value: 'joint',
    label: 'Каждого стыка',
    description: 'Один блок (группа повторяющихся строк) Excel создается для каждого выбранного стыка.',
  },
  {
    value: 'projectTitle',
    label: 'Каждого проекта',
    description: 'Один блок (группа повторяющихся строк) Excel создается для каждого проекта.',
  },
  {
    value: 'subtitleCode',
    label: 'Каждого шифра',
    description: 'Один блок (группа повторяющихся строк) Excel создается для каждой связки «Проект + Шифр».',
  },
  {
    value: 'line',
    label: 'Каждой линии',
    description: 'Один блок (группа повторяющихся строк) Excel создается для каждой связки «Проект + Шифр + Линия».',
  },
]

const NAME_FIELD_OPTIONS: Array<{ key: DocumentTemplateNameFieldKey; label: string; group: string }> = [
  { key: '__periodFrom', label: 'Дата начала периода', group: 'Документ' },
  { key: '__periodTo', label: 'Дата окончания периода', group: 'Документ' },
  { key: '__formationDate', label: 'Дата формирования', group: 'Документ' },
  { key: '__documentType', label: 'Название вида документа', group: 'Документ' },
  { key: '__documentNumber', label: 'Порядковый номер документа', group: 'Документ' },
  ...WELD_FIELDS.filter((field) => !isVirtualWeldField(field)).map((field) => ({
    key: field.key as keyof WeldInput,
    label: field.label,
    group: field.group,
  })),
]

function getColumnLabel(column: number) {
  let value = ''
  let current = column
  while (current > 0) {
    const remainder = (current - 1) % 26
    value = String.fromCharCode(65 + remainder) + value
    current = Math.floor((current - 1) / 26)
  }
  return value
}

function getCellRow(address: string) {
  return Number(address.match(/\d+$/)?.[0] ?? 0)
}

function replaceCellRow(address: string, row: number) {
  return `${address.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? 'A'}${row}`
}

function getBindingParts(binding: DocumentTemplateCellBinding | undefined): DocumentTemplateCellPart[] {
  if (binding?.parts?.length) return binding.parts
  return binding?.field ? [{ field: binding.field }] : []
}

function formatTemplateBindingSummary(binding: DocumentTemplateCellBinding) {
  const labels = getBindingParts(binding).map((part) =>
    TEMPLATE_FIELD_LABELS.get(part.field) ?? part.field,
  )
  if (!labels.length) return 'Поле не выбрано'
  return labels.join(' + ')
}

function getInitialDraft(template: StoredDocumentTemplate): DocumentTemplateConstructorConfig {
  const normalized = template.constructorConfig
    ? normalizeDocumentTemplateConstructorConfig(template.constructorConfig, template.id)
    : {
        version: 1 as const,
        sheetName: template.sheetNames?.[0] ?? '',
        repeatMode: 'rows' as const,
        bindings: [],
      }

  return {
    ...normalized,
    nameConfig: isSystemDocumentTemplateId(template.id)
      ? undefined
      : normalized.nameConfig ?? createDefaultDocumentTemplateNameConfig(template.id),
  }
}

function getRepeatRowEnd(config: DocumentTemplateConstructorConfig) {
  return config.repeatRow ? Math.max(config.repeatRow, config.repeatRowEnd || config.repeatRow) : undefined
}

function isRowInRepeatBlock(config: DocumentTemplateConstructorConfig, row: number) {
  const repeatRowEnd = getRepeatRowEnd(config)
  return Boolean(config.repeatRow && repeatRowEnd && row >= config.repeatRow && row <= repeatRowEnd)
}

function getPreviewCellRowRange(
  preview: DocumentTemplateWorkbookPreview | null,
  address: string,
) {
  const row = getCellRow(address)
  const cell = preview?.cells.find((candidate) => candidate.address === address)
  return {
    start: cell?.row ?? row,
    end: (cell?.row ?? row) + Math.max(cell?.rowSpan ?? 1, 1) - 1,
  }
}

function isCellInRepeatBlock(
  config: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  address: string,
) {
  const repeatRowEnd = getRepeatRowEnd(config)
  if (!config.repeatRow || !repeatRowEnd) return false
  const range = getPreviewCellRowRange(preview, address)
  return range.start >= config.repeatRow && range.end <= repeatRowEnd
}

export function shouldShowDocumentTemplateRepeatControls(
  config: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  selectedCell: string,
) {
  return Boolean(selectedCell && isCellInRepeatBlock(config, preview, selectedCell))
}

export function includeTemplateCellInRepeatBlock(
  config: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  address: string,
): DocumentTemplateConstructorConfig {
  const range = getPreviewCellRowRange(preview, address)
  const currentEnd = getRepeatRowEnd(config)
  return {
    ...config,
    repeatRow: config.repeatRow ? Math.min(config.repeatRow, range.start) : range.start,
    repeatRowEnd: currentEnd ? Math.max(currentEnd, range.end) : range.end,
  }
}

export function getDocumentTemplateRepeatTarget(
  config: DocumentTemplateConstructorConfig,
): DocumentTemplateRepeatTarget {
  if (config.repeatMode === 'participants') return 'participants'
  if (config.repeatMode !== 'groups') return 'joint'
  if (
    config.repeatGroupBy === 'projectTitle' ||
    config.repeatGroupBy === 'subtitleCode' ||
    config.repeatGroupBy === 'line'
  ) {
    return config.repeatGroupBy
  }
  return 'joint'
}

export function applyDocumentTemplateRepeatTarget(
  config: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  target: DocumentTemplateRepeatTarget,
): DocumentTemplateConstructorConfig {
  const repeatMode = target === 'participants' ? 'participants' : target === 'joint' ? 'rows' : 'groups'
  return {
    ...config,
    repeatMode,
    repeatGroupBy: target !== 'participants' && target !== 'joint' ? target : undefined,
    participantKinds: repeatMode === 'participants' ? normalizeParticipantKinds(config.participantKinds) : undefined,
    bindings: config.bindings.map((binding) => {
      const insideRepeatBlock = isCellInRepeatBlock(config, preview, binding.cell)
      if (!insideRepeatBlock) {
        return binding.mode === 'summary' ? { ...binding, scope: undefined } : binding
      }
      if (repeatMode !== 'groups') {
        return mapCellContents(binding, convertDocumentTemplateBindingToJointRow)
      }
      return mapCellContents(binding, convertDocumentTemplateBindingToGroupSummary)
    }),
  }
}

function convertDocumentTemplateBindingToDocumentSummary(
  binding: DocumentTemplateCellBinding,
): DocumentTemplateCellBinding {
  const parts = getBindingParts(binding).map((part) => ({
    ...part,
    field: part.field === '__groupIndex' ? '__index' as const : part.field,
    compareField: part.compareField === '__groupIndex' ? '__index' as const : part.compareField,
  }))
  return {
    ...binding,
    mode: 'summary',
    field: undefined,
    parts,
    uniqueParts: undefined,
    uniqueValues:
      binding.mode === 'summary'
        ? binding.uniqueValues ?? true
        : binding.uniqueParts ?? true,
    scope: undefined,
  }
}

export function pasteDocumentTemplateCellBinding(
  config: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  copiedBinding: DocumentTemplateCellBinding,
  targetCell: string,
  templateId?: StoredDocumentTemplate['id'],
): DocumentTemplateConstructorConfig {
  const copied = cloneDocumentTemplateCellBinding(copiedBinding)
  let nextBinding: DocumentTemplateCellBinding

  if (config.repeatRow && isCellInRepeatBlock(config, preview, targetCell)) {
    nextBinding = config.repeatMode === 'groups'
      ? mapCellContents(copied, convertDocumentTemplateBindingToGroupSummary)
      : mapCellContents(copied, convertDocumentTemplateBindingToJointRow)
  } else if (config.repeatRow) {
    nextBinding = mapCellContents(copied, convertDocumentTemplateBindingToDocumentSummary)
  } else if (copied.mode === 'row' || copied.scope === 'group') {
    nextBinding = mapCellContents(copied, convertDocumentTemplateBindingToJointRow)
  } else {
    nextBinding = mapCellContents(copied, convertDocumentTemplateBindingToDocumentSummary)
  }

  nextBinding = { ...nextBinding, cell: targetCell }
  const nextConfig = {
    ...config,
    bindings: [
      ...config.bindings.filter((binding) => binding.cell !== targetCell),
      nextBinding,
    ],
  }

  const result = !config.repeatRow && nextBinding.mode === 'row'
    ? includeTemplateCellInRepeatBlock(nextConfig, preview, targetCell)
    : nextConfig
  return templateId ? normalizeDocumentTemplateConstructorConfig(result, templateId) : result
}

export function getUnavailableDocumentTemplatePasteFields(
  config: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  copiedBinding: DocumentTemplateCellBinding,
  targetCell: string,
  availableFields: ReadonlySet<DocumentTemplateFieldKey>,
  templateId?: StoredDocumentTemplate['id'],
) {
  const candidate = pasteDocumentTemplateCellBinding(config, preview, copiedBinding, targetCell, templateId)
  const pastedBinding = candidate.bindings.find((binding) => binding.cell === targetCell)
  if (!pastedBinding) return []

  const fields = [...getBindingParts(pastedBinding), ...(pastedBinding.supportContent ? getBindingParts(supportCellBinding(pastedBinding)) : [])].flatMap((part) =>
    part.compareField ? [part.field, part.compareField] : [part.field],
  )
  return [...new Set(fields.filter((field) => !availableFields.has(field)))]
}

export function validateDocumentTemplateBuilderConfig(
  draft: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  options: { requireNameConfig?: boolean } = {},
) {
  return getDocumentTemplateBuilderIssues(draft, preview, options)[0]?.message ?? null
}

export type DocumentTemplateBuilderIssue = {
  message: string
  cell?: string
  family?: 'С/У' | 'Т'
}

export function getDocumentTemplateBuilderIssues(
  draft: DocumentTemplateConstructorConfig,
  preview: DocumentTemplateWorkbookPreview | null,
  options: { requireNameConfig?: boolean } = {},
) {
  const assemblies = draft.bindings.flatMap<{ binding: DocumentTemplateCellBinding; family?: DocumentTemplateBuilderIssue['family'] }>(
    binding => binding.supportContent
      ? [{ binding, family: 'С/У' }, { binding: supportCellBinding(binding), family: 'Т' }]
      : [{ binding }],
  )
  const issues: DocumentTemplateBuilderIssue[] = getParticipantTemplateIssues({ ...draft, bindings: assemblies.map(entry => entry.binding) })
  if (!draft.sheetName) issues.push({ message: 'Выберите лист шаблона.' })
  if (!draft.bindings.length) issues.push({ message: 'Назначьте хотя бы одну ячейку.' })
  const rowBindings = draft.bindings.filter((binding) => binding.mode === 'row')
  const groupBindings = draft.bindings.filter(
    (binding) => binding.mode === 'summary' && binding.scope === 'group',
  )
  const repeatBindings = [...rowBindings, ...groupBindings]
  const repeatRowEnd = getRepeatRowEnd(draft)
  if (repeatBindings.length && !draft.repeatRow) issues.push({ message: 'Выберите повторяемый блок строк.' })
  const outsideRowBindings = repeatBindings.filter(
    (binding) => !isCellInRepeatBlock(draft, preview, binding.cell),
  )
  if (outsideRowBindings.length) {
    const addresses = outsideRowBindings.map((binding) => binding.cell).join(', ')
    issues.push({ message: `Ячейки ${addresses} находятся вне повторяемого блока строк ${draft.repeatRow}–${repeatRowEnd}.` })
  }
  if (
    draft.repeatRow &&
    draft.bindings.some((binding) => {
      if (binding.mode === 'row' || binding.scope === 'group') return false
      const range = getPreviewCellRowRange(preview, binding.cell)
      return range.end >= draft.repeatRow! && range.start <= repeatRowEnd!
    })
  ) {
    issues.push({ message: 'Сводные ячейки должны находиться вне повторяемого блока строк.' })
  }
  for (const binding of draft.bindings.filter(binding => !getBindingParts(binding).length && (!binding.supportContent || !getBindingParts(supportCellBinding(binding)).length))) {
    issues.push({ cell: binding.cell, message: `Ячейка ${binding.cell}: выберите поле для заполнения или нажмите «Убрать назначение», чтобы оставить её как в Excel.` })
  }
  for (const { binding, family } of assemblies) {
    const parts = getBindingParts(binding)
    for (const [partIndex, part] of parts.entries()) {
      const addIssue = (message: string) => issues.push({
        cell: binding.cell, family,
        message: `В ячейке ${binding.cell}${family ? ` (${family})` : ''}, часть ${partIndex + 1}: ${message}`,
      })
      if ((part.numericOperation || part.multiplier?.trim()) && !isNumericTemplateField(part.field)) {
        addIssue('числовая формула доступна только для числового поля.')
      }
      if (part.numericOperation && !part.compareField) {
        addIssue('выберите второе числовое поле.')
      }
      if (part.compareField && !isNumericTemplateField(part.compareField)) {
        addIssue('второе поле формулы должно быть числовым.')
      }
      if (!isValidTemplateMultiplier(part.multiplier)) {
        addIssue('укажите корректный коэффициент умножения.')
      }
    }
  }
  if (draft.repeatMode === 'groups' && !draft.repeatGroupBy) {
    issues.push({ message: 'Выберите поле группировки повторяемого блока.' })
  }
  if (draft.repeatMode !== 'groups' && groupBindings.length) {
    issues.push({ message: 'Данные текущей группы доступны только при повторении блока по группам.' })
  }
  if (options.requireNameConfig !== false) {
    const nameParts = draft.nameConfig?.parts ?? []
    if (!nameParts.some((part) => part.type === 'field' ? Boolean(part.field) : Boolean(part.text?.trim()))) {
      issues.push({ message: 'Добавьте хотя бы одно поле или текст для названия документа.' })
    }
    if (nameParts.some((part) => part.type === 'field' && !part.field)) {
      issues.push({ message: 'Для каждой части названия типа «Поле» выберите поле системы.' })
    }
  }
  return issues
}

export function getDocumentTemplateRepeatedRows(config: DocumentTemplateConstructorConfig, itemCount: number) {
  if (!config.repeatRow || itemCount <= 0) return 0
  return (getRepeatRowEnd(config)! - config.repeatRow + 1) * itemCount
}

export function DocumentTemplateBuilder({ template, onClose, onSave }: DocumentTemplateBuilderProps) {
  const confirm = useConfirmAction()
  const isSystemTemplate = isSystemDocumentTemplateId(template.id)
  const [preview, setPreview] = useState<DocumentTemplateWorkbookPreview | null>(null)
  const { params, update } = useWorkspaceNavigation()
  const selectedSheet = params.get('sheet')
  const knownSheets = preview?.sheetNames ?? template.sheetNames
  const sheet = selectedSheet && knownSheets?.includes(selectedSheet) ? selectedSheet : getInitialDraft(template).sheetName
  const draftForSheet = (name: string) => {
    const original = getInitialDraft(template)
    return name && name !== original.sheetName ? { ...original, sheetName: name, repeatRow: undefined, repeatRowEnd: undefined, repeatMode: 'rows' as const, repeatGroupBy: undefined, bindings: [] } : original
  }
  const [draft, setDraft] = useState<DocumentTemplateConstructorConfig>(() => draftForSheet(sheet))
  const [viewedSheet, setViewedSheet] = useState(sheet)
  const [selectedCell, setSelectedCell] = useState(template.constructorConfig?.bindings[0]?.cell ?? '')
  if (viewedSheet !== sheet) {
    setViewedSheet(sheet)
    setDraft(draftForSheet(sheet))
    setSelectedCell('')
  }
  const [activeTab, setActiveTab] = useWorkspaceParam('builderTab', isSystemTemplate ? ['content'] as const : ['content', 'name'] as const, 'content')
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const isDirty = JSON.stringify(draft) !== JSON.stringify(getInitialDraft(template))
  const approveClose = useWorkspaceFormGuard(isDirty, isSaving, ['tab','group','template','profile','panel','sheet'])
  useSettingsDirty('templates.constructor', isDirty, isSaving)
  const requestClose = async () => {
    if (isSaving) return
    if (!isDirty || await confirm({ title: 'Закрыть конструктор?', description: 'Несохранённые изменения будут потеряны.', confirmLabel: 'Закрыть без сохранения', cancelLabel: 'Остаться', tone: 'warning' })) { approveClose(); onClose() }
  }
  const [error, setError] = useState<string | null>(null)
  const [cellContextMenu, setCellContextMenu] = useState<ContextActionMenuState>(null)
  const [cellClipboard, setCellClipboard] = useState<DocumentTemplateCellClipboardPayload | null>(() =>
    typeof window === 'undefined'
      ? null
      : readDocumentTemplateCellClipboard(userStorage),
  )

  useEffect(() => {
    let mounted = true
    setIsLoading(true)
    readDocumentTemplateWorkbookPreview(template, draft.sheetName)
      .then((nextPreview) => {
        if (!mounted) return
        setPreview(nextPreview)
        setDraft((current) => ({
          ...current,
          sheetName: nextPreview.sheetName,
        }))
        setSelectedCell((current) => current || nextPreview.cells[0]?.address || 'A1')
      })
      .catch((reason) => {
        if (mounted) setError(reason instanceof Error ? reason.message : 'Не удалось открыть Excel-шаблон.')
      })
      .finally(() => {
        if (mounted) setIsLoading(false)
      })
    return () => {
      mounted = false
    }
  }, [template, draft.sheetName])

  useEffect(() => {
    setError(null)
  }, [draft])

  const [editingSupportCell, setEditingSupportCell] = useState<string | null>(null)
  const storedBinding = draft.bindings.find((binding) => binding.cell === selectedCell)
  const editingSupport = editingSupportCell === selectedCell && Boolean(storedBinding?.supportContent)
  const editingFamily = storedBinding?.supportContent ? (editingSupport ? 'Т' : 'С/У') : undefined
  const selectedBinding = editingSupport && storedBinding ? supportCellBinding(storedBinding) : storedBinding
  const supportsCurrentDocumentFields = isSystemTemplate || isLayeredControlDocumentType(template.id)
  const builderIssues = useMemo(
    () => getDocumentTemplateBuilderIssues(draft, preview, { requireNameConfig: !isSystemTemplate }),
    [draft, isSystemTemplate, preview],
  )
  const selectedCellIssues = builderIssues.filter((issue) => issue.cell === selectedCell)
  const sortedBindings = useMemo(
    () => [...draft.bindings].sort((left, right) => left.cell.localeCompare(right.cell, 'en', { numeric: true })),
    [draft.bindings],
  )
  const bindingsByCell = useMemo(
    () => new Map(draft.bindings.map((binding) => [binding.cell, binding])),
    [draft.bindings],
  )
  const fieldGroups = useMemo(() => {
    const participantFields: TemplateFieldOption[] = draft.repeatMode === 'participants'
      ? PARTICIPANT_FIELDS.map(field => ({ ...field, group: 'Участник работ', kind: 'text' })) : []
    const fieldOptions = [...participantFields, ...(supportsCurrentDocumentFields
      ? [...getSpecialistTemplateFields(template.id).map(field => ({ key: field.key, label: field.label, group: 'Специалисты документа', kind: 'text' as const })), ...SYSTEM_DOCUMENT_FIELDS, ...BASE_FIELD_OPTIONS]
      : BASE_FIELD_OPTIONS
    )].filter((field) => (field.key !== '__groupIndex' || draft.repeatMode === 'groups')
      && normalizeDocumentTemplateStageField(field.key, template.id) === field.key)
    const groups = new Map<string, TemplateFieldOption[]>()
    for (const field of fieldOptions) {
      const values = groups.get(field.group) ?? []
      values.push(field)
      groups.set(field.group, values)
    }
    return Array.from(groups.entries())
  }, [draft.repeatMode, supportsCurrentDocumentFields, template.id])
  const availableTemplateFields = useMemo(
    () => new Set<DocumentTemplateFieldKey>([
      ...fieldGroups.flatMap(([, fields]) => fields.map((field) => field.key)),
      '__welderName',
      ...(supportsCurrentDocumentFields
        ? ['__systemDocumentMethods', '__systemDocumentResult'] as const
        : []),
    ]),
    [fieldGroups, supportsCurrentDocumentFields],
  )
  const repeatTarget = getDocumentTemplateRepeatTarget(draft)
  const selectedCellInsideRepeatBlock = selectedCell
    ? isCellInRepeatBlock(draft, preview, selectedCell)
    : false
  const showRepeatControls = shouldShowDocumentTemplateRepeatControls(
    draft,
    preview,
    selectedCell,
  )
  const selectedModeInfo = useMemo(() => {
    if (!draft.repeatRow) {
      if (selectedBinding?.mode === 'summary') {
        return {
          label: 'Сводка по всему документу',
          description: 'Ячейка собирает значения из всех выбранных стыков и заполняется один раз.',
        }
      }
      return {
        label: 'Данные отдельного стыка',
        description: 'Строки-пример будут автоматически выбраны по размеру этой ячейки.',
      }
    }
    if (selectedCellInsideRepeatBlock) {
      if (draft.repeatMode === 'participants') {
        return {
          label: 'Данные участника работ',
          description: 'Ячейка заполняется отдельно для каждого человека в списке.',
        }
      }
      if (draft.repeatMode === 'groups') {
        return {
          label: 'Данные текущей группы',
          description: 'Система собирает значения всех стыков текущего проекта, шифра или линии. Одинаковые значения можно оставить один раз.',
        }
      }
      return {
        label: 'Данные отдельного стыка',
        description: 'Ячейка заполняется отдельно для каждого выбранного стыка.',
      }
    }
    return {
      label: 'Сводка по всему документу',
      description: 'Ячейка собирает значения из всех выбранных стыков и заполняется один раз.',
    }
  }, [draft.repeatMode, draft.repeatRow, selectedBinding?.mode, selectedCellInsideRepeatBlock])

  const readCurrentCellClipboard = useCallback(() => {
    if (typeof window === 'undefined') return cellClipboard
    const storedClipboard = readDocumentTemplateCellClipboard(userStorage)
    setCellClipboard(storedClipboard)
    return storedClipboard
  }, [cellClipboard])

  const copyCellBinding = useCallback((binding: DocumentTemplateCellBinding) => {
    const payload = createDocumentTemplateCellClipboardPayload({
      binding,
      templateId: template.id,
      templateFileName: template.fileName,
      sheetName: draft.sheetName,
    })
    if (typeof window !== 'undefined') {
      writeDocumentTemplateCellClipboard(userStorage, payload)
    }
    setCellClipboard(payload)
  }, [draft.sheetName, template.fileName, template.id])

  const getCellPasteIssue = useCallback((
    cell: string,
    clipboard: DocumentTemplateCellClipboardPayload,
  ) => {
    if (clipboard.binding.supportContent && !isLnkConclusionTemplateId(template.id) && template.id !== 'tvmtConclusion') {
      return 'Ячейку с вариантами С/У и Т можно вставить в шаблон заключения НК.'
    }
    const unavailableFields = getUnavailableDocumentTemplatePasteFields(
      draft,
      preview,
      clipboard.binding,
      cell,
      availableTemplateFields,
      template.id,
    )
    if (!unavailableFields.length) return null
    const labels = unavailableFields.map((field) => TEMPLATE_FIELD_LABELS.get(field) ?? field)
    return `Для этого шаблона недоступны поля: ${labels.join(', ')}.`
  }, [availableTemplateFields, draft, preview, template.id])

  const pasteCellBinding = useCallback((cell: string, clipboard: DocumentTemplateCellClipboardPayload) => {
    const pasteIssue = getCellPasteIssue(cell, clipboard)
    if (pasteIssue) {
      setError(pasteIssue)
      return
    }
    setSelectedCell(cell)
    setDraft((current) => pasteDocumentTemplateCellBinding(current, preview, clipboard.binding, cell, template.id))
  }, [getCellPasteIssue, preview, template.id])

  const removeCellBinding = useCallback((cell: string) => {
    setSelectedCell(cell)
    setDraft((current) => ({
      ...current,
      bindings: current.bindings.filter((binding) => binding.cell !== cell),
    }))
  }, [])

  const openCellContextMenu = useCallback((
    event: ReactMouseEvent<HTMLTableCellElement>,
    cell: string,
    binding: DocumentTemplateCellBinding | undefined,
  ) => {
    event.preventDefault()
    setSelectedCell(cell)
    const clipboard = typeof window === 'undefined'
      ? cellClipboard
      : readDocumentTemplateCellClipboard(userStorage)
    const pasteIssue = clipboard ? getCellPasteIssue(cell, clipboard) : null
    setCellClipboard(clipboard)
    setCellContextMenu({
      x: event.clientX,
      y: event.clientY,
      anchorElement: event.currentTarget,
      heading: `Ячейка ${cell}`,
      description: binding ? formatTemplateBindingSummary(binding) : 'Назначение не задано',
      items: [
        {
          id: 'copy-cell-binding',
          label: 'Копировать содержимое',
          description: 'Все поля и правила заполнения ячейки',
          icon: Copy,
          disabled: !binding,
          title: binding ? undefined : 'В ячейке нет назначенного содержимого.',
          onSelect: () => binding && copyCellBinding(binding),
        },
        {
          id: 'paste-cell-binding',
          label: binding ? 'Вставить с заменой' : 'Вставить содержимое',
          description: clipboard && !pasteIssue
            ? `Из ${clipboard.source.cell} · ${clipboard.source.templateFileName}`
            : undefined,
          icon: ClipboardPaste,
          disabled: !clipboard || Boolean(pasteIssue),
          title: pasteIssue ?? (clipboard ? undefined : 'Сначала скопируйте настроенную ячейку.'),
          onSelect: () => clipboard && pasteCellBinding(cell, clipboard),
        },
        { type: 'separator', id: 'cell-binding-separator' },
        {
          id: 'clear-cell-binding',
          label: 'Очистить назначение',
          icon: Trash2,
          disabled: !binding,
          danger: true,
          title: binding ? undefined : 'В ячейке нет назначенного содержимого.',
          onSelect: () => binding && removeCellBinding(cell),
        },
      ],
    })
  }, [cellClipboard, copyCellBinding, getCellPasteIssue, pasteCellBinding, removeCellBinding])

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage) return
      if (event.key !== null && event.key !== scopedStorageKey(DOCUMENT_TEMPLATE_CELL_CLIPBOARD_STORAGE_KEY)) return
      setCellClipboard(readDocumentTemplateCellClipboard(userStorage))
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [])

  useEffect(() => {
    if (activeTab !== 'content') return
    const handleClipboardShortcut = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      const target = event.target
      if (
        target instanceof HTMLElement
        && (
          target.isContentEditable
          || target.tagName === 'INPUT'
          || target.tagName === 'TEXTAREA'
          || target.tagName === 'SELECT'
        )
      ) return

      if (isCopyShortcut(event) && storedBinding) {
        event.preventDefault()
        if (!event.repeat) copyCellBinding(storedBinding)
        return
      }
      if (!isPasteShortcut(event) || !selectedCell) return
      const clipboard = readCurrentCellClipboard()
      if (!clipboard) return
      event.preventDefault()
      if (!event.repeat) pasteCellBinding(selectedCell, clipboard)
    }
    window.addEventListener('keydown', handleClipboardShortcut)
    return () => window.removeEventListener('keydown', handleClipboardShortcut)
  }, [activeTab, copyCellBinding, pasteCellBinding, readCurrentCellClipboard, storedBinding, selectedCell])

  const setRepeatRow = (row: number) => {
    const currentStart = draft.repeatRow
    const currentEnd = getRepeatRowEnd(draft)
    if (currentStart && currentEnd && currentStart === currentEnd && row > currentStart) {
      setDraft((current) => {
        const next = { ...current, repeatRowEnd: row }
        return applyDocumentTemplateRepeatTarget(
          next,
          preview,
          getDocumentTemplateRepeatTarget(current),
        )
      })
      return
    }
    const moves = new Map<string, string>()
    if (currentStart === currentEnd && row !== currentStart) {
      const hidden = new Set(preview?.hiddenCells)
      const occupied = new Set(draft.bindings
        .filter(binding => binding.mode !== 'row' && binding.scope !== 'group')
        .map(binding => binding.cell))
      for (const binding of draft.bindings) {
        if (binding.mode !== 'row' && binding.scope !== 'group') continue
        const target = replaceCellRow(binding.cell, row)
        if (hidden.has(target)) {
          setError(`Ячейка ${target} находится внутри объединённой ячейки. Выберите другую строку для переноса.`)
          return
        }
        if (occupied.has(target)) {
          setError(`Ячейка ${target} уже настроена. Выберите другую строку для переноса.`)
          return
        }
        occupied.add(target)
        moves.set(binding.cell, target)
      }
    }
    const next = { ...draft, repeatRow: row, repeatRowEnd: row,
      bindings: draft.bindings.map(binding => moves.has(binding.cell)
        ? { ...binding, cell: moves.get(binding.cell)! } : binding) }
    setDraft(applyDocumentTemplateRepeatTarget(next, preview, getDocumentTemplateRepeatTarget(draft)))
    const selectedTarget = moves.get(selectedCell)
    if (selectedTarget) setSelectedCell(selectedTarget)
    if (editingSupportCell && moves.has(editingSupportCell)) setEditingSupportCell(moves.get(editingSupportCell)!)
  }

  const setRepeatBlockBoundary = (boundary: 'start' | 'end', value: number) => {
    if (!Number.isFinite(value) || value < 1) return
    const row = Math.floor(value)
    setDraft((current) => {
      const next = boundary === 'start'
        ? {
          ...current,
          repeatRow: row,
          repeatRowEnd: Math.max(row, getRepeatRowEnd(current) || row),
        }
        : {
        ...current,
        repeatRow: current.repeatRow ?? row,
        repeatRowEnd: Math.max(current.repeatRow ?? row, row),
      }
      return applyDocumentTemplateRepeatTarget(
        next,
        preview,
        getDocumentTemplateRepeatTarget(current),
      )
    })
  }

  const updateSelectedBinding = (patch: Partial<DocumentTemplateCellBinding>) => {
    if (!selectedCell) return
    setDraft((current) => {
      const existing = current.bindings.find((binding) => binding.cell === selectedCell)
      if (editingSupport && existing?.supportContent) {
        const supportContent = cellContent({ ...supportCellBinding(existing), ...patch })
        return { ...current, bindings: current.bindings.map(binding => binding === existing ? { ...existing, supportContent } : binding) }
      }
      const startsRepeatBlock = !current.repeatRow
      const insideRepeatBlock =
        startsRepeatBlock || isCellInRepeatBlock(current, preview, selectedCell)
      const usesCurrentGroup = current.repeatMode === 'groups' && insideRepeatBlock
      const defaultMode = usesCurrentGroup ? 'summary' : insideRepeatBlock ? 'row' : 'summary'
      const nextBinding: DocumentTemplateCellBinding = {
        cell: selectedCell,
        mode: existing?.mode ?? defaultMode,
        emptyMode: existing?.emptyMode ?? 'blank',
        separator: existing?.separator ?? 'comma',
        ...existing,
        ...patch,
      }
      if (usesCurrentGroup) {
        nextBinding.mode = 'summary'
        nextBinding.scope = 'group'
        nextBinding.uniqueParts = undefined
        nextBinding.uniqueValues ??= true
      } else if (nextBinding.mode === 'summary') {
        nextBinding.scope = undefined
      }
      const nextDraft = {
        ...current,
        bindings: [...current.bindings.filter((binding) => binding.cell !== selectedCell), nextBinding],
      }
      return nextBinding.mode === 'row' || nextBinding.scope === 'group'
        ? includeTemplateCellInRepeatBlock(nextDraft, preview, selectedCell)
        : nextDraft
    })
  }

  const setSeparateContent = async (enabled: boolean) => {
    if (!storedBinding) return
    if (!enabled && !await confirm({ title: 'Использовать одно заполнение?', description: 'Для обеих групп будет использована сборка С/У. Отдельная сборка Т будет удалена.', confirmLabel: 'Использовать сборку С/У' })) return
    setDraft(current => ({ ...current, bindings: current.bindings.map(binding => {
      if (binding.cell !== selectedCell) return binding
      const { supportContent, ...base } = binding
      return enabled ? { ...base, supportContent: structuredClone(cellContent(base)) } : base
    }) }))
    setEditingSupportCell(enabled ? selectedCell : null)
  }

  const updateSelectedParts = (parts: DocumentTemplateCellPart[]) => {
    updateSelectedBinding({
      parts,
      field: undefined,
    })
  }

  const removeSelectedBinding = () => {
    removeCellBinding(selectedCell)
  }

  const updateNameParts = (parts: DocumentTemplateNamePart[]) => {
    setDraft((current) => ({
      ...current,
      nameConfig: { parts },
    }))
  }

  const validate = () => {
    return validateDocumentTemplateBuilderConfig(draft, preview, {
      requireNameConfig: !isSystemTemplate,
    })
  }

  const handleSave = async () => {
    const validationError = validate()
    if (validationError) {
      setError(validationError)
      return
    }
    setIsSaving(true)
    setError(null)
    try {
      if (await onSave(draft)) { approveClose(); onClose() }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить настройки конструктора.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <LargeDialogShell onEscape={() => void requestClose()} escapeDisabled={isSaving} ariaLabel="Конструктор шаблона" maxWidthClassName="max-w-[1500px]" maxHeightClassName="max-h-[94vh]" overlayClassName="z-[90] bg-slate-950/35">
      <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
        <div>
          <h3 className="text-lg font-semibold text-slate-950">Конструктор шаблона</h3>
          <p className="mt-1 text-sm text-slate-500">
            {isSystemTemplate
              ? 'Настройте заполнение Excel. Наименование файла система возьмет из заявки или заключения.'
              : 'Настройте заполнение Excel и автоматическое название сформированного документа.'}
          </p>
        </div>
        <button type="button" onClick={() => void requestClose()} className="rounded-md p-2 text-slate-500 hover:bg-slate-100" aria-label="Закрыть">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex gap-1 border-b border-slate-200 bg-white px-5 pt-2" role="tablist" aria-label="Разделы конструктора">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'content'}
          onClick={() => setActiveTab('content')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ${
            activeTab === 'content'
              ? 'border-sky-600 text-sky-800'
              : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
          }`}
        >
          <TableProperties className="h-4 w-4" />
          Заполнение
        </button>
        {!isSystemTemplate ? (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'name'}
            onClick={() => setActiveTab('name')}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold ${
              activeTab === 'name'
                ? 'border-sky-600 text-sky-800'
                : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800'
            }`}
          >
            <FileText className="h-4 w-4" />
            Название
          </button>
        ) : null}
      </div>

      {activeTab === 'content' ? (
        <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-h-0 overflow-auto bg-slate-100/70 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-white px-3 py-2">
            <label className="text-xs font-semibold uppercase text-slate-500">Лист</label>
            <Select
              aria-label="Лист шаблона"
              value={draft.sheetName}
              onChange={event => update({ sheet: event.target.value })}
              className="h-9 w-auto min-w-24 max-w-full shrink-0 rounded-md border-slate-300 py-1 text-sm sm:max-w-sm"
            >
              {(preview?.sheetNames ?? template.sheetNames ?? []).map((sheetName) => (
                <option key={sheetName} value={sheetName}>
                  {sheetName}
                </option>
              ))}
            </Select>
            <span className="text-xs text-slate-500">Выберите ячейку и укажите, какие данные в нее выводить.</span>
          </div>

          {supportsDocumentNumberStages(template.id) ? (
            <p className="mb-3 text-xs text-slate-600">Поля НК заполняются по этапу текущего документа: «Основной» или «До ТО». Один шаблон используется для обоих этапов.</p>
          ) : null}

          {isLoading ? (
            <div className="rounded-md border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">Открываю Excel...</div>
          ) : preview ? (
            <div className="overflow-auto rounded-md border border-slate-300 bg-white shadow-sm">
              <table className="border-separate border-spacing-0 text-xs text-slate-700">
                <thead className="sticky top-0 z-20">
                  <tr>
                    <th className="sticky left-0 z-30 h-8 min-w-12 border-b border-r border-slate-300 bg-slate-200" />
                    {Array.from({ length: preview.columnCount }, (_, index) => preview.startColumn + index).map((column) => (
                      <th key={column} className="h-8 min-w-28 border-b border-r border-slate-300 bg-slate-200 px-2 font-semibold text-slate-600">
                        {getColumnLabel(column)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {Array.from({ length: preview.rowCount }, (_, index) => preview.startRow + index).map((row) => {
                    const inRepeatBlock = isRowInRepeatBlock(draft, row)
                    const cells = preview.cells
                      .filter((cell) => cell.row === row)
                      .sort((left, right) => left.column - right.column)
                    return (
                      <tr key={row}>
                        <th className={`sticky left-0 z-10 border-b border-r border-slate-300 p-1 ${inRepeatBlock ? 'bg-sky-50' : 'bg-slate-100'}`}>
                          <button
                            type="button"
                            onClick={() => setRepeatRow(row)}
                            aria-pressed={inRepeatBlock}
                            title="Выбрать строку или расширить повторяемый блок"
                            className={`flex h-7 w-full items-center justify-center rounded text-xs font-semibold ${
                              inRepeatBlock ? 'bg-sky-100 text-sky-800 hover:bg-sky-200' : 'text-slate-500 hover:bg-sky-50 hover:text-sky-700'
                            }`}
                          >
                            {row}
                          </button>
                        </th>
                        {cells.map((cell) => {
                          const binding = bindingsByCell.get(cell.address)
                          const selected = selectedCell === cell.address
                          return (
                            <td
                              key={cell.address}
                              rowSpan={cell.rowSpan}
                              colSpan={cell.columnSpan}
                              tabIndex={selected ? 0 : -1}
                              aria-label={`Ячейка ${cell.address}`}
                              onFocus={() => setSelectedCell(cell.address)}
                              onClick={(event) => {
                                event.currentTarget.focus()
                                setCellContextMenu(null)
                                setSelectedCell(cell.address)
                              }}
                              onContextMenu={(event) => {
                                event.currentTarget.focus()
                                openCellContextMenu(event, cell.address, binding)
                              }}
                              className={`relative h-11 max-w-60 cursor-pointer border-b border-r border-slate-200 px-2 py-1 align-middle ${
                                selected
                                  ? 'bg-sky-100 ring-1 ring-inset ring-sky-400'
                                  : inRepeatBlock
                                    ? 'bg-sky-50 hover:bg-sky-100'
                                    : binding
                                      ? 'bg-emerald-50 hover:bg-emerald-100'
                                      : 'bg-white hover:bg-slate-50'
                              }`}
                            >
                              <div className="line-clamp-2 min-w-24 whitespace-pre-line">{cell.value}</div>
                              {binding ? (
                                <span className="absolute right-1 top-1 rounded-full bg-emerald-600 p-0.5 text-white">
                                  <Check className="h-2.5 w-2.5" />
                                </span>
                              ) : null}
                            </td>
                          )
                        })}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {preview.truncated ? (
                <div className="sticky bottom-0 border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Для быстрого конструктора показаны первые 80 строк и 40 столбцов. Исходный файл при формировании не обрезается.
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <aside className="min-h-0 overflow-auto border-l border-slate-200 bg-white p-4">
          <section className="mb-4 overflow-hidden rounded-md border border-slate-200 bg-slate-50">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 bg-white px-3 py-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ListChecks className="h-4 w-4 text-sky-700" />
                Назначения и проверка
              </div>
              <div className="flex gap-1.5 text-[11px] font-semibold">
                <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-600">{draft.bindings.length}</span>
                <span className={`rounded px-2 py-0.5 ${builderIssues.length ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                  {builderIssues.length ? `Ошибок: ${builderIssues.length}` : 'Готово'}
                </span>
              </div>
            </div>
            <div className="max-h-44 overflow-auto p-2">
              {sortedBindings.length ? sortedBindings.map((binding) => (
                <button
                  key={binding.cell}
                  type="button"
                  onClick={() => setSelectedCell(binding.cell)}
                  className={`mb-1 flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs last:mb-0 ${selectedCell === binding.cell ? 'bg-sky-100 text-sky-900' : 'bg-white text-slate-600 hover:bg-slate-100'}`}
                >
                  <span className="w-10 shrink-0 font-mono font-semibold">{binding.cell}</span>
                  <span className="min-w-0 flex-1 truncate">{formatTemplateBindingSummary(binding)}</span>
                  {builderIssues.some((issue) => issue.cell === binding.cell) ? <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-600" /> : null}
                </button>
              )) : <div className="px-2 py-3 text-xs text-slate-500">Назначенных ячеек пока нет.</div>}
            </div>
            {builderIssues.length ? (
              <div className="max-h-32 overflow-auto border-t border-rose-100 bg-rose-50/70 p-2">
                {builderIssues.map((issue, index) => (
                  <button
                    key={`${issue.message}-${index}`}
                    type="button"
                    onClick={() => {
                      if (!issue.cell) return
                      setSelectedCell(issue.cell)
                      if (issue.family) setEditingSupportCell(issue.family === 'Т' ? issue.cell : null)
                    }}
                    disabled={!issue.cell}
                    className="block w-full rounded px-2 py-1 text-left text-xs leading-4 text-rose-700 hover:bg-rose-100 disabled:cursor-default"
                  >
                    {issue.message}
                  </button>
                ))}
              </div>
            ) : null}
          </section>

          <div className="flex items-center gap-2">
            <MousePointer2 className="h-4 w-4 text-sky-700" />
            <div className="text-sm font-semibold text-slate-900">Выбранная ячейка</div>
            <span className="ml-auto rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-700">{selectedCell || '—'}</span>
          </div>

          {selectedCellIssues.length ? (
            <div className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs leading-5 text-rose-700">
              {selectedCellIssues.map((issue) => <div key={issue.message}>{issue.message}</div>)}
            </div>
          ) : null}

          {showRepeatControls ? (
            <div className="mt-4 rounded-md border border-sky-200 bg-sky-50/70 p-3">
              <div className="text-xs font-semibold uppercase text-sky-800">Формирование строк</div>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                Эта ячейка входит в копируемый блок. Укажите, для чего создавать его копию.
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-xs text-slate-600">
                  Строка с
                  <input
                    type="number"
                    min={1}
                    value={draft.repeatRow ?? ''}
                    onChange={(event) => setRepeatBlockBoundary('start', Number(event.target.value))}
                    className="mt-1 h-9 w-full rounded-md border-sky-200 bg-white px-2 text-sm text-slate-800"
                    aria-label="Начальная строка повторяемого блока"
                  />
                </label>
                <label className="text-xs text-slate-600">
                  Строка по
                  <input
                    type="number"
                    min={draft.repeatRow ?? 1}
                    value={getRepeatRowEnd(draft) ?? ''}
                    onChange={(event) => setRepeatBlockBoundary('end', Number(event.target.value))}
                    className="mt-1 h-9 w-full rounded-md border-sky-200 bg-white px-2 text-sm text-slate-800"
                    aria-label="Конечная строка повторяемого блока"
                  />
                </label>
              </div>
              <label className="mt-3 block">
                <span className="text-xs font-semibold text-slate-600">Создавать блок для</span>
                <Select
                  aria-label="Создавать блок для"
                  value={repeatTarget}
                  onChange={(event) =>
                    setDraft((current) =>
                      applyDocumentTemplateRepeatTarget(
                        current,
                        preview,
                        event.target.value as DocumentTemplateRepeatTarget,
                      ),
                    )
                  }
                  className="mt-1 w-full rounded-md border-sky-200 bg-white text-sm text-slate-800"
                >
                  {REPEAT_TARGET_OPTIONS.filter(option => option.value !== 'participants' || isManualGeneratedDocumentType(template.id)).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
                <span className="mt-1 block text-xs leading-5 text-slate-500">
                  {REPEAT_TARGET_OPTIONS.find((option) => option.value === repeatTarget)?.description}
                </span>
              </label>
              {draft.repeatMode === 'participants' ? <div className="mt-3 space-y-2">
                <span className="block text-xs font-semibold text-slate-600">Включить в список</span>
                {PARTICIPANT_KINDS.map(kind => <label key={kind} className="flex items-center gap-2 text-sm text-slate-700">
                  <Checkbox checked={normalizeParticipantKinds(draft.participantKinds).includes(kind)} onChange={event => setDraft(current => ({ ...current,
                    participantKinds: event.target.checked ? [...normalizeParticipantKinds(current.participantKinds), kind] : normalizeParticipantKinds(current.participantKinds).filter(value => value !== kind),
                  }))} /><span>{PARTICIPANT_CATEGORY_LABELS[kind]}</span>
                </label>)}
                <p className="text-xs leading-5 text-slate-500">Сварщики — по официальным клеймам. В заключениях учитываются только «Провёл контроль» и «Оператор-термист». Разряд и другие недостающие реквизиты можно вписать в скачанный Excel.</p>
              </div> : null}
              <div className="mt-3 border-t border-sky-100 pt-3">
                <div className="text-xs font-semibold text-slate-700">Размер повторяемой части</div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {[1, 5, 20].map((count) => (
                    <div key={count} className="rounded-md border border-sky-100 bg-white px-2 py-1.5 text-center">
                      <div className="text-[10px] text-slate-500">{count} {draft.repeatMode === 'participants' ? 'чел.' : count === 1 ? 'объект' : 'объектов'}</div>
                      <div className="mt-0.5 text-sm font-semibold text-sky-900">{getDocumentTemplateRepeatedRows(draft, count)} стр.</div>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-4 text-slate-500">Показано число строк копируемого блока; строки Excel выше и ниже него сохраняются.</p>
              </div>
            </div>
          ) : null}

          {!selectedCell ? (
            <div className="mt-4 rounded-md border border-dashed border-slate-300 p-4 text-sm text-slate-500">
              Нажмите на нужную ячейку Excel.
            </div>
          ) : selectedBinding ? (
            <div className="mt-4 space-y-4 border-t border-slate-200 pt-4">
              <div className="border-l-2 border-sky-200 pl-3">
                <div className="text-sm font-semibold text-slate-800">{selectedModeInfo.label}</div>
                <p className="mt-1 text-xs leading-5 text-slate-500">{selectedModeInfo.description}</p>
              </div>

              {(isLnkConclusionTemplateId(template.id) || template.id === 'tvmtConclusion') && (
                <div className="space-y-2">
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                    <Checkbox checked={Boolean(storedBinding?.supportContent)} onChange={event => void setSeparateContent(event.target.checked)} />
                    Разное заполнение для С/У и Т
                  </label>
                  {editingFamily && (
                    <div className="inline-grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1" role="group" aria-label="Вариант заполнения">
                      {(['С/У', 'Т'] as const).map(family => (
                        <Button
                          key={family}
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="min-w-16 gap-1.5 rounded-md px-3 aria-pressed:bg-sky-700 aria-pressed:font-semibold aria-pressed:text-white"
                          aria-pressed={editingFamily === family}
                          onClick={() => setEditingSupportCell(family === 'Т' ? selectedCell : null)}
                        >
                          {editingFamily === family && <Check aria-hidden="true" className="size-4" />}
                          {family}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {selectedBinding.mode === 'row' || selectedBinding.mode === 'summary' ? (
                <CellPartsEditor
                  editingFamily={editingFamily}
                  parts={getBindingParts(selectedBinding)}
                  deduplicateValues={
                    selectedBinding.mode === 'row'
                      ? Boolean(selectedBinding.uniqueParts)
                      : selectedBinding.uniqueValues !== false
                  }
                  mode={selectedBinding.mode}
                  scope={selectedBinding.scope}
                  fieldGroups={fieldGroups.map(([label, fields]) => [label, fields.filter(field => draft.repeatMode === 'participants' && selectedBinding.mode === 'row' ? field.key === '__index' || isParticipantField(field.key) : !isParticipantField(field.key))] as [string, TemplateFieldOption[]]).filter(([, fields]) => fields.length)}
                  onChange={updateSelectedParts}
                  onDeduplicateChange={(checked) =>
                    updateSelectedBinding(
                      selectedBinding.mode === 'row'
                        ? { uniqueParts: checked }
                        : { uniqueValues: checked },
                    )
                  }
                />
              ) : null}

              <details className="rounded-md border border-slate-200 bg-slate-50">
                <summary className="cursor-pointer px-3 py-2 text-sm font-semibold text-slate-700">
                  Дополнительные настройки
                </summary>
                <div className="space-y-4 border-t border-slate-200 bg-white p-3">
                  {selectedBinding.mode === 'summary' ? (
                    <div>
                      <div className="text-xs font-semibold uppercase text-slate-500">Разделитель значений</div>
                      <div className="mt-2 grid grid-cols-3 gap-1">
                        {[
                          ['comma', 'Запятая'],
                          ['newline', 'Новая строка'],
                          ['custom', 'Свой'],
                        ].map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => updateSelectedBinding({ separator: value as DocumentTemplateCellBinding['separator'] })}
                            className={`rounded-md border px-2 py-2 text-xs ${
                              selectedBinding.separator === value
                                ? 'border-sky-300 bg-sky-50 text-sky-800'
                                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {selectedBinding.separator === 'custom' ? (
                        <input
                          value={selectedBinding.customSeparator ?? ''}
                          onChange={(event) => updateSelectedBinding({ customSeparator: event.target.value })}
                          placeholder="Например: ; "
                          className="mt-2 w-full rounded-md border-slate-300 text-sm"
                        />
                      ) : null}
                    </div>
                  ) : null}

                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">Если значение пустое</div>
                    <Select
                      value={selectedBinding.emptyMode ?? 'blank'}
                      onChange={(event) =>
                        updateSelectedBinding({ emptyMode: event.target.value as DocumentTemplateCellBinding['emptyMode'] })
                      }
                      className="mt-1 w-full rounded-md border-slate-300 text-sm"
                    >
                      <option value="blank">Оставить пусто</option>
                      <option value="np">Написать «н/п»</option>
                      <option value="custom">Свой текст</option>
                    </Select>
                    {selectedBinding.emptyMode === 'custom' ? (
                      <input
                        value={selectedBinding.emptyText ?? ''}
                        onChange={(event) => updateSelectedBinding({ emptyText: event.target.value })}
                        placeholder="Текст для пустого значения"
                        className="mt-2 w-full rounded-md border-slate-300 text-sm"
                      />
                    ) : null}
                  </div>

                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">Если значение заполнено</div>
                    <Select
                      value={selectedBinding.filledMode ?? 'value'}
                      onChange={(event) =>
                        updateSelectedBinding({ filledMode: event.target.value as DocumentTemplateCellBinding['filledMode'] })
                      }
                      className="mt-1 w-full rounded-md border-slate-300 text-sm"
                    >
                      <option value="value">Оставить рассчитанное значение</option>
                      <option value="custom">Написать свой текст</option>
                    </Select>
                    {selectedBinding.filledMode === 'custom' ? (
                      <input
                        value={selectedBinding.filledText ?? ''}
                        onChange={(event) => updateSelectedBinding({ filledText: event.target.value })}
                        placeholder="Текст для заполненного значения"
                        className="mt-2 w-full rounded-md border-slate-300 text-sm"
                      />
                    ) : null}
                  </div>
                </div>
              </details>

              <button
                type="button"
                onClick={removeSelectedBinding}
                className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"
              >
                <Trash2 className="h-4 w-4" />
                Убрать назначение
              </button>
            </div>
          ) : (
            <div className="mt-4">
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm leading-6 text-slate-600">
                Ячейка пока остается как в исходном Excel.
              </div>
              <button
                type="button"
                onClick={() => updateSelectedBinding({})}
                className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800 hover:bg-sky-100"
              >
                Назначить данные
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="mt-6 border-t border-slate-200 pt-4">
            <div className="text-xs text-slate-500">
              Назначено ячеек: <span className="font-semibold text-slate-800">{draft.bindings.length}</span>
              {draft.repeatRow ? (
                <> · повторяемый блок: <span className="font-semibold text-slate-800">
                  {draft.repeatRow}{getRepeatRowEnd(draft) !== draft.repeatRow ? `–${getRepeatRowEnd(draft)}` : ''}
                </span>
                {draft.repeatMode === 'groups' ? (
                  <> · блок для: <span className="font-semibold text-slate-800">
                    {REPEAT_TARGET_OPTIONS.find((option) => option.value === repeatTarget)?.label ?? 'не выбрано'}
                  </span></>
                ) : null}
                </>
              ) : null}
            </div>
          </div>
        </aside>
        </div>
      ) : (
        <DocumentTemplateNameEditor
          parts={draft.nameConfig?.parts ?? []}
          onChange={updateNameParts}
          onReset={() => updateNameParts(createDefaultDocumentTemplateNameConfig(template.id).parts)}
        />
      )}

      <div className="flex items-center gap-3 border-t border-slate-200 px-5 py-3">
        {error ? (
          <div className="mr-auto flex min-w-0 items-center gap-2 text-sm text-rose-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
        ) : (
          <div className="mr-auto text-xs text-slate-500">
            Изменяются правила заполнения и автоназвания. Исходный Excel остается без изменений.
          </div>
        )}
        <button type="button" onClick={() => void requestClose()} className="rounded-md border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
          Отмена
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={isSaving}
          className={buttonVariants()}
        >
          <Save className="h-4 w-4" />
          {isSaving ? 'Сохраняю...' : 'Сохранить конструктор'}
        </button>
      </div>
      <ContextActionMenu
        menu={cellContextMenu}
        closeOnEscapeWithModal
        onClose={() => setCellContextMenu(null)}
      />
    </LargeDialogShell>
  )
}

function DocumentTemplateNameEditor({
  parts,
  onChange,
  onReset,
}: {
  parts: DocumentTemplateNamePart[]
  onChange: (parts: DocumentTemplateNamePart[]) => void
  onReset: () => void
}) {
  const fieldGroups = useMemo(() => {
    const groups = new Map<string, typeof NAME_FIELD_OPTIONS>()
    for (const field of NAME_FIELD_OPTIONS) {
      const values = groups.get(field.group) ?? []
      values.push(field)
      groups.set(field.group, values)
    }
    return Array.from(groups.entries())
  }, [])

  const preview = parts
    .map((part) => {
      if (part.type === 'text') return part.text ?? ''
      return `[${NAME_FIELD_OPTIONS.find((field) => field.key === part.field)?.label ?? 'Выберите поле'}]`
    })
    .join('')
    .trim()

  const updatePart = (index: number, nextPart: DocumentTemplateNamePart) => {
    onChange(parts.map((part, partIndex) => (partIndex === index ? nextPart : part)))
  }

  const movePart = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= parts.length) return
    const nextParts = [...parts]
    const [part] = nextParts.splice(index, 1)
    nextParts.splice(targetIndex, 0, part)
    onChange(nextParts)
  }

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-slate-50 px-5 py-6">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h4 className="text-base font-semibold text-slate-950">Автоматическое название документа</h4>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
              Соберите название из полей и постоянного текста. Для поля система возьмет уникальные значения из всех
              стыков, вошедших в документ. Расширение <span className="font-semibold text-slate-800">.xlsx</span> добавится автоматически.
            </p>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            <RotateCcw className="h-4 w-4" />
            Стандартное название
          </button>
        </div>

        <div className="mt-5 rounded-md border border-sky-200 bg-sky-50 px-4 py-3">
          <div className="text-xs font-semibold uppercase text-sky-700">Пример формулы</div>
          <div className="mt-1 break-words text-base font-semibold text-slate-900">
            {preview || 'Добавьте поле или текст'}
            <span className="text-slate-400">.xlsx</span>
          </div>
        </div>

        <div className="mt-5 overflow-hidden rounded-md border border-slate-200 bg-white">
          <div className="grid grid-cols-[44px_130px_minmax(0,1fr)_96px] items-center gap-3 border-b border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold uppercase text-slate-500">
            <span>№</span>
            <span>Тип</span>
            <span>Содержимое</span>
            <span className="text-right">Порядок</span>
          </div>

          {parts.length ? (
            parts.map((part, index) => (
              <div
                key={index}
                className="grid grid-cols-[44px_130px_minmax(0,1fr)_96px] items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-b-0"
              >
                <span className="flex h-7 w-7 items-center justify-center rounded bg-slate-100 text-xs font-semibold text-slate-600">
                  {index + 1}
                </span>
                <Select
                  value={part.type}
                  onChange={(event) =>
                    updatePart(
                      index,
                      event.target.value === 'field'
                        ? { type: 'field', field: 'projectTitle' }
                        : { type: 'text', text: ' - ' },
                    )
                  }
                  className="w-full rounded-md border-slate-300 py-1.5 text-sm"
                >
                  <option value="field">Поле</option>
                  <option value="text">Текст</option>
                </Select>

                {part.type === 'field' ? (
                  <Select
                    searchable searchGroups popupSize="wide"
                    aria-label={`Поле части названия ${index + 1}`}
                    value={part.field ?? ''}
                    onChange={(event) =>
                      updatePart(index, {
                        type: 'field',
                        field: event.target.value as DocumentTemplateNameFieldKey,
                      })
                    }
                    className="w-full rounded-md border-slate-300 py-1.5 text-sm"
                  >
                    <option value="">Выберите поле</option>
                    {fieldGroups.map(([group, fields]) => (
                      <optgroup key={group} label={group}>
                        {fields.map((field) => (
                          <option key={field.key} value={field.key}>
                            {field.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                ) : (
                  <input
                    value={part.text ?? ''}
                    onChange={(event) => updatePart(index, { type: 'text', text: event.target.value })}
                    placeholder="Например: ЖСР - "
                    className="w-full rounded-md border-slate-300 py-1.5 text-sm"
                  />
                )}

                <div className="flex justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => movePart(index, -1)}
                    disabled={index === 0}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-25"
                    title="Поднять"
                    aria-label={`Поднять часть названия ${index + 1}`}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => movePart(index, 1)}
                    disabled={index === parts.length - 1}
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-25"
                    title="Опустить"
                    aria-label={`Опустить часть названия ${index + 1}`}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange(parts.filter((_, partIndex) => partIndex !== index))}
                    className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
                    title="Удалить"
                    aria-label={`Удалить часть названия ${index + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="px-4 py-8 text-center text-sm text-slate-500">
              В названии пока нет частей. Добавьте поле или постоянный текст.
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onChange([...parts, { type: 'field', field: 'projectTitle' }])}
            className="inline-flex items-center gap-2 rounded-md border border-sky-200 bg-white px-3 py-2 text-sm font-semibold text-sky-800 hover:bg-sky-50"
          >
            <Plus className="h-4 w-4" />
            Добавить поле
          </button>
          <button
            type="button"
            onClick={() => onChange([...parts, { type: 'text', text: ' - ' }])}
            className="inline-flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            <Plus className="h-4 w-4" />
            Добавить текст
          </button>
        </div>

        <p className="mt-4 text-xs leading-5 text-slate-500">
          Повторяющиеся значения одного поля выводятся один раз. Если значений больше трех, название сокращается:
          первые три значения и количество оставшихся.
        </p>
      </div>
    </div>
  )
}

function CellPartsEditor({
  editingFamily,
  parts,
  deduplicateValues,
  mode,
  scope,
  fieldGroups,
  onChange,
  onDeduplicateChange,
}: {
  editingFamily?: 'С/У' | 'Т'
  parts: DocumentTemplateCellPart[]
  deduplicateValues: boolean
  mode: 'row' | 'summary'
  scope?: DocumentTemplateCellBinding['scope']
  fieldGroups: Array<[string, TemplateFieldOption[]]>
  onChange: (parts: DocumentTemplateCellPart[]) => void
  onDeduplicateChange: (checked: boolean) => void
}) {
  const updatePart = (index: number, patch: Partial<DocumentTemplateCellPart>) => {
    onChange(parts.map((part, partIndex) => (partIndex === index ? { ...part, ...patch } : part)))
  }

  const movePart = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= parts.length) return
    const nextParts = [...parts]
    const [part] = nextParts.splice(index, 1)
    nextParts.splice(targetIndex, 0, part)
    onChange(nextParts)
  }

  const fieldOptions = fieldGroups.flatMap(([, fields]) => fields)
  const numericFieldGroups = fieldGroups
    .map(([group, fields]) => [group, fields.filter((field) => field.kind === 'number')] as const)
    .filter(([, fields]) => fields.length)
  const preview = parts
    .map((part) => {
      const label = fieldOptions.find((field) => field.key === part.field)?.label ?? 'Поле'
      const compareLabel = fieldOptions.find((field) => field.key === part.compareField)?.label ?? 'второе поле'
      const operation = part.numericOperation
        ? `${part.numericOperation}([${label}], [${compareLabel}])`
        : `[${label}]`
      const formula = part.multiplier?.trim()
        ? `${operation} × ${part.multiplier.trim()}`
        : operation
      return `${part.prefix ?? ''}${formula}${part.suffix ?? ''}${part.lineBreakAfter ? '\n' : ''}`
    })
    .join('')
    .replace(/\n+$/, '')

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-xs font-semibold uppercase text-slate-600">
          {editingFamily ? `Содержимое ячейки для стыков ${editingFamily}` : 'Содержимое ячейки'}
        </h3>
        <p className="mt-1 text-xs leading-5 text-slate-500">
          {mode === 'summary'
            ? scope === 'group'
              ? 'Для каждой части система соберет значения только по стыкам текущей группы. Текст до и после выводится только при наличии значений.'
              : 'Для каждой части система соберет значения по всем выбранным стыкам документа. Текст до и после выводится только при наличии значений.'
            : 'Части собираются сверху вниз. Текст до и после поля выводится только когда само поле заполнено.'}
        </p>
      </div>

      <div className="space-y-2">
        {!parts.length ? <Select
          searchable searchGroups popupSize="wide"
          aria-label="Поле для заполнения ячейки"
          value=""
          onChange={event => onChange([{ field: event.target.value as DocumentTemplateFieldKey }])}
        >
          <option value="" disabled>Выберите поле…</option>
          {fieldGroups.map(([group, fields]) => <optgroup key={group} label={group}>
            {fields.map(field => <option key={field.key} value={field.key}>{field.label}</option>)}
          </optgroup>)}
        </Select> : null}
        {parts.map((part, index) => (
          <div key={`${part.field}-${index}`} className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
            <div className="mb-2 flex items-center gap-1">
              <span className="text-xs font-semibold text-slate-700">Часть {index + 1}</span>
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => movePart(index, -1)}
                  disabled={index === 0}
                  className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30"
                  aria-label={`Поднять часть ${index + 1}`}
                  title="Поднять"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => movePart(index, 1)}
                  disabled={index === parts.length - 1}
                  className="rounded p-1 text-slate-500 hover:bg-white disabled:opacity-30"
                  aria-label={`Опустить часть ${index + 1}`}
                  title="Опустить"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onChange(parts.filter((_, partIndex) => partIndex !== index))}
                  className="rounded p-1 text-rose-600 hover:bg-rose-50"
                  aria-label={`Удалить часть ${index + 1}`}
                  title="Удалить часть"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <Select
              searchable searchGroups popupSize="wide"
              aria-label={`Поле части ${index + 1}`}
              value={part.field}
              onChange={(event) => {
                const field = event.target.value as DocumentTemplateFieldKey
                updatePart(
                  index,
                  isNumericTemplateField(field)
                    ? { field }
                    : {
                        field,
                        numericOperation: undefined,
                        compareField: undefined,
                        multiplier: undefined,
                      },
                )
              }}
              className="w-full rounded-md border-slate-300 text-sm"
            >
              {fieldGroups.map(([group, fields]) => (
                <optgroup key={group} label={group}>
                  {fields.map((field) => (
                    <option key={field.key} value={field.key}>
                      {field.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </Select>

            {isNumericTemplateField(part.field) ? (
              <details className="mt-2 rounded border border-sky-200 bg-sky-50/60">
                <summary className="cursor-pointer px-2 py-1.5 text-xs font-medium text-sky-800">
                  Числовая формула
                </summary>
                <div className="space-y-3 border-t border-sky-200 bg-white p-2">
                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-500">Минимум или максимум</span>
                    <Select
                      value={part.numericOperation ?? 'none'}
                      onChange={(event) => {
                        const numericOperation =
                          event.target.value === 'min' || event.target.value === 'max'
                            ? event.target.value
                            : undefined
                        updatePart(index, {
                          numericOperation,
                          compareField: numericOperation
                            ? part.compareField ?? numericFieldGroups[0]?.[1][0]?.key
                            : undefined,
                        })
                      }}
                      className="mt-1 w-full rounded-md border-slate-300 pl-2 pr-8 py-1.5 text-xs"
                    >
                      <option value="none">Не сравнивать</option>
                      <option value="min">Минимальное из двух полей</option>
                      <option value="max">Максимальное из двух полей</option>
                    </Select>
                  </label>

                  {part.numericOperation ? (
                    <label className="block">
                      <span className="text-[11px] font-medium text-slate-500">Второе числовое поле</span>
                      <Select
                        searchable searchGroups popupSize="wide"
                        aria-label={`Второе числовое поле части ${index + 1}`}
                        value={part.compareField ?? ''}
                        onChange={(event) =>
                          updatePart(index, { compareField: event.target.value as DocumentTemplateFieldKey })
                        }
                        className="mt-1 w-full rounded-md border-slate-300 pl-2 pr-8 py-1.5 text-xs"
                      >
                        {numericFieldGroups.map(([group, fields]) => (
                          <optgroup key={group} label={group}>
                            {fields.map((field) => (
                              <option key={field.key} value={field.key}>
                                {field.label}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </Select>
                    </label>
                  ) : null}

                  <label className="block">
                    <span className="text-[11px] font-medium text-slate-500">Умножить результат на</span>
                    <input
                      value={part.multiplier ?? ''}
                      onChange={(event) => updatePart(index, { multiplier: event.target.value })}
                      inputMode="decimal"
                      placeholder="Например: 3,14"
                      className={`mt-1 w-full rounded-md px-2 py-1.5 text-xs ${
                        isValidTemplateMultiplier(part.multiplier)
                          ? 'border-slate-300'
                          : 'border-rose-300 bg-rose-50'
                      }`}
                    />
                    <span className="mt-1 block text-[11px] leading-4 text-slate-500">
                      Можно умножить одно поле или результат min/max. Допустимы запятая и точка.
                    </span>
                  </label>
                </div>
              </details>
            ) : null}

            <details className="mt-2 rounded border border-slate-200 bg-white">
              <summary className="cursor-pointer px-2 py-1.5 text-xs font-medium text-slate-600">
                Подписи и перенос
              </summary>
              <div className="border-t border-slate-200 p-2">
                <div className="grid grid-cols-2 gap-2">
                  <label>
                    <span className="text-[11px] font-medium text-slate-500">Текст перед</span>
                    <input
                      value={part.prefix ?? ''}
                      onChange={(event) => updatePart(index, { prefix: event.target.value })}
                      placeholder="Например: ст. "
                      className="mt-1 w-full rounded-md border-slate-300 px-2 py-1.5 text-xs"
                    />
                  </label>
                  <label>
                    <span className="text-[11px] font-medium text-slate-500">Текст после</span>
                    <input
                      value={part.suffix ?? ''}
                      onChange={(event) => updatePart(index, { suffix: event.target.value })}
                      placeholder="Например: , "
                      className="mt-1 w-full rounded-md border-slate-300 px-2 py-1.5 text-xs"
                    />
                  </label>
                </div>

                <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                  <Checkbox
                    checked={Boolean(part.lineBreakAfter)}
                    onChange={(event) => updatePart(index, { lineBreakAfter: event.target.checked })}
                  />
                  Перенести следующую часть на новую строку
                </label>
              </div>
            </details>
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={() => onChange([...parts, { field: mode === 'summary' ? 'projectTitle' : '__index' }])}
        className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800 hover:bg-sky-100"
      >
        <Plus className="h-4 w-4" />
        Добавить поле в ячейку
      </button>

      <DeduplicateValuesToggle
        checked={deduplicateValues}
        onChange={onDeduplicateChange}
        description={
          mode === 'row'
            ? 'Если одно клеймо или ФИО встречается в нескольких частях этой строки, оно будет записано один раз.'
            : scope === 'group'
              ? 'По каждому полю выводятся разные значения этой группы. Совпадения в парных полях, например «Материал 1» и «Материал 2», выводятся один раз.'
              : 'По каждому полю выводятся разные значения всего документа. Совпадения в парных полях, например «Материал 1» и «Материал 2», выводятся один раз.'
        }
      />

      <div className="rounded-md border border-slate-200 bg-white p-3">
        <div className="text-[11px] font-semibold uppercase text-slate-400">Схема ячейки</div>
        <div className="mt-1 whitespace-pre-line text-xs leading-5 text-slate-700">{preview || 'Добавьте хотя бы одно поле.'}</div>
      </div>
    </div>
  )
}

function DeduplicateValuesToggle({
  checked,
  description,
  onChange,
}: {
  checked: boolean
  description: string
  onChange: (checked: boolean) => void
}) {
  return (
    <label className="flex items-start gap-2 rounded-md border border-slate-200 px-3 py-2 text-xs leading-5 text-slate-600">
      <Checkbox
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5"
      />
      <span>
        <span className="block font-semibold text-slate-700">Убрать повторяющиеся значения</span>
        {description}
      </span>
    </label>
  )
}
