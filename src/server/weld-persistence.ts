// This module is intentionally domain-scoped. Keep cross-domain rules in weld-server-shared.

import {
weldJoints,
type NewWeldJoint,
type WeldJoint
} from '@/db/schema'
import {
clearDisabledLnkRequests,
normalizeActiveLnkDefectDescriptions,
restoreActiveLnkCancelledResults,
withLnkFinalStatus,
} from '@/lib/lnk-field-updates'
import {
clearInactivePstoWaitingStatus,
restoreActivePstoCancelledResult,
withPendingPstoResultStatus,
} from '@/lib/psto-field-updates'
import { hasHeatTreatmentReportState,hasLnkReportEntry,withPendingLnkResults } from '@/lib/report-control-state'
import { hasWeldDate,normalizeControlAvailabilityValue, isPendingLnkResultValue, normalizeControlResultText } from '@/lib/report-value-utils'
import { isCompletedPstoResult, normalizeTvmtResult } from '@/lib/tvmt-cycle'
import { isFinalLnkResultValue } from '@/lib/lnk-status'
import { normalizeControlAvailabilityStorageText } from '@/lib/control-availability-values'
import {
isVirtualWeldField,
WELD_FIELDS,
FIELD_BY_KEY,
type WeldFieldKey,
type WeldInput
} from '@/lib/weld-fields'
import { normalizeWeldInput } from '@/lib/weld-import-export'
import { JOURNAL_INLINE_FIELDS } from '@/lib/journal-inline-edit'
import { parseCell } from '@/lib/weld-import-parsers'
import {
splitWeldImportInsertBatches
} from '@/lib/weld-import-limits'
import { calculateFinalStatus } from '@/lib/weld-status'
import { LNK_METHODS } from '@/lib/lnk-report-config'
import {
type SystemDocumentSequenceTransaction
} from '@/server/system-document-sequences'
import { buildNumberArrayMatch } from '@/server/weld-request-utils'
import { prepareLineProgramWeldRecords } from '@/server/line-program-registry'
import { prepareTechnologyCardWeldWrites } from '@/server/technology-card-weld-write'
import { deleteChangedProgramApprovals } from './program-approval-lifecycle'
import { synchronizeSupportWeldLengths } from './support-weld-length'
import { sql,type SQL } from 'drizzle-orm'

import {
WELD_TABLE_COLUMNS,
WELD_TABLE_RETURNING,
} from '@/server/weld-server-shared'
import {
  LNK_PROFILE_FIELD_KEYS,
  PSTO_PROFILE_FIELD_KEYS,
  SYSTEM_FIELD_KEYS,
  WELDING_PROFILE_FIELD_KEYS,
} from '@/server/weld-mutation-policy'

export { WELD_TABLE_RETURNING }

const storedWeldKeys = Object.keys(WELD_TABLE_COLUMNS) as Array<keyof WeldJoint>

/** Both rows are complete database projections. New columns automatically
 * require the normal sync if they change. Ignore only the journal save stamps. */
export function isJournalFieldOnlyChange(previous: WeldJoint, saved: WeldJoint) {
  let changed = false
  for (const key of storedWeldKeys) {
    if (key === 'updatedAt' || key === 'weldingUpdatedAt') continue
    const before = previous[key], after = saved[key]
    if (before === after || before instanceof Date && after instanceof Date && before.getTime() === after.getTime()) continue
    if (!JOURNAL_INLINE_FIELDS.has(key as WeldFieldKey)) return false
    changed = true
  }
  return changed
}

export const WELD_BATCH_PROFILE_TIMESTAMP_KEYS = [
  'weldingUpdatedAt',
  'pstoCreatedAt',
  'pstoUpdatedAt',
  'lnkCreatedAt',
  'lnkUpdatedAt',
  'updatedAt',
] as const satisfies readonly (keyof NewWeldJoint)[]

export const WELD_BATCH_UPDATE_FIELD_KEYS = [
  ...WELD_FIELDS
    .filter((field) => !isVirtualWeldField(field) && !SYSTEM_FIELD_KEYS.has(field.key))
    .map((field) => field.key),
  'pstoRequired',
  'pstoControlBasis',
  'pstoExceptionBasis',
  'pstoCancellationDate',
  'lineProgramId',
  'pvkControlPercent',
  ...WELD_BATCH_PROFILE_TIMESTAMP_KEYS,
] as readonly (keyof NewWeldJoint)[]

export const WELD_BATCH_UPDATE_COLUMNS = WELD_BATCH_UPDATE_FIELD_KEYS.map((fieldKey) => [
  fieldKey,
  WELD_TABLE_COLUMNS[fieldKey],
] as const)

export const WELD_BATCH_UPDATE_SET = Object.fromEntries(
  WELD_BATCH_UPDATE_COLUMNS.map(([fieldKey, column]) => [fieldKey, sql.raw(`excluded."${column.name}"`)]),
) as Partial<Record<keyof NewWeldJoint, SQL>>

export function prepareWeldInputForPersistence(input: WeldInput) {
  const normalized = prepareServerWeldInput(normalizeWeldInput(input))
  normalized.finalStatus = calculateFinalStatus({ ...input, ...normalized })
  return normalized
}

const PRIMARY_LNK_PACKAGE_FIELD_KEYS = [
  ...LNK_METHODS.flatMap(method => [
    method.requestKey, method.requestDateKey, method.resultKey,
    method.conclusionDateKey, method.conclusionKey, method.defectDescriptionKey,
  ]),
  'rkExposureConfirmedDiameter',
] as const satisfies readonly WeldFieldKey[]

const PRIMARY_PSTO_HISTORY_FIELD_KEYS = [
  'pstoRequest', 'pstoRequestDate', 'pstoDate', 'heatTreatmentDiagram', 'pstoResult', 'pstoNote',
  'tvmtRequest', 'tvmtRequestDate', 'tvmtResult', 'tvmtConclusionDate', 'tvmtConclusion',
] as const satisfies readonly WeldFieldKey[]

const RESULT_HISTORY_FIELDS = [...LNK_METHODS.map(method => method.resultKey), 'pstoResult', 'tvmtResult'] as const

function shouldPreserveUnchangedResult(input: WeldInput, previous: WeldInput, field: typeof RESULT_HISTORY_FIELDS[number]) {
  const value = input[field]
  if (value !== previous[field] || typeof value !== 'string') return false
  const text = value.trim().toLowerCase()
  if (!text || text === '-' || isPendingLnkResultValue(value) || text === 'отменен') return false
  // Explicit cancellation markers retain their existing restoration behavior.
  if (text === 'годен (отменен)' || text === 'проведено (отменен)') return false
  if (text !== normalizeControlResultText(value) && (field === 'pstoResult' ? isCompletedPstoResult(value)
    : field === 'tvmtResult' ? normalizeTvmtResult(value)
      : isFinalLnkResultValue(value) || normalizeControlResultText(value) === 'да')) return false
  return true
}

type ControlHistoryPersistenceOptions = {
  preserveRecordedControlHistory?: boolean
  previous?: WeldInput
}

export function toDbInsert(
  input: WeldInput,
  isCreate = false,
  options: ControlHistoryPersistenceOptions = {},
): NewWeldJoint {
  // New recognized PSTO facts must remain completed after generic cell parsing.
  // Unchanged stored history is handled separately below, without migration.
  let source = input.pstoResult !== 'проведено' && isCompletedPstoResult(input.pstoResult)
    ? { ...input, pstoResult: 'проведено' } : input
  const tvmt = normalizeTvmtResult(input.tvmtResult)
  const tvmtResult = tvmt === 'good' ? 'годен' : 'не годен'
  if (tvmt && input.tvmtResult !== tvmtResult) source = { ...source, tvmtResult }
  const normalized = prepareWeldInputForPersistence(source)
  // Unrelated edits must not normalize or clear an already stored result. New
  // values still follow the validated workflow and its normal persistence path.
  if (options.previous) {
    let restoredResult = false
    for (const key of RESULT_HISTORY_FIELDS) {
      if (normalized[key] !== input[key] && shouldPreserveUnchangedResult(input, options.previous, key)) {
        normalized[key] = input[key]
        const method = LNK_METHODS.find(method => method.resultKey === key)
        if (method) normalized[method.defectDescriptionKey] = parseCell(
          FIELD_BY_KEY.get(method.defectDescriptionKey)!, input[method.defectDescriptionKey],
        )
        restoredResult = true
      }
    }
    if (restoredResult) normalized.finalStatus = calculateFinalStatus({ ...input, ...normalized })
  }
  if (options.preserveRecordedControlHistory) {
    // Internal opt-in after contextual validation. A line move with unchanged
    // stages must preserve facts just as a validated stage correction does.
    // Assignments and editable welding fields still normalize as usual.
    Object.assign(normalized, Object.fromEntries(
      [...PRIMARY_LNK_PACKAGE_FIELD_KEYS, ...PRIMARY_PSTO_HISTORY_FIELD_KEYS]
        .map(key => [key, input[key] ?? null]),
    ))
    normalized.finalStatus = calculateFinalStatus({ ...input, ...normalized })
  }
  const data: Record<string, unknown> = {}

  for (const field of WELD_FIELDS) {
    if (SYSTEM_FIELD_KEYS.has(field.key)) continue
    if (field.kind === 'boolean') {
      data[field.key] = normalizeControlAvailabilityValue(normalized[field.key])
      continue
    }
    data[field.key] = normalized[field.key] ?? null
  }
  data.pstoRequired = normalizeControlAvailabilityStorageText(normalized.pstoRequired)
  data.pstoControlBasis = normalized.pstoControlBasis ?? null
  data.pstoExceptionBasis = input.pstoExceptionBasis ?? null
  data.pstoCancellationDate = normalized.pstoCancellationDate ?? null
  data.lineProgramId = input.lineProgramId ?? null
  data.pvkControlPercent = input.pvkControlPercent ?? null
  data.preHeatTreatmentRequired = input.preHeatTreatmentRequired ?? null
  data.hasVik = 'да'
  if (isCreate) {
    const now = new Date()
    data.weldingUpdatedAt = now
    if (hasPstoReportEntry(normalized)) {
      data.pstoCreatedAt = now
      data.pstoUpdatedAt = now
    }
    if (hasLnkReportEntry(normalized)) {
      data.lnkCreatedAt = now
      data.lnkUpdatedAt = now
    }
  }

  return data as NewWeldJoint
}

export function getProfileTimestampUpdates(
  record: WeldInput,
  previous: WeldJoint | undefined,
  now: Date,
): Partial<NewWeldJoint> {
  const lnkTouched = hasProfileChanged(record, previous, LNK_PROFILE_FIELD_KEYS)
  const pstoTouched = hasProfileChanged(record, previous, PSTO_PROFILE_FIELD_KEYS)
  const weldingTouched = hasProfileChanged(record, previous, WELDING_PROFILE_FIELD_KEYS)
  const lnkEntered = !hasLnkReportEntry(previous ?? {}) && hasLnkReportEntry(record)
  const pstoEntered = !hasPstoReportEntry(previous ?? {}) && hasPstoReportEntry(record)
  const updates: Partial<NewWeldJoint> = {}

  if (weldingTouched) updates.weldingUpdatedAt = now
  if (lnkTouched || lnkEntered) {
    if (!previous?.lnkCreatedAt && (lnkEntered || hasLnkReportEntry(previous ?? {}))) updates.lnkCreatedAt = now
    updates.lnkUpdatedAt = now
  }
  if (pstoTouched || pstoEntered) {
    if (!previous?.pstoCreatedAt && (pstoEntered || hasPstoReportEntry(previous ?? {}))) updates.pstoCreatedAt = now
    updates.pstoUpdatedAt = now
  }

  return updates
}

export function hasPstoReportEntry(record: WeldInput) {
  return hasWeldDate(record) && hasHeatTreatmentReportState(record)
}

export function hasProfileChanged(
  record: WeldInput,
  previous: WeldJoint | undefined,
  fieldKeys: ReadonlySet<WeldFieldKey> | readonly WeldFieldKey[],
) {
  if (!previous) return true
  return [...fieldKeys].some(
    (fieldKey) => normalizeProfileValue(record[fieldKey]) !== normalizeProfileValue(previous[fieldKey as keyof WeldJoint]),
  )
}

export function normalizeProfileValue(value: unknown) {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString()
  return String(value).trim()
}

export async function updateWeldJointsInBatches(
  tx: SystemDocumentSequenceTransaction,
  records: readonly WeldInput[],
  previousRows: ReadonlyMap<number, WeldJoint>,
  options: { preserveRecordedControlHistoryRowIds?: ReadonlySet<number>; transferredPreControlIds?: readonly number[] } = {},
) {
  if (records.length === 0) return []
  await prepareLineProgramWeldRecords(tx, records, previousRows)
  await prepareTechnologyCardWeldWrites(tx, records, previousRows)
  await (await import('./control-assignment-request-removal')).persistRemovedControlAssignmentRequests(tx, records, previousRows, options)
  const now = new Date()
  const payloads = records.map((record) => buildWeldBatchUpdatePayload(record, previousRows, now, {
    preserveRecordedControlHistory: options.preserveRecordedControlHistoryRowIds?.has(Number(record.id)),
  }))
  const ids = records.map((record) => Number(record.id))
  const lockedRows = await tx
    .select({ id: weldJoints.id })
    .from(weldJoints)
    .where(buildNumberArrayMatch(
      weldJoints.id,
      [...ids].sort((left, right) => left - right),
    ))
    .orderBy(weldJoints.id)
    .for('update')
  if (lockedRows.length !== ids.length) {
    throw new Error('Одна или несколько обновляемых записей больше не существуют.')
  }
  const updatedRows: Array<WeldJoint & { rowVersion: string }> = []

  for (const batch of splitWeldImportInsertBatches(payloads)) {
    const rows = await tx
      .insert(weldJoints)
      .values(batch)
      .onConflictDoUpdate({ target: weldJoints.id, set: WELD_BATCH_UPDATE_SET })
      .returning(WELD_TABLE_RETURNING)
    if (rows.length !== batch.length) {
      throw new Error('Одна или несколько обновляемых записей больше не существуют.')
    }
    updatedRows.push(...rows)
  }

  const lengthUpdates = await synchronizeSupportWeldLengths(tx, updatedRows, previousRows)
  const lengthById = new Map(lengthUpdates.map(row => [row.id, row]))
  for (const row of updatedRows) Object.assign(row, lengthById.get(row.id))
  await deleteChangedProgramApprovals(tx, updatedRows, previousRows)
  const updatedRowsById = new Map(updatedRows.map((row) => [row.id, row]))
  return ids.map((id) => {
    const row = updatedRowsById.get(id)
    if (!row) throw new Error(`Запись ${id} не найдена`)
    return row
  })
}

export function buildWeldBatchUpdatePayload(
  record: WeldInput,
  previousRows: ReadonlyMap<number, WeldJoint>,
  now: Date,
  options: ControlHistoryPersistenceOptions = {},
) {
  const id = Number(record.id)
  const previous = previousRows.get(id)
  if (!previous) throw new Error(`Запись ${id} не найдена`)
  const timestampUpdates = getProfileTimestampUpdates(record, previous, now)
  const values: Record<string, unknown> = {
    id,
    ...toDbInsert(record, false, { ...options, previous }),
    weldingUpdatedAt: timestampUpdates.weldingUpdatedAt ?? previous.weldingUpdatedAt,
    pstoCreatedAt: timestampUpdates.pstoCreatedAt ?? previous.pstoCreatedAt,
    pstoUpdatedAt: timestampUpdates.pstoUpdatedAt ?? previous.pstoUpdatedAt,
    lnkCreatedAt: timestampUpdates.lnkCreatedAt ?? previous.lnkCreatedAt,
    lnkUpdatedAt: timestampUpdates.lnkUpdatedAt ?? previous.lnkUpdatedAt,
    updatedAt: now,
  }

  return Object.fromEntries([
    ['id', id],
    ...WELD_BATCH_UPDATE_COLUMNS.map(([fieldKey]) => [fieldKey, values[fieldKey] ?? null]),
  ]) as NewWeldJoint
}

export function prepareServerWeldInput<T extends WeldInput>(record: T): T {
  return withLnkFinalStatus(
    normalizeActiveLnkDefectDescriptions(
      withPendingPstoResultStatus(
        withPendingLnkResults(
          clearDisabledLnkRequests(
            restoreActiveLnkCancelledResults(
              restoreActivePstoCancelledResult(clearInactivePstoWaitingStatus(record)),
            ),
          ),
        ),
      ),
    ),
  )
}
