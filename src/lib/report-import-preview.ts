import { getControlPairAssignmentIssues } from './control-pair-assignment'
import { getControlAssignmentBasisIssues } from './control-assignment-basis-validation'
import { getControlAssignmentRemovalIssues } from './control-assignment-history'
import { getSupportJointRuleIssues } from './support-joint-rules'
import { getLayeredControlSaveIssues } from './layered-control-rules'
import { getProgramRepairAssignmentIssues } from './line-program-repair-requirements'
import { getExcludedControlAssignmentIssues } from './control-assignment-eligibility'
import { getUnofficialLnkResultIssues } from './unofficial-lnk-result-guard'
import { loadControlProcessSettings } from './control-process-settings'
import {
  emptyToNull,
  parseImportCell,
} from '@/lib/weld-import-parsers'
import {
  parseCsv,
  parseWorkbook,
} from '@/lib/weld-import-readers'
import { readFirstSheetRows } from '@/lib/weld-import-sheet-reader'
import { withOfficialJoint } from '@/lib/report-control-state'
import { getLnkResultRuleIssues } from '@/lib/lnk-result-policy'
import { collectImportedWeldRecordPreparationErrors, loadImportedWeldPreparationSettings, type ImportedWeldPreparationSettings } from '@/lib/weld-journal-mutation-updates'
import {
  MASS_FILL_ROW_ID_HEADER,
  REPLACE_DELETE_ROW_HEADER,
  REPLACE_ROW_VERSION_HEADER,
  getReportImportCheckedFieldKeys,
  getReportImportIgnoredFieldKeys,
  getReportImportPreviewFields,
  getReportImportTemplateFields,
  isExistingRowsImportLockedField,
  isMassFillFieldLocked,
  isSystemImportField,
  stripIgnoredImportFields,
  type ImportableReport,
} from '@/lib/report-import-template'
import type { OtherSettings } from '@/lib/other-settings'
import { formatSaveCheckBlockReason } from '@/lib/save-check-settings'
import { loadSystemIndexSettings, type SystemIndexSettings } from '@/lib/system-index-settings'
import {
  getControlAvailabilityReportHistoryIssues,
  getWeldFormFieldSaveBlockReason,
} from '@/lib/weld-form-save-reasons'
import { getMissingWeldImportIdentityFields } from '@/lib/weld-import-identity'
import { validateManualJointName } from '@/lib/joint-name'
import { parseJointChainName } from '@/lib/joint-chain'
import { getNamesakeCorrectionTargetReason, resolveJointChainMembers } from '@/lib/repeated-joint-row-utils'
import { isSystemWdiMode } from '@/lib/wdi'
import { ALL_LNK_FIELD_METHODS as LNK_METHODS } from '@/lib/report-config'
import type { StampSelectOptionLike } from '@/lib/weld-journal-mutation-types'
import { FIELD_BY_KEY, FIELD_BY_LABEL, normalizeHeader, type WeldField, type WeldFieldKey, type WeldInput } from '@/lib/weld-fields'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { WelderStampRecord, WelderStampSuspensionRecord } from '@/lib/welder-stamp-types'
import { assertWeldImportRowLimit } from '@/lib/weld-import-limits'
import type { WeldRowVersionTarget } from '@/lib/weld-row-version'
import {
  getPstoLineIdentityKey,
  hasPstoLifecycleData,
  normalizePstoLineIdentity,
  normalizePstoLineIdentityPart,
  type PstoLineIdentity,
  hasPrimaryLnkHistoryBeforePstoAssignment,
} from '@/lib/psto-line-assignment'
import { getPstoChainRoot, type ImportPstoLinePolicy } from './psto-chain-policy'

export type ReportImportPreviewError = {
  rowNumber: number
  title: string
  message: string
  id?: number
  fieldKeys?: WeldFieldKey[]
  invalidStampFields?: WeldFieldKey[]
}

export type ReportImportRecord = WeldInput & { id?: number; deleteRequested?: boolean }

export type ReportImportPreview = {
  fileName: string
  fields: WeldField[]
  records: ReportImportRecord[]
  validRecords: ReportImportRecord[]
  errors: ReportImportPreviewError[]
  skippedRows: number
  expectedRowVersions?: WeldRowVersionTarget[]
  validRecordRowNumbers: number[]
  recordRowNumbers?: number[]
}

/** Keep the write payload and optimistic versions aligned with their worksheet rows. */
export function excludeImportPreviewRows(preview: ReportImportPreview, errors: ReportImportPreviewError[], invalid: ReadonlySet<number>): ReportImportPreview {
  const keep = (_: unknown, i: number) => !invalid.has(preview.validRecordRowNumbers[i])
  return { ...preview, errors, validRecords: preview.validRecords.filter(keep),
    validRecordRowNumbers: preview.validRecordRowNumbers.filter(keep),
    expectedRowVersions: preview.expectedRowVersions?.filter(keep) }
}

type ReportImportPreviewValidationOptions = {
  checkStampsOnServer?: boolean
  activeReport: ImportableReport
  weldFormStampSelectOptions: Partial<Record<WeldFieldKey, readonly StampSelectOptionLike[]>>
  welderStamps: WelderStampRecord[]
  welderStampSuspensions: WelderStampSuspensionRecord[]
}

type BuildReportImportPreviewOptions = ReportImportPreviewValidationOptions & { file: File }

type BuildReportMassFillPreviewOptions = BuildReportImportPreviewOptions & {
  rows: WeldRow[]
  pstoLinePolicies?: readonly ImportPstoLinePolicy[] | ((targets: PstoLineIdentity[]) => Promise<ImportPstoLinePolicy[]>)
}

export async function buildReportImportPreview({
  activeReport,
  file,
  checkStampsOnServer,
  weldFormStampSelectOptions,
  welderStamps,
  welderStampSuspensions,
}: BuildReportImportPreviewOptions): Promise<ReportImportPreview> {
  const parsed = await parseReportImportFile(activeReport, file)
  assertWeldImportRowLimit(parsed.records.length)
  const preparationSettings = loadImportedWeldPreparationSettings()
  const records = parsed.records.map((record) => stripIgnoredImportFields(record, activeReport, preparationSettings))
  const ignoredFieldKeys = getReportImportIgnoredFieldKeys(activeReport, preparationSettings)
  const fields = getReportImportPreviewFields(activeReport)

  const { validRecords, errors, validRecordRowNumbers } = validateReportImportRecords(
    records,
    {
      activeReport,
      checkStampsOnServer,
      weldFormStampSelectOptions,
      welderStamps,
      welderStampSuspensions,
    },
    {
      rowNumbers: parsed.recordRowNumbers,
      cellErrors: parsed.cellErrors.flatMap(error => {
        const fieldKeys = error.fieldKeys.filter(key => !ignoredFieldKeys.has(key))
        return fieldKeys.length ? [{ ...error, fieldKeys }] : []
      }),
    },
    preparationSettings,
  )

  return {
    fileName: file.name,
    fields,
    records,
    validRecords,
    errors,
    skippedRows: parsed.skippedRows,
    validRecordRowNumbers,
    recordRowNumbers: parsed.recordRowNumbers,
  }
}

export function buildReportMassFillPreview(options: BuildReportMassFillPreviewOptions) {
  return buildExistingRowsImportPreview({ ...options, mode: 'massFill' })
}

export function buildReportReplaceDataPreview(options: BuildReportMassFillPreviewOptions) {
  return buildExistingRowsImportPreview({ ...options, mode: 'replaceData' })
}

async function buildExistingRowsImportPreview({
  mode,
  activeReport,
  file,
  rows,
  pstoLinePolicies = [],
  checkStampsOnServer,
  weldFormStampSelectOptions,
  welderStamps,
  welderStampSuspensions,
}: BuildReportMassFillPreviewOptions & { mode: 'massFill' | 'replaceData' }): Promise<ReportImportPreview> {
  const parsed = await parseMassFillImportFile(file)
  assertWeldImportRowLimit(parsed.dataRows.filter((row) => !isEmptyWorksheetRow(row)).length)
  const fieldsByColumn = mapMassFillHeadersToFields(parsed.headers)
  const fields = getExistingRowsPreviewFields(fieldsByColumn)
  const idColumnIndex = getMassFillIdColumnIndex(parsed.headers)
  const deleteColumnIndex = mode === 'replaceData' ? getReplaceDeleteColumnIndex(parsed.headers) : -1
  const versionColumnIndex = mode === 'replaceData' ? getReplaceVersionColumnIndex(parsed.headers) : -1
  if (mode === 'replaceData' && versionColumnIndex === -1) {
    throw new Error(
      `В файле замены данных не найдена служебная колонка "${REPLACE_ROW_VERSION_HEADER}". Скачайте свежий шаблон и повторите загрузку.`,
    )
  }
  const rowsById = new Map(rows.map((row) => [row.id, row]))
  const rowsByLineKey = new Map<string, WeldRow[]>()
  for (const row of rows) {
    const key = getPstoLineIdentityKey(row)
    const lineRows = rowsByLineKey.get(key)
    if (lineRows) lineRows.push(row)
    else rowsByLineKey.set(key, [row])
  }
  const records: ReportImportRecord[] = []
  const validRecords: ReportImportRecord[] = []
  const validRecordRowNumbers: number[] = []
  const errors: ReportImportPreviewError[] = []
  const expectedRowVersions: WeldRowVersionTarget[] = []
  const recordRowNumbers: number[] = []
  const preparationSettings = loadImportedWeldPreparationSettings()
  const { saveCheckSettings } = preparationSettings
  const { pvkGoodOnly } = loadControlProcessSettings()
  const systemIndexSettings = loadSystemIndexSettings()
  let skippedRows = parsed.skippedRows

  const targets = new Map<string, PstoLineIdentity>()
  const parsedRows = parsed.dataRows.flatMap((row, index) => {
    if (isEmptyWorksheetRow(row)) return []
    const id = parseMassFillRowId(row[idColumnIndex])
    const existingRow = id === null ? undefined : rowsById.get(id)
    const deleting = mode === 'replaceData' && deleteColumnIndex !== -1 && isDeleteRequested(row[deleteColumnIndex])
    const updates: ReportImportRecord = { id: existingRow?.id }
    const validationMessages: string[] = []
    const validationFieldKeys = new Set<WeldFieldKey>()
    if (existingRow && !deleting) {
      fieldsByColumn.forEach((field, columnIndex) => {
        if (!field || isExistingRowsFieldLocked(mode, activeReport, field, existingRow, preparationSettings)) return
        try {
          const value = parseImportCell(field, row[columnIndex])
          if (mode === 'massFill' && emptyToNull(value) === null) return
          if (mode === 'replaceData' && normalizePreviewValue(value) === normalizePreviewValue(existingRow[field.key as keyof WeldRow])) return
          ;(updates as Record<string, unknown>)[field.key] = value
        } catch (error) {
          validationMessages.push(getImportErrorMessage(error))
          validationFieldKeys.add(field.key as WeldFieldKey)
        }
      })
      const target = normalizePstoLineIdentity({ ...existingRow, ...updates })
      const key = getPstoLineIdentityKey(target)
      if (target.line && key !== getPstoLineIdentityKey(existingRow)) targets.set(key, target)
    }
    return [{ rowNumber: index + 2, row, existingRow, deleting, updates, validationMessages, validationFieldKeys }]
  })
  const policies = typeof pstoLinePolicies === 'function'
    ? (targets.size ? await pstoLinePolicies([...targets.values()]) : []) : pstoLinePolicies
  const pstoPoliciesByLine = new Map(policies.map(policy => [policy.key, policy]))
  parsedRows.forEach(({ rowNumber, row, existingRow, deleting, updates, validationMessages, validationFieldKeys }) => {
    if (!existingRow) {
      skippedRows += 1
      errors.push({
        rowNumber,
        title: 'Строка без найденной записи',
        message: 'В колонке ID записи нет существующего стыка. Скачайте свежий шаблон и повторите заполнение.',
      })
      return
    }

    const expectedRowVersion = mode === 'replaceData'
      ? String(row[versionColumnIndex] ?? '').trim()
      : ''

    if (deleting) {
      if (!isExpectedRowVersionCurrent(expectedRowVersion, existingRow.rowVersion)) {
        errors.push(buildStaleReplaceRowError(rowNumber, existingRow))
        return
      }
      const deletedRecord = { ...existingRow, id: existingRow.id, deleteRequested: true } as ReportImportRecord
      records.push(deletedRecord)
      recordRowNumbers.push(rowNumber)
      validRecordRowNumbers.push(rowNumber)
      validRecords.push(deletedRecord)
      expectedRowVersions.push({ id: existingRow.id, version: expectedRowVersion })
      return
    }

    const changedKeys = Object.keys(updates).filter((key) => key !== 'id')
    const candidate = { ...existingRow, ...updates } as ReportImportRecord
    ;[...getControlPairAssignmentIssues(candidate, existingRow), ...getControlAssignmentBasisIssues(candidate, existingRow)].forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getSupportJointRuleIssues(candidate, existingRow, systemIndexSettings).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getUnofficialLnkResultIssues(candidate, existingRow).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getExcludedControlAssignmentIssues(candidate, existingRow).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getProgramRepairAssignmentIssues(candidate, existingRow).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getLayeredControlSaveIssues(candidate, existingRow, pvkGoodOnly).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    const assignmentRemovalIssues = getControlAssignmentRemovalIssues(candidate, existingRow)
    assignmentRemovalIssues.forEach(issue => {
      validationMessages.push(issue.message)
      validationFieldKeys.add(issue.fieldKey)
    })
    if (changedKeys.length === 0 && validationMessages.length === 0) {
      skippedRows += 1
      return
    }
    if (mode === 'replaceData' && !isExpectedRowVersionCurrent(expectedRowVersion, existingRow.rowVersion)) {
      errors.push(buildStaleReplaceRowError(rowNumber, existingRow))
      return
    }

    records.push(candidate)
    recordRowNumbers.push(rowNumber)
    const changedFieldKeys = getKnownFieldKeys(changedKeys)
    const controlHistoryIssues = saveCheckSettings.controlHistoryProtection
      ? getControlAvailabilityReportHistoryIssues(candidate)
      : []
    if (controlHistoryIssues.length > 0) {
      validationMessages.push(formatSaveCheckBlockReason(
        'controlHistoryProtection',
        controlHistoryIssues.map((issue) => issue.message).join(' '),
      ))
      controlHistoryIssues.forEach((issue) => {
        issue.fieldKeys.forEach((fieldKey) => validationFieldKeys.add(fieldKey))
      })
    }
    // History issues have already been collected above; continue checking the other fields.
    const formBlockReason = getWeldFormFieldSaveBlockReason(candidate, existingRow, saveCheckSettings, {
      historyIssuesCollected: true,
      systemIndexSettings,
    })
    if (formBlockReason) {
      validationMessages.push(
        formBlockReason.includes('ЗВ-01')
          ? `${formBlockReason} Исправьте номер в карточке стыка: серое поле “Стык” не изменяется импортом.`
          : formBlockReason,
      )
      getImportErrorFieldKeys({
        message: formBlockReason,
        record: candidate,
        activeReport,
        fallbackFieldKeys: changedFieldKeys,
        preparationSettings,
      }).forEach((fieldKey) => validationFieldKeys.add(fieldKey))
    }
    const pstoLineMoveReason = getImportPstoLineMoveBlockReason(
      candidate,
      existingRow,
      rowsByLineKey,
      pstoPoliciesByLine,
      systemIndexSettings,
    )
    if (pstoLineMoveReason) {
      validationMessages.push(pstoLineMoveReason)
      ;(['projectTitle', 'subtitleCode', 'line'] as const)
        .filter((fieldKey) => changedFieldKeys.includes(fieldKey))
        .forEach((fieldKey) => validationFieldKeys.add(fieldKey))
    }
    const missingIdentityFields = getMissingWeldImportIdentityFields(candidate)
    if (missingIdentityFields.length > 0) {
      validationMessages.push(
        `Обязательные поля не могут быть пустыми: ${missingIdentityFields.map(({ label }) => label).join(', ')}.`,
      )
      missingIdentityFields.forEach(({ fieldKey }) => validationFieldKeys.add(fieldKey))
    }

    let preparedUpdates: ReportImportRecord | null = null
    const candidateForPrepare = prepareCandidateForExistingRowsValidation(candidate, preparationSettings.otherSettings)
    const preparation = collectImportedWeldRecordPreparationErrors({
      records: [candidateForPrepare],
      previousRows: [existingRow],
      skipManualJointNameValidation: true,
      skipLnkResultRuleValidation: true,
      checkStampsOnServer,
      weldFormStampSelectOptions,
      welderStamps,
      welderStampSuspensions,
      preparationSettings,
    })
    const prepared = preparation.records[0] as ReportImportRecord
    for (const error of preparation.errors) {
      const message = getImportErrorMessage(error)
      validationMessages.push(message)
      getImportErrorFieldKeys({
        message,
        record: candidate,
        activeReport,
        fallbackFieldKeys: changedFieldKeys,
        preparationSettings,
      }).forEach((fieldKey) => validationFieldKeys.add(fieldKey))
    }
    const resultIssues = getLnkResultRuleIssues(prepared, systemIndexSettings)
    for (const issue of resultIssues) {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    }
    if (preparation.errors.length === 0 && resultIssues.length === 0) {
      preparedUpdates = { id: existingRow.id }
      changedKeys.forEach((key) => {
        const field = FIELD_BY_KEY.get(key as WeldFieldKey)
        if (!field) return
        ;(preparedUpdates as Record<string, unknown>)[field.key] = prepared[field.key]
      })
      applyPreparedDerivedUpdates(preparedUpdates, prepared, existingRow, changedKeys)
    }

    if (validationMessages.length > 0 || !preparedUpdates) {
      errors.push({
        rowNumber,
        title: getRecordTitle(existingRow),
        message: [...new Set(validationMessages)].join(' '),
        id: existingRow.id,
        fieldKeys: [...validationFieldKeys],
      })
      return
    }

    validRecordRowNumbers.push(rowNumber)
    validRecords.push(preparedUpdates)
    expectedRowVersions.push({
      id: existingRow.id,
      version: mode === 'replaceData'
        ? expectedRowVersion
        : String(existingRow.rowVersion ?? '').trim(),
    })
  })

  const preview = {
    fileName: file.name, fields, records, validRecords, errors, skippedRows, expectedRowVersions, recordRowNumbers, validRecordRowNumbers,
  }
  const rowsByTarget = new Map<number, number[]>()
  validRecords.forEach((row, index) => {
    const numbers = rowsByTarget.get(row.id!) ?? []
    numbers.push(validRecordRowNumbers[index])
    rowsByTarget.set(row.id!, numbers)
  })
  const conflicts = new Set<number>()
  for (const [id, numbers] of rowsByTarget) {
    if (numbers.length < 2) continue
    for (const rowNumber of numbers) {
      conflicts.add(rowNumber)
      errors.push({ rowNumber, id, title: getRecordTitle(rowsById.get(id)!), fieldKeys: ['id'],
        message: `Для стыка с ID ${id} указано несколько действий. Оставьте в файле одну строку для этого стыка.` })
    }
  }
  return conflicts.size ? excludeImportPreviewRows(preview, errors.sort((a, b) => a.rowNumber - b.rowNumber), conflicts) : preview
}

function getImportPstoLineMoveBlockReason(
  candidate: ReportImportRecord,
  existingRow: WeldRow,
  rowsByLineKey: ReadonlyMap<string, WeldRow[]>,
  pstoLinePolicies: ReadonlyMap<string, ImportPstoLinePolicy>,
  systemIndexSettings: SystemIndexSettings,
) {
  const sourceKey = getPstoLineIdentityKey(existingRow)
  const targetIdentity = normalizePstoLineIdentity(candidate)
  const targetKey = getPstoLineIdentityKey(targetIdentity)
  if (sourceKey === targetKey) return ''

  const parsedJoint = parseJointChainName(String(existingRow.joint ?? ''), systemIndexSettings)
  const rootJoint = parsedJoint.base || String(existingRow.joint ?? '').trim()
  const { members: chainRows, ambiguity, namesakeReason } = resolveJointChainMembers(rowsByLineKey.get(sourceKey) ?? [], existingRow, systemIndexSettings)
  if (ambiguity) return ambiguity
  if (namesakeReason) {
    const reason = getNamesakeCorrectionTargetReason(rowsByLineKey.get(targetKey) ?? [], candidate, systemIndexSettings)
    if (reason) return reason
  }
  const belongsToChain = Boolean(existingRow.pstoExceptionBasis) || parsedJoint.segments.length > 0 || chainRows.length > 1
  if (belongsToChain) {
    const sourceIdentity = normalizePstoLineIdentity(existingRow)
    const projectOrSubtitleChanged = (
      normalizePstoLineIdentityPart(sourceIdentity.projectTitle) !== normalizePstoLineIdentityPart(targetIdentity.projectTitle) ||
      normalizePstoLineIdentityPart(sourceIdentity.subtitleCode) !== normalizePstoLineIdentityPart(targetIdentity.subtitleCode)
    )
    if (projectOrSubtitleChanged) {
      return `Проект и шифр цепочки ${rootJoint} нельзя менять импортом. ` +
        `Линию цепочки изменяйте через карточку базового стыка ${rootJoint} в сварочном журнале.`
    }
    return `Линию цепочки ${rootJoint} нельзя менять импортом. Выполните перенос через карточку базового стыка ${rootJoint} ` +
      'в сварочном журнале: система перенесет все R/W/Y-стыки одной операцией.'
  }

  const policy = pstoLinePolicies.get(targetKey)
  if (policy?.state === 'mixed') return 'Целевая линия содержит смешанное назначение ПСТО. Сначала уточните её программу.'
  const exception = policy?.exceptions.find(item => item.rootJoint === getPstoChainRoot(candidate.joint, systemIndexSettings))
  const targetAssigned = exception?.required ?? policy?.state === 'assigned'
  if (targetAssigned) {
    return hasPrimaryLnkHistoryBeforePstoAssignment(existingRow)
      ? 'Стык переносится на линию с ПСТО, но у него уже есть данные ВИК/РК/УЗК/ПВК на этапе «НК». Выполните перенос через карточку стыка с сохранением всех этапов контроля. Для этапа «НК до ТО» нужен отдельный комплект. Удаление ошибочных документов выполняется отдельно.'
      : ''
  }
  if (!hasPstoLifecycleData(existingRow)) return ''
  return 'Стык переносится на линию без подтвержденного ПСТО, но у него уже есть документы ПСТО/ТВМТ, повторные циклы или НК до ТО. Выполните перенос через карточку стыка с сохранением всех этапов и истории.'
}

function isExpectedRowVersionCurrent(expectedVersion: string, currentVersion: string | undefined) {
  return Boolean(expectedVersion) && (!currentVersion || expectedVersion === currentVersion)
}

function buildStaleReplaceRowError(rowNumber: number, existingRow: WeldRow): ReportImportPreviewError {
  return {
    rowNumber,
    title: getRecordTitle(existingRow),
    message: 'Стык был изменен после скачивания Excel либо файл устарел. Скачайте свежий шаблон и повторите замену данных.',
    id: existingRow.id,
  }
}

function applyPreparedDerivedUpdates(
  updates: ReportImportRecord,
  prepared: ReportImportRecord,
  existingRow: WeldRow,
  changedKeys: string[],
) {
  const changedKeySet = new Set(changedKeys)
  const wdiInputTouched = ['connectionType', 'd1', 'd2', 't1', 't2', 'wdi'].some((key) => changedKeySet.has(key))
  if (wdiInputTouched && normalizePreviewValue(prepared.wdi) !== normalizePreviewValue(existingRow.wdi)) {
    updates.wdi = prepared.wdi
  }
}

function prepareCandidateForExistingRowsValidation(candidate: ReportImportRecord, otherSettings: OtherSettings) {
  if (!isSystemWdiMode(otherSettings)) return { ...candidate }
  return { ...candidate, wdi: null }
}

function isExistingRowsFieldLocked(mode: 'massFill' | 'replaceData', activeReport: ImportableReport, field: WeldField, existingRow: WeldRow, preparationSettings: ImportedWeldPreparationSettings) {
  if (isExistingRowsImportLockedField(field)) return true
  if (mode === 'replaceData') return isSystemImportField(activeReport, field, existingRow, preparationSettings)
  return isMassFillFieldLocked(activeReport, field, existingRow, preparationSettings)
}

function getExistingRowsPreviewFields(fieldsByColumn: Array<WeldField | null>) {
  const seen = new Set<string>()
  return fieldsByColumn.filter((field): field is WeldField => {
    if (!field || seen.has(field.key)) return false
    seen.add(field.key)
    return true
  })
}

export function fixReportImportPreviewErrors(
  preview: ReportImportPreview,
  options: ReportImportPreviewValidationOptions,
): ReportImportPreview {
  if (preview.errors.length === 0) return preview

  const preparationSettings = loadImportedWeldPreparationSettings()
  const errorsByRow = new Map(preview.errors.map(error => [error.rowNumber, error]))
  const fixedRecords = preview.records.map((record, index) => {
    const rowNumber = preview.recordRowNumbers?.[index] ?? index + 2
    const error = errorsByRow.get(rowNumber)
    if (!error) return record
    if (error.invalidStampFields?.length) {
      const cleared = clearImportRecordFields(record, error.invalidStampFields)
      if (!validateReportImportRecords([cleared], options, {}, preparationSettings).errors.length) return cleared
      return fixImportRecordCheckedCells(cleared, options, preparationSettings)
    }
    return fixImportRecordCheckedCells(record, options, preparationSettings)
  })
  const { validRecords, errors, validRecordRowNumbers } = validateReportImportRecords(
    fixedRecords,
    options,
    { rowNumbers: preview.recordRowNumbers },
    preparationSettings,
  )

  return {
    ...preview,
    records: fixedRecords,
    validRecordRowNumbers,
    validRecords,
    errors,
  }
}

function validateReportImportRecords(
  records: ReportImportRecord[],
  { activeReport, checkStampsOnServer, weldFormStampSelectOptions, welderStamps, welderStampSuspensions }: ReportImportPreviewValidationOptions,
  source: {
    rowNumbers?: readonly number[]
    cellErrors?: readonly {
      recordIndex: number
      rowNumber: number
      message: string
      fieldKeys: readonly string[]
    }[]
  } = {},
  preparationSettings: ImportedWeldPreparationSettings = loadImportedWeldPreparationSettings(),
) {
  const validRecordRowNumbers: number[] = []
  const validRecords: ReportImportRecord[] = []
  const errors: ReportImportPreviewError[] = []
  const { saveCheckSettings } = preparationSettings
  const { pvkGoodOnly } = loadControlProcessSettings()
  const systemIndexSettings = loadSystemIndexSettings()

  records.forEach((record, index) => {
    const candidate = { ...withOfficialJoint(record) }
    const cellErrors = source.cellErrors?.filter((error) => error.recordIndex === index) ?? []
    const validationMessages: string[] = cellErrors.map((error) => error.message)
    const validationFieldKeys = new Set<WeldFieldKey>(cellErrors.flatMap((error) =>
      error.fieldKeys.filter((fieldKey): fieldKey is WeldFieldKey => FIELD_BY_KEY.has(fieldKey as WeldFieldKey)),
    ))
    ;[...getControlPairAssignmentIssues(candidate), ...getControlAssignmentBasisIssues(candidate, undefined)].forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getSupportJointRuleIssues(candidate, undefined, systemIndexSettings).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getUnofficialLnkResultIssues(candidate).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getExcludedControlAssignmentIssues(candidate).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    getLayeredControlSaveIssues(candidate, undefined, pvkGoodOnly).forEach(issue => {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    })
    const controlHistoryIssues = saveCheckSettings.controlHistoryProtection
      ? getControlAvailabilityReportHistoryIssues(candidate)
      : []
    if (controlHistoryIssues.length > 0) {
      validationMessages.push(formatSaveCheckBlockReason(
        'controlHistoryProtection',
        controlHistoryIssues.map((issue) => issue.message).join(' '),
      ))
      controlHistoryIssues.forEach((issue) => {
        issue.fieldKeys.forEach((fieldKey) => validationFieldKeys.add(fieldKey))
      })
    }
    const jointNameReason = saveCheckSettings.manualJointName
      ? validateManualJointName(candidate.joint, systemIndexSettings)
      : null
    if (jointNameReason) {
      validationMessages.push(formatSaveCheckBlockReason('manualJointName', jointNameReason))
      validationFieldKeys.add('joint')
    }
    const missingIdentityFields = getMissingWeldImportIdentityFields(candidate)
    if (missingIdentityFields.length > 0) {
      validationMessages.push(
        `Обязательные поля не могут быть пустыми: ${missingIdentityFields.map(({ label }) => label).join(', ')}.`,
      )
      missingIdentityFields.forEach(({ fieldKey }) => validationFieldKeys.add(fieldKey))
    }

    let preparedRecord: ReportImportRecord | null = null
    const preparation = collectImportedWeldRecordPreparationErrors({
      records: [candidate],
      checkStampsOnServer,
      skipManualJointNameValidation: true,
      skipLnkResultRuleValidation: true,
      weldFormStampSelectOptions,
      welderStamps,
      welderStampSuspensions,
      preparationSettings,
    })
    for (const error of preparation.errors) {
      const message = getImportErrorMessage(error)
      validationMessages.push(message)
      getImportErrorFieldKeys({
        message,
        record,
        activeReport,
        fallbackFieldKeys: getRecordFallbackErrorFieldKeys(record, activeReport, preparationSettings),
        preparationSettings,
      }).forEach((fieldKey) => validationFieldKeys.add(fieldKey))
    }
    const resultIssues = getLnkResultRuleIssues(preparation.records[0], systemIndexSettings)
    for (const issue of resultIssues) {
      validationMessages.push(issue.message)
      issue.fieldKeys.forEach(fieldKey => validationFieldKeys.add(fieldKey))
    }
    if (preparation.errors.length === 0 && resultIssues.length === 0) {
      preparedRecord = { ...preparation.records[0], id: record.id }
    }

    if (validationMessages.length > 0 || !preparedRecord) {
      errors.push({
        rowNumber: source.rowNumbers?.[index] ?? index + 2,
        title: getRecordTitle(record),
        message: [...new Set(validationMessages)].join(' '),
        id: record.id,
        fieldKeys: [...validationFieldKeys],
      })
      return
    }

    validRecordRowNumbers.push(source.rowNumbers?.[index] ?? index + 2)
    validRecords.push(preparedRecord)
  })

  return { validRecords, errors, validRecordRowNumbers }
}

function fixImportRecordCheckedCells(record: WeldInput, options: ReportImportPreviewValidationOptions, preparationSettings: ImportedWeldPreparationSettings) {
  const checkedFieldKeys = [...getReportImportCheckedFieldKeys(options.activeReport, preparationSettings)] as WeldFieldKey[]
  const clearableFieldKeys = checkedFieldKeys.filter((fieldKey) => fieldKey !== 'joint')

  for (const fieldKey of clearableFieldKeys) {
    const candidate = clearImportRecordFields(record, [fieldKey])
    if (validateReportImportRecords([candidate], options, {}, preparationSettings).errors.length === 0) return candidate
  }

  const candidate = clearImportRecordFields(record, clearableFieldKeys)
  return validateReportImportRecords([candidate], options, {}, preparationSettings).errors.length === 0 ? candidate : record
}

function clearImportRecordFields(record: WeldInput, fieldKeys: readonly WeldFieldKey[]) {
  const nextRecord = { ...record }
  for (const fieldKey of fieldKeys) {
    ;(nextRecord as Record<string, unknown>)[fieldKey] = null
  }
  return nextRecord
}

function getKnownFieldKeys(keys: readonly string[]) {
  return keys.filter((key): key is WeldFieldKey => FIELD_BY_KEY.has(key as WeldFieldKey))
}

function getRecordFallbackErrorFieldKeys(record: WeldInput, activeReport: ImportableReport, preparationSettings: ImportedWeldPreparationSettings) {
  const checkedFieldKeys = [...getReportImportCheckedFieldKeys(activeReport, preparationSettings)] as WeldFieldKey[]
  const filledCheckedKeys = checkedFieldKeys.filter((fieldKey) => emptyToNull(record[fieldKey]) !== null)
  return filledCheckedKeys.length ? filledCheckedKeys : checkedFieldKeys
}

function getImportErrorFieldKeys({
  message,
  record,
  activeReport,
  fallbackFieldKeys,
  preparationSettings,
}: {
  message: string
  record: WeldInput
  activeReport: ImportableReport
  fallbackFieldKeys: readonly WeldFieldKey[]
  preparationSettings: ImportedWeldPreparationSettings
}) {
  const matchedFieldKeys = collectImportErrorFieldKeys(message, record)
  if (matchedFieldKeys.length === 0) return fallbackFieldKeys.length ? [...fallbackFieldKeys] : getRecordFallbackErrorFieldKeys(record, activeReport, preparationSettings)

  const fallbackSet = new Set(fallbackFieldKeys)
  if (fallbackSet.size === 0) return matchedFieldKeys

  const narrowedFieldKeys = matchedFieldKeys.filter((fieldKey) => fallbackSet.has(fieldKey))
  return narrowedFieldKeys.length ? narrowedFieldKeys : matchedFieldKeys
}

function collectImportErrorFieldKeys(message: string, record: WeldInput) {
  const fieldKeys = new Set<WeldFieldKey>()
  const normalizedMessage = normalizeHeader(message).toLowerCase()

  addQuotedFieldLabels(fieldKeys, message)
  addMentionedFieldLabels(fieldKeys, normalizedMessage)
  addWdiFieldKeys(fieldKeys, normalizedMessage)
  addJointFieldKeys(fieldKeys, normalizedMessage)
  addStampValueFieldKeys(fieldKeys, message, record)

  return [...fieldKeys]
}

function addQuotedFieldLabels(fieldKeys: Set<WeldFieldKey>, message: string) {
  for (const match of message.matchAll(/Поле\s+"([^"]+)"/gi)) {
    const field = FIELD_BY_LABEL.get(normalizeHeader(match[1]))
    if (field) fieldKeys.add(field.key as WeldFieldKey)
  }
}

function addMentionedFieldLabels(fieldKeys: Set<WeldFieldKey>, normalizedMessage: string) {
  if (normalizedMessage.includes('группу материалов')) fieldKeys.add('materialGroup')
  for (const [fieldKey, field] of FIELD_BY_KEY.entries()) {
    if (fieldKey === 'joint') continue
    const label = normalizeHeader(field.label).toLowerCase()
    if (!label || label === 'дата' || label.length < 2) continue
    if (normalizedMessage.includes(label)) fieldKeys.add(fieldKey as WeldFieldKey)
  }
}

function addWdiFieldKeys(fieldKeys: Set<WeldFieldKey>, normalizedMessage: string) {
  if (!normalizedMessage.includes('wdi')) return
  fieldKeys.add('wdi')

  if (normalizedMessage.includes('d1/d2/t1/t2')) {
    fieldKeys.add('d1')
    fieldKeys.add('d2')
    fieldKeys.add('t1')
    fieldKeys.add('t2')
  } else if (normalizedMessage.includes('d1/d2')) {
    fieldKeys.add('d1')
    fieldKeys.add('d2')
  }
}

function addJointFieldKeys(fieldKeys: Set<WeldFieldKey>, normalizedMessage: string) {
  if (
    normalizedMessage.includes('укажите номер стыка') ||
    normalizedMessage.includes('стык должен начинаться') ||
    normalizedMessage.includes('зарезервированы системой')
  ) {
    fieldKeys.add('joint')
  }
}

function addStampValueFieldKeys(fieldKeys: Set<WeldFieldKey>, message: string, record: WeldInput) {
  const stampMatches = [...message.matchAll(/Клеймо\s+([^\s(),.]+)/gi)]
    .map((match) => normalizeStampForCompare(match[1]))
    .filter(Boolean)
  if (stampMatches.length === 0) return

  const stampSet = new Set(stampMatches)
  for (const [fieldKey] of FIELD_BY_KEY.entries()) {
    if (!fieldKey.startsWith('stamp')) continue
    const value = normalizeStampForCompare(record[fieldKey as WeldFieldKey])
    if (value && stampSet.has(value)) fieldKeys.add(fieldKey as WeldFieldKey)
  }
}

function normalizeStampForCompare(value: unknown) {
  return String(value ?? '').trim().toUpperCase()
}

async function parseReportImportFile(activeReport: ImportableReport, file: File) {
  const requiredHeaders = getReportImportTemplateFields(activeReport).map((field) => field.label)
  return file.name.toLowerCase().endsWith('.csv')
    ? await parseCsv(await file.text(), requiredHeaders)
    : await parseWorkbook(await file.arrayBuffer(), requiredHeaders)
}

async function parseMassFillImportFile(file: File) {
  const rows = file.name.toLowerCase().endsWith('.csv')
    ? await readFirstSheetRows(await file.text(), 'string')
    : await readFirstSheetRows(await file.arrayBuffer(), 'array')
  const [rawHeaders = [], ...dataRows] = rows
  const headers = rawHeaders.map((header) => normalizeHeader(header))

  if (!headers.includes(MASS_FILL_ROW_ID_HEADER)) {
    throw new Error(`В шаблоне массового заполнения не найдена колонка "${MASS_FILL_ROW_ID_HEADER}".`)
  }

  return {
    headers,
    dataRows,
    skippedRows: dataRows.filter(isEmptyWorksheetRow).length,
  }
}

function mapMassFillHeadersToFields(headers: readonly string[]) {
  return headers.map((header) => {
    if (header === MASS_FILL_ROW_ID_HEADER || header === REPLACE_ROW_VERSION_HEADER || header === REPLACE_DELETE_ROW_HEADER) return null
    return FIELD_BY_LABEL.get(normalizeHeader(header)) ?? null
  })
}

function getMassFillIdColumnIndex(headers: readonly string[]) {
  return headers.findIndex((header) => header === MASS_FILL_ROW_ID_HEADER)
}

function getReplaceDeleteColumnIndex(headers: readonly string[]) {
  return headers.findIndex((header) => header === REPLACE_DELETE_ROW_HEADER)
}

function getReplaceVersionColumnIndex(headers: readonly string[]) {
  return headers.findIndex((header) => header === REPLACE_ROW_VERSION_HEADER)
}

function parseMassFillRowId(value: unknown) {
  const normalized = emptyToNull(value)
  if (normalized === null) return null
  const id = Number(normalized)
  return Number.isInteger(id) && id > 0 ? id : null
}

function isDeleteRequested(value: unknown) {
  const normalized = emptyToNull(value)
  if (normalized === null) return false
  const text = String(normalized).trim().toLowerCase()
  return ['да', 'yes', 'true', '1', '+', 'удалить'].includes(text)
}

function isEmptyWorksheetRow(row: readonly unknown[]) {
  return row.every((value) => emptyToNull(value) === null)
}

function normalizePreviewValue(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  return typeof value === 'string' ? value.trim() : value
}

function getRecordTitle(record: WeldInput) {
  const line = String(record.line ?? '').trim()
  const joint = String(record.joint ?? '').trim()
  if (line && joint) return `${line} · ${joint}`
  return joint || line || 'Строка без номера стыка'
}

function getImportErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message.replace(/^Импорт остановлен:\s*/i, '').trim()
  }
  return 'Не удалось проверить строку импорта.'
}
