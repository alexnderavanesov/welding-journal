import { createHash } from 'node:crypto'
import { accessContext } from './access-store'
import { assertControlRequestRemovalPreview } from './control-request-removal-preview'
// This module is intentionally domain-scoped. Keep cross-domain rules in weld-server-shared.

import { overlayPstoProgramPolicies } from './psto-chain-policy'
import { lockSupportWeldLengthMemberships } from './support-weld-length-scope'
import { deleteEmptyGeneratedDocuments } from './generated-document-cleanup'
import { getPstoProgramState, type ImportPstoLinePolicy } from '@/lib/psto-chain-policy'
import { requireDb } from '@/db'
import { markTechnologyCardsUsed } from '@/server/technology-card-registry'
import { assertJointChainRowsCanBeDeleted } from './joint-chain-deletion'
import { prepareLineProgramWeldRecords } from '@/server/line-program-registry'
import {
weldJoints, linePrograms, documentOperationReceipts
} from '@/db/schema'
import {
assertExistingRowsImportPayload,
} from '@/lib/existing-row-import-validation'
import {
getPstoLineIdentityKey, normalizePstoLineIdentityPart, type PstoLineIdentity,
} from '@/lib/psto-line-assignment'
import { reportTextSql } from './report-filter-text-sql'
import { isSystemWdiMode } from '@/lib/wdi'
import {
type WeldInput
} from '@/lib/weld-fields'
import {
assertUniqueWeldMutationTargets,
assertWeldImportRowLimit,
WELD_IMPORT_MAX_ROWS
} from '@/lib/weld-import-limits'
import {
assertCurrentWeldRowVersions,
type WeldRowVersionTarget,
} from '@/lib/weld-row-version'
import { closureFieldKeys } from '@/lib/work-closure-columns'
import { splitReportQuickSearch } from '@/lib/report-quick-search'
import { buildDispatcherTaskServerFilters } from '@/lib/dispatcher-task-row-codes'
import {
ensureDispatcherTaskIndexFresh,
} from '@/server/dispatcher-task-index'
import {
markDispatcherTaskIndexDirty
} from '@/server/dispatcher-task-index-dirty'
import { attachHeatTreatmentControlRelations } from '@/server/heat-treatment-control-relations'
import { assertSecurityScope } from '@/server/security-functions'
import { loadControlProcessSettingsFromTransaction } from '@/server/control-process-settings'
import {
assertEarlyCoilDecisionRowsCanBeDeleted,
assertEarlyCoilDecisionSourcesRemainValid,
} from '@/server/early-coil-decision-guard'
import { assertJointChainIdentityChangesUseDedicatedMove } from '@/server/joint-chain-line-move-guard'
import {
removeHeatTreatmentSourcedDocumentPositionsForWeldsInTransaction,
syncSystemDocumentsForWeldChangesInTransaction
} from '@/server/system-document-index'
import {
type SystemDocumentSequenceTransaction
} from '@/server/system-document-sequences'
import {
getWeldImportSecurityScope,
type WeldImportScopeRequest,
type WeldImportScopeResult,
type WeldPayload
} from '@/server/weld-contracts'
import {
loadPreviousWeldRows,
loadServerWeldValidationContext,
mergeWeldRecordsWithPrevious,
prepareServerWeldRecords,
validateServerWeldRecords
} from '@/server/weld-save-validation'
import { and,asc,count,eq,inArray,sql, type SQLWrapper } from 'drizzle-orm'

import {
getDispatcherDirtyScopes,
insertWeldJointsInBatches,
updateWeldJointRows,
} from '@/server/weld-mutations'
import {
updateWeldJointsInBatches,
} from '@/server/weld-persistence'
import {
getChangedWeldLineMemberships,
haveSameWeldLineMemberships,
} from '@/server/weld-line-membership-lock'
import {
applyCurrentSystemWdi,
buildWhere,
hasDispatcherTaskServerFilter,
loadServerOtherSettings,
WELD_ROW_VERSION_SELECT,
WELD_TABLE_SELECT,
WELDING_JOURNAL_ORDER_BY,
} from '@/server/weld-server-shared'
import {
  compactWeldRowsForTransport,
  normalizeWeldImportScopeRequest,
} from '@/server/weld-request-utils'
import { CONTROL_ENABLED_NORMALIZED_STORAGE_VALUES } from '@/lib/control-availability-values'
import { loadProgramRuleContext } from './line-program-rule-context'
import { loadProgramSystemIndexSettings } from './line-program'
import { buildProgramRepairRequirements } from '@/lib/line-program-repair-requirements'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getJournalDerivedFilters, getWeldColumnFilterOptionSourceFilters, buildJournalCalculatedWhere } from './journal-filter-source'

const CONTROL_ENABLED_VALUES_SQL = sql.join(
  CONTROL_ENABLED_NORMALIZED_STORAGE_VALUES.map((value) => sql`${value}`),
  sql`, `,
)

export const WELD_IMPORT_SCOPE_SELECT = WELD_TABLE_SELECT

export async function listWeldingJournalImportScope({
  data: input,
}: {
  data?: WeldImportScopeRequest
}): Promise<WeldImportScopeResult> {
  const request = normalizeWeldImportScopeRequest(input)
  const data = splitReportQuickSearch(buildDispatcherTaskServerFilters(request.columnFilters))
  if (closureFieldKeys.some(key => data.columnFilters[key])) (await import('./access-payload')).requireContextPermission('closures.view')
  await assertSecurityScope('entry')
  if (hasDispatcherTaskServerFilter(data.columnFilters) || data.columnFilters.finalStatus) await ensureDispatcherTaskIndexFresh()
  const db = requireDb()
  // Count, settings, selection, full cards and related pre-TO history belong
  // to one read snapshot. An insert/update/delete cannot cross the 500 limit
  // or change the matched record between these reads.
  const scope = await db.transaction(async (tx) => {
    const otherSettings = await loadServerOtherSettings(tx)
    const useSystemWdi = isSystemWdiMode(otherSettings)
    const derivedFilters = getJournalDerivedFilters(data.columnFilters, useSystemWdi)
    const where = buildJournalCalculatedWhere(
      buildWhere({ ...data, columnFilters: getWeldColumnFilterOptionSourceFilters(data.columnFilters, useSystemWdi) }),
      derivedFilters, otherSettings,
    )
    const total = Number((await tx.select({ total: count() }).from(weldJoints).where(where))[0].total)
    if (total === 0 || total > WELD_IMPORT_MAX_ROWS) return { total, rows: [] }
    const rows = await tx.select(WELD_IMPORT_SCOPE_SELECT).from(weldJoints)
      .where(where)
      .orderBy(...WELDING_JOURNAL_ORDER_BY)
    return { total, rows: await attachHeatTreatmentControlRelations(applyCurrentSystemWdi(rows, otherSettings), tx) }
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  if (scope.total > WELD_IMPORT_MAX_ROWS) {
    return { rows: [], total: scope.total, limitExceeded: true, pstoLinePolicies: [] }
  }
  const [rows, pstoLinePolicies] = await Promise.all([
    attachImportRepairRequirements(scope.rows), request.includePstoLinePolicies ? listImportPstoLinePolicies(db) : [],
  ])
  return { rows: compactWeldRowsForTransport(rows), total: scope.total, limitExceeded: false, pstoLinePolicies }
}

async function attachImportRepairRequirements<T extends { id: number }>(rows: T[]) {
  if (!rows.length) return rows
  const db = requireDb()
  const context = await loadProgramRuleContext(db, rows as WeldRow[], (rows[0] as WeldRow).preHeatTreatmentMode ?? 'selected')
  const requirements = buildProgramRepairRequirements(context.rows, context.approved, await loadProgramSystemIndexSettings(db))
  return rows.map(row => ({ ...row, programRepairRequirements: requirements.get(row.id) ?? [] }))
}

export async function readImportTargetPstoPolicies(targets: PstoLineIdentity[]) {
  await assertSecurityScope('entry')
  return requireDb().transaction(tx => listImportPstoLinePolicies(tx, targets), { isolationLevel: 'repeatable read', accessMode: 'read only' })
}

export async function listImportPstoLinePolicies(db: Pick<ReturnType<typeof requireDb>, 'select'>, targets?: PstoLineIdentity[]): Promise<ImportPstoLinePolicy[]> {
  if (targets && !targets.length) return []
  const tuples = targets && sql.join(targets.map(target => sql`(${normalizePstoLineIdentityPart(target.line)},
    ${normalizePstoLineIdentityPart(target.subtitleCode)}, ${normalizePstoLineIdentityPart(target.projectTitle)})`), sql`, `)
  // Match the JS key of each legacy group. Program names are stored in their original spelling.
  const targetWhere = (line: SQLWrapper, subtitle: SQLWrapper, project: SQLWrapper) => tuples && sql`(${sql.join([line, subtitle, project].map(column =>
    sql`lower(${reportTextSql(column)} collate pg_catalog."pg_unicode_fast")`), sql`, `)}) in (values ${tuples})`
  const normalizedProjectTitle = sql<string>`lower(btrim(coalesce(${weldJoints.projectTitle}, '')))`
  const normalizedSubtitleCode = sql<string>`lower(btrim(coalesce(${weldJoints.subtitleCode}, '')))`
  const normalizedLine = sql<string>`lower(btrim(coalesce(${weldJoints.line}, '')))`
  const rows = await db
    .select({
      projectTitle: normalizedProjectTitle,
      subtitleCode: normalizedSubtitleCode,
      line: normalizedLine,
      rowCount: sql<number>`count(*)::int`,
      assignedCount: sql<number>`count(*) filter (where lower(btrim(coalesce(${weldJoints.pstoRequired}, ''))) in (${CONTROL_ENABLED_VALUES_SQL}))::int`,
      cancelledCount: sql<number>`count(*) filter (where lower(btrim(coalesce(${weldJoints.pstoRequired}, ''))) = 'отменен')::int`,
    })
    .from(weldJoints)
    .where(and(sql`btrim(coalesce(${weldJoints.line}, '')) <> ''`, targetWhere(normalizedLine, normalizedSubtitleCode, normalizedProjectTitle)))
    .groupBy(normalizedProjectTitle, normalizedSubtitleCode, normalizedLine)
  // Programs survive an empty line. Read them independently of the filtered
  // import cards and keep chain decisions separate from the line baseline.
  const programQuery = db.select().from(linePrograms)
  const programs = await (targets ? programQuery.where(targetWhere(linePrograms.line, linePrograms.subtitleCode, linePrograms.projectTitle)) : programQuery)
  const policies = await overlayPstoProgramPolicies(db, rows, new Map(rows.map(row => [getPstoLineIdentityKey(row), row])),
    new Map(programs.map(program => [getPstoLineIdentityKey(program), program])))
  return [...policies].map(([key, policy]) => ({ key, state: getPstoProgramState(policy),
    exceptions: [...(policy.exceptions ?? [])].map(([rootJoint, decision]) => ({ rootJoint, required: decision.required })),
  }))
}

export async function massFillWeldJoints({
  data: input,
}: {
  data: { controlRequestRemovalToken?: string; records: WeldPayload[]; expectedVersions: WeldRowVersionTarget[] }
}) {
  const data = {
    records: Array.isArray(input?.records) ? input.records : [],
    controlRequestRemovalToken: input.controlRequestRemovalToken,
    expectedVersions: Array.isArray(input?.expectedVersions) ? input.expectedVersions : [],
  }
  await assertSecurityScope(getWeldImportSecurityScope('massFill'))
  assertWeldImportRowLimit(data.records.length)
  const updated = await updateWeldJointRows({
    records: data.records,
    expectedVersions: data.expectedVersions,
    controlRequestRemovalToken: data.controlRequestRemovalToken,
  }, true)
  return updated.map((row) => ({ id: row.id }))
}

export async function replaceWeldJoints({
  data: input,
}: {
  data: { controlRequestRemovalToken?: string; records: WeldPayload[]; deleteIds: number[]; expectedVersions: WeldRowVersionTarget[] }
}) {
  const data = {
    records: Array.isArray(input?.records) ? input.records : [],
    deleteIds: [...new Set((input?.deleteIds ?? [])
      .map(Number)
      .filter((id) => Number.isInteger(id) && id > 0))],
    expectedVersions: Array.isArray(input?.expectedVersions)
      ? input.expectedVersions.map((entry) => ({
          id: Number(entry?.id),
          version: String(entry?.version ?? '').trim(),
        }))
      : [],
  }
  await assertSecurityScope(getWeldImportSecurityScope('replaceData'))
  assertWeldImportRowLimit(data.records.length + data.deleteIds.length)
  const db = requireDb()
  return db.transaction(async (tx) => {
    await loadControlProcessSettingsFromTransaction(tx)
    if (data.records.some((record) => !record.id)) {
      throw new Error('Не передан id одной из заменяемых записей')
    }
    assertUniqueWeldMutationTargets(data.records, data.deleteIds)
    const targetIds = [
      ...data.records.map((record) => Number(record.id)),
      ...data.deleteIds,
    ].sort((left, right) => left - right)
    const identityRows = targetIds.length > 0
      ? await tx
          .select({
            id: weldJoints.id,
            projectTitle: weldJoints.projectTitle,
            subtitleCode: weldJoints.subtitleCode,
            line: weldJoints.line,
          })
          .from(weldJoints)
          .where(inArray(weldJoints.id, targetIds))
      : []
    const identityRowsById = new Map(identityRows.map((row) => [row.id, row]))
    const identityDrafts = data.records.map((record) => ({
      ...identityRowsById.get(Number(record.id)),
      ...record,
    }))
    await lockSupportWeldLengthMemberships(tx, [
      ...identityRows,
      ...identityDrafts,
      ...data.deleteIds.flatMap((id) => {
        const previous = identityRowsById.get(id)
        return previous ? [previous] : []
      }),
      ...identityDrafts.flatMap((record) => {
        const previous = identityRowsById.get(Number(record.id))
        return previous ? getChangedWeldLineMemberships(previous, record) : []
      }),
    ], data.records)
    await lockAndAssertWeldRowVersions(tx, targetIds, data.expectedVersions)

    const previousRows = await loadPreviousWeldRows(tx, data.records)
    for (const record of data.records) (await import('./access-payload')).assertImportedWeldFields(record, previousRows.get(Number(record.id)))
    const deletedRows = data.deleteIds.length > 0
      ? await tx.select().from(weldJoints).where(inArray(weldJoints.id, data.deleteIds))
      : []
    if (deletedRows.length !== data.deleteIds.length) {
      throw new Error('Одна или несколько удаляемых записей больше не существуют. Скачайте свежий шаблон.')
    }
    if (!haveSameWeldLineMemberships(identityRows, [
      ...previousRows.values(),
      ...deletedRows,
    ])) {
      throw new Error(
        'Один или несколько стыков были перенесены на другую линию другим пользователем. Ничего не изменено. Скачайте свежий шаблон и повторите импорт.',
      )
    }
    const deletedRowsById = new Map(deletedRows.map((row) => [row.id, row]))
    let records = data.records

    if (records.length > 0) {
      const validationContext = await loadServerWeldValidationContext(tx, [
        ...previousRows.values(),
        ...records,
      ])
      assertExistingRowsImportPayload({
        records,
        previousRows,
        mode: 'replaceData',
        otherSettings: validationContext.otherSettings,
      })
      records = mergeWeldRecordsWithPrevious(records, previousRows)
      await prepareLineProgramWeldRecords(tx, records, previousRows)
      await assertJointChainIdentityChangesUseDedicatedMove(
        tx,
        records,
        previousRows,
        validationContext.systemIndexSettings,
      )
      await assertEarlyCoilDecisionSourcesRemainValid(tx, records, previousRows)
      prepareServerWeldRecords({
        records,
        previousRows,
        context: validationContext,
        importMode: true,
      })
      validateServerWeldRecords({
        records,
        previousRows,
        context: validationContext,
        importMode: true,
      })
    }

    if (data.deleteIds.length > 0) {
      await assertEarlyCoilDecisionRowsCanBeDeleted(tx, deletedRows)
      await assertJointChainRowsCanBeDeleted(tx, deletedRows)
    }
    await assertControlRequestRemovalPreview(tx, records, previousRows, input.controlRequestRemovalToken, data.deleteIds)
    const updated = await updateWeldJointsInBatches(tx, records, previousRows)
    let documentIds: number[] = []
    if (data.deleteIds.length > 0) {
      await markTechnologyCardsUsed(tx, deletedRows)
      documentIds = await removeHeatTreatmentSourcedDocumentPositionsForWeldsInTransaction({
        tx,
        weldJointIds: data.deleteIds,
      })
      await tx.delete(weldJoints).where(inArray(weldJoints.id, data.deleteIds))
    }

    await syncSystemDocumentsForWeldChangesInTransaction(
      tx,
      updated,
      new Map([...previousRows, ...deletedRowsById]),
    )
    await deleteEmptyGeneratedDocuments(tx, documentIds)

    const dirtyScopes = getDispatcherDirtyScopes(
      records,
      new Map([...previousRows, ...deletedRowsById]),
    )
    if (dirtyScopes.length > 0) {
      await markDispatcherTaskIndexDirty(tx, { scopes: dirtyScopes })
    }

    return {
      rows: updated.map((row) => ({ id: row.id })),
      deleted: deletedRows.length,
    }
  })
}

export async function lockAndAssertWeldRowVersions(
  tx: SystemDocumentSequenceTransaction,
  targetIds: readonly number[],
  expectedVersions: readonly WeldRowVersionTarget[],
) {
  const currentVersions = targetIds.length > 0
    ? await tx
        .select({
          id: weldJoints.id,
          line: weldJoints.line,
          joint: weldJoints.joint,
          version: WELD_ROW_VERSION_SELECT,
        })
        .from(weldJoints)
        .where(inArray(weldJoints.id, [...targetIds]))
        .orderBy(asc(weldJoints.id))
        .for('update')
    : []

  assertCurrentWeldRowVersions({
    targetIds,
    expectedVersions,
    currentVersions,
  })
}

export async function importWeldJoints({
  data: input,
}: {
  data: { records: WeldInput[]; importId?: string }
}) {
  await assertSecurityScope(getWeldImportSecurityScope('newRecords'))
  assertWeldImportRowLimit(input.records.length)
  if (input.records.length === 0) return { inserted: 0, rows: [] }
  // Preparation derives line/chain fields in place. A rejected transaction must
  // not add those fields to a caller's DTO that may be corrected and resubmitted.
  const data = { records: input.records.map(({ id: _submittedId, ...record }) => ({ ...record })) }
  let receipt: { id: string; requestHash: string } | undefined
  if (input.importId !== undefined) {
    const actor = accessContext.getStore()?.identity.id
    if (!actor || typeof input.importId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(input.importId)) {
      throw new Error('Обновите предпросмотр импорта и повторите сохранение.')
    }
    const key = createHash('sha256').update(JSON.stringify([actor, input.importId.toLowerCase()])).digest('hex')
    // Sorting field names makes the same logical submission independent of JSON key order.
    const payload = data.records.map(record => Object.entries(record).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
    receipt = { id: 'weld-import:' + key, requestHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }
  }
  const db = requireDb()
  return db.transaction(async (tx) => {
    for (const record of data.records) (await import('./access-payload')).assertImportedWeldFields(record)
    if (receipt) {
      const reserved = await tx.insert(documentOperationReceipts).values({ ...receipt, result: '' }).onConflictDoNothing()
        .returning({ id: documentOperationReceipts.id })
      if (!reserved.length) {
        const [saved] = await tx.select({ hash: documentOperationReceipts.requestHash, result: documentOperationReceipts.result })
          .from(documentOperationReceipts).where(eq(documentOperationReceipts.id, receipt.id))
        if (!saved || saved.hash !== receipt.requestHash) throw new Error('Данные этой попытки импорта изменились. Загрузите файл ещё раз.')
        return JSON.parse(saved.result) as { inserted: number; rows: { id: number }[] }
      }
    }
    const processSettings = await loadControlProcessSettingsFromTransaction(tx)
    await prepareLineProgramWeldRecords(tx, data.records)
    const validationContext = await loadServerWeldValidationContext(tx, data.records)
    prepareServerWeldRecords({
      records: data.records,
      previousRows: new Map(),
      context: validationContext,
      importMode: true,
    })
    validateServerWeldRecords({
      records: data.records,
      previousRows: new Map(),
      context: validationContext,
      importMode: true,
    })
    const rows = await insertWeldJointsInBatches(tx, data.records, processSettings, { lineProgramsPrepared: true })
    await syncSystemDocumentsForWeldChangesInTransaction(tx, rows, new Map())
    await markDispatcherTaskIndexDirty(tx, { scopes: getDispatcherDirtyScopes(data.records, new Map()) })
    const result = { inserted: rows.length, rows: rows.map((row) => ({ id: row.id })) }
    if (receipt) await tx.update(documentOperationReceipts).set({ result: JSON.stringify(result) }).where(eq(documentOperationReceipts.id, receipt.id))
    return result
  })
}

export { DATA_IMPORT_SECURITY_SCOPE } from '@/lib/security-scopes'
export { getWeldImportSecurityScope } from '@/server/weld-contracts'
export type { WeldImportScopeRequest,WeldImportScopeResult,WeldImportSecurityAction } from '@/server/weld-contracts'
