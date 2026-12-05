import { runDocumentSave } from './run-document-save'
import { RESTRICTED_WELD_FIELDS, SERVICE_DATE_FIELDS } from './weld-field-access'
import { WELD_MUTATION_FIELD_KEYS } from '@/server/weld-mutation-policy'
import {
  createWeldJoint,
  createWeldJoints,
  moveWeldJointChain,
  updateWeldJoint,
  updateSystemWeldJoint,
  updateWeldJoints,
  type WeldMutationScope,
} from '@/server/weld-mutations-api'
import { massFillWeldJoints, replaceWeldJoints } from '@/server/weld-import-api'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { SystemDocumentSequenceUpdate } from '@/server/system-document-sequences'
import type { RepeatedJointRenameTask } from '@/lib/dispatcher-types'
import { normalizeDateLikeForStorage } from '@/lib/date-format'
import { FIELD_BY_KEY, type WeldFieldKey, type WeldInput } from '@/lib/weld-fields'
import type { WeldRowVersionTarget } from '@/lib/weld-row-version'
import type { DuplicateWeldNotice } from '@/server/weld-contracts'

type RowWithId = Pick<WeldRow, 'id'> & Partial<WeldInput> & Pick<Partial<WeldRow>, 'rowVersion'>

export async function createWeldRowOrThrow<T extends WeldInput>(
  record: T,
  errorMessage = 'Не удалось создать запись',
  confirmDuplicate?: (record: WeldInput, notice: DuplicateWeldNotice) => Promise<boolean>,
) {
  const data = normalizeDateFieldsForSave(record)
  let saved = await createWeldJoint({ data: confirmDuplicate ? { ...data, duplicateReview: 'check' } : data })
  while (saved && 'duplicate' in saved) {
    if (!confirmDuplicate || !await confirmDuplicate(record, saved.duplicate)) return null
    saved = await createWeldJoint({ data: { ...data, duplicateReview: { token: saved.duplicate.token } } })
  }
  if (!saved) throw new Error(errorMessage)
  return saved
}

export async function createWeldRowsOrThrow(
  sourceRow: RowWithId,
  targetJoints: string[],
  errorMessage = 'Не удалось создать записи',
) {
  const savedRows = await createWeldJoints({
    data: {
      source: { id: sourceRow.id, version: getExpectedWeldRowVersion(sourceRow) },
      targetJoints,
    },
  })
  if (!savedRows.every(Boolean)) throw new Error(errorMessage)
  return savedRows
}

export async function updateWeldRowOrThrow<T extends RowWithId>(
  record: T,
  errorMessage = 'Запись не найдена',
  options: { mutationScope?: WeldMutationScope; specialistCorrectionConfirmation?: string } = {},
) {
  const saved = await updateWeldJoint({
    data: {
      ...normalizeDateFieldsForSave(record, options.mutationScope),
      expectedVersion: getExpectedWeldRowVersion(record),
      mutationScope: options.mutationScope,
      ...(options.specialistCorrectionConfirmation ? { specialistCorrectionConfirmation: options.specialistCorrectionConfirmation } : {}),
    },
  })
  if (!saved) throw new Error(errorMessage)
  return saved
}

export async function moveWeldJointChainOrThrow<T extends RowWithId>(
  record: T,
  errorMessage = 'Не удалось перенести цепочку стыка',
) {
  const saved = await moveWeldJointChain({
    data: {
      ...normalizeDateFieldsForSave(record),
      expectedVersion: getExpectedWeldRowVersion(record),
    },
  })
  if (!saved.every(Boolean)) throw new Error(errorMessage)
  return saved
}

export async function updateSystemWeldRowOrThrow(task: RepeatedJointRenameTask, errorMessage = 'Запись не найдена') {
  const savedRows = await updateSystemWeldJoint({ data: { changes: task.changes } })
  if (!savedRows.every(Boolean)) throw new Error(errorMessage)
  return savedRows
}

export async function updateWeldRowsOrThrow<T extends RowWithId>(
  records: T[],
  errorMessage = 'Не удалось сохранить часть записей',
  options: {
    mutationScope?: WeldMutationScope
    specialistCorrectionConfirmation?: string
    systemDocumentSequence?: SystemDocumentSequenceUpdate
    systemDocumentSequences?: SystemDocumentSequenceUpdate[]
    documentGrouping?: DocumentGroupingCommand
    requireFullyAssignedPstoLines?: boolean
    layeredControl?: { rowIds: number[]; confirmPvk: boolean }
  } = {},
) {
  const save = (headers?: Record<string, string>) => updateWeldJoints({
    headers,
    data: {
      records: records.map((record) => normalizeDateFieldsForSave(record, options.mutationScope)),
      expectedVersions: getExpectedWeldRowVersions(records),
      mutationScope: options.mutationScope,
      ...(options.specialistCorrectionConfirmation ? { specialistCorrectionConfirmation: options.specialistCorrectionConfirmation } : {}),
      systemDocumentSequence: options.systemDocumentSequence,
      systemDocumentSequences: options.systemDocumentSequences,
      documentGrouping: options.documentGrouping,
      requireFullyAssignedPstoLines: options.requireFullyAssignedPstoLines,
      layeredControl: options.layeredControl,
    },
  })
  const savedRows = options.documentGrouping ? await runDocumentSave('updateWeldJoints', save) : await save()
  if (!savedRows.every(Boolean)) throw new Error(errorMessage)
  return savedRows
}

export async function massFillWeldRowsOrThrow<T extends RowWithId>(
  records: T[],
  expectedVersions: WeldRowVersionTarget[],
  errorMessage = 'Не удалось сохранить часть записей массового заполнения',
  controlRequestRemovalToken?: string,
) {
  const savedRows = await massFillWeldJoints({
    data: {
      records: records.map((record) => normalizeDateFieldsForSave(record, null)),
      controlRequestRemovalToken,
      expectedVersions,
    },
  })
  if (!savedRows.every(Boolean)) throw new Error(errorMessage)
  return savedRows
}

export async function replaceWeldRowsOrThrow<T extends RowWithId>(
  records: T[],
  deleteIds: number[],
  expectedVersions: WeldRowVersionTarget[],
  errorMessage = 'Не удалось заменить часть записей',
  controlRequestRemovalToken?: string,
) {
  const result = await replaceWeldJoints({
    data: {
      records: records.map((record) => normalizeDateFieldsForSave(record, null)),
      controlRequestRemovalToken,
      deleteIds,
      expectedVersions,
    },
  })
  if (!result.rows.every(Boolean)) throw new Error(errorMessage)
  return result
}

function normalizeDateFieldsForSave<T extends WeldInput>(record: T, scope: WeldMutationScope | null = 'welding'): T {
  let nextRecord: T | null = null
  for (const fieldKey of dateFieldKeys) {
    const normalizedValue = normalizeDateLikeForStorage(record[fieldKey])
    const nextValue = normalizedValue ?? null
    if ((record[fieldKey] ?? null) !== nextValue) {
      nextRecord = { ...(nextRecord ?? record), [fieldKey]: nextValue } as T
    }
  }
  // A form draft also contains derived values and other specialties for display.
  // Send only this operation's working fields; direct forged RPCs remain rejected on the server.
  const allowed = scope ? new Set<string>(WELD_MUTATION_FIELD_KEYS[scope]) : null
  return Object.fromEntries(Object.entries(nextRecord ?? record).filter(([key]) =>
    key === 'id' || key !== 'controlWorkflowAccess' && !SERVICE_DATE_FIELDS.has(key) && (!allowed || !RESTRICTED_WELD_FIELDS.has(key) || allowed.has(key)))) as T
}

const dateFieldKeys = [...FIELD_BY_KEY.entries()]
  .filter(([, field]) => field.kind === 'date')
  .map(([fieldKey]) => fieldKey as WeldFieldKey)

export function getExpectedWeldRowVersions(records: readonly RowWithId[]): WeldRowVersionTarget[] {
  return records.map((record) => ({
    id: Number(record.id),
    version: getExpectedWeldRowVersion(record),
  }))
}

function getExpectedWeldRowVersion(record: Pick<Partial<WeldRow>, 'rowVersion'>) {
  return String(record.rowVersion ?? '').trim()
}
import type { DocumentGroupingCommand } from '@/lib/document-grouping-command'
