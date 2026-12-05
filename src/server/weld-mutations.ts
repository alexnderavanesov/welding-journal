import { isControlEnabledValue } from '@/lib/control-availability-values'
import { checkCreateWeldDuplicate } from './weld-create-duplicate'
import type { CreateWeldPayload } from './weld-contracts'
import { prepareCardPreHeatTreatment, finishCardPreHeatTreatment } from './pre-heat-treatment-chain'
import { getNewPreHeatTreatmentInheritance } from '@/lib/new-pre-heat-treatment'
import { lockPreHeatTreatmentFillCounters } from './pre-heat-treatment-fill'
import { assertControlRequestRemovalPreview } from './control-request-removal-preview'
import { beginDocumentSaveReceipt, finishDocumentSaveReceipt } from './document-save-receipt'
import { formatAccessValidationMessage } from './access-validation-message'
import { lockDocumentGroupingPreference, rememberDocumentGrouping, validatePrimaryCreationGrouping, primaryCreationReferences } from '@/server/document-grouping-preferences'
import { captureCorrectedDocumentSpecialists, restoreCorrectedDocumentSpecialists } from './document-specialist-corrections'
import { assertNewDocumentNamesAvailable, prepareDocumentCreationIndex } from '@/server/document-name-conflicts'
// This module is intentionally domain-scoped. Keep cross-domain rules in weld-server-shared.
import { requireDb } from '@/db'
import { assertJointChainRowsCanBeDeleted } from './joint-chain-deletion'
import { deleteChangedProgramApprovals } from './program-approval-lifecycle'
import { synchronizeSupportWeldLengths } from './support-weld-length'
import { lockSupportWeldLengthMemberships } from './support-weld-length-scope'
import { pstoRepeatCycles, weldJoints, type WeldJoint } from '@/db/schema'
import { deleteEmptyGeneratedDocuments } from './generated-document-cleanup'
import { normalizeDateLikeForStorage } from '@/lib/date-format'
import type { WeldRow } from '@/lib/dispatcher-types'
import { assertExistingRowsImportPayload } from '@/lib/existing-row-import-validation'
import { buildLnkRequestExtensionRows, getLnkRequestExtensionDisabledReason, normalizeLnkRequestExtensionRequest, type LnkRequestExtensionRequest } from '@/lib/lnk-request-extension'
import { buildLnkRequestManagerRows, buildLnkRequestPositionRemovalRow } from '@/lib/lnk-request-mutation-updates'
import { buildPstoRequestManagerRows } from '@/lib/psto-report-mutation-updates'
import { LATER_PSTO_CYCLES_DELETE_BLOCK_REASON } from '@/lib/psto-cycle-corrections'
import { getLnkMethodByRequestKey } from '@/lib/lnk-status'
import { getPstoLineIdentityKey, normalizePstoLineIdentity } from '@/lib/psto-line-assignment'
import { getCoilJointNames, normalizeJointChainPart, parseRepeatedJointName } from '@/lib/joint-chain'
import { getCoilTransitionModeForSource } from '@/lib/joint-chain-transitions'
import { getDuplicateJointKey } from '@/lib/repeated-joint-row-utils'
import { buildRepeatedJointDraft } from '@/lib/repeated-joint-draft'
import { buildRepeatedJointTasks } from '@/lib/repeated-joint-tasks'
import { isRevisionNotActual } from '@/lib/revision-actuality'
import { isUnofficialJoint } from '@/lib/joint-display'
import { hasCompletedParentBranch } from '@/lib/repeated-joint-consistency-tasks'
import { getExpectedRepeatedJointName, getOfficialRejectedJointChainRows, getPrimaryRejectedLnkResult, hasRepeatedJointTarget } from '@/lib/repeated-joint-task-helpers'
import { isAuthorizedSystemRepeatedJointRename, type SystemRepeatedJointRenameRequest } from '@/lib/repeated-joint-system-rename'
import { LNK_METHODS } from '@/lib/report-config'
import { isSameRequestDocument } from '@/lib/request-document-identity'
import { isSystemDocumentNameForRows } from '@/lib/system-document-types'
import { getSystemDocumentTemplateId } from '@/lib/system-document-template-types'
import { type WeldFieldKey, type WeldInput } from '@/lib/weld-fields'
import { prepareTechnologyCardWeldWrites } from '@/server/technology-card-weld-write'
import { markTechnologyCardsUsed } from '@/server/technology-card-registry'
import { assertUniqueWeldMutationTargets, splitWeldImportInsertBatches } from '@/lib/weld-import-limits'
import type { SystemIndexSettings } from '@/lib/system-index-settings'
import { getLnkResultRuleIssues } from '@/lib/lnk-result-policy'
import { loadControlProcessSettingsFromTransaction } from '@/server/control-process-settings'
import { assertJointChainIdentityChangesUseDedicatedMove } from '@/server/joint-chain-line-move-guard'
import { attachDuplicateControlRelations } from '@/server/duplicate-control-relations'
import { attachHeatTreatmentControlRelations } from '@/server/heat-treatment-control-relations'
import { getDispatcherDirtyScopes, markDispatcherTaskIndexDirty } from '@/server/dispatcher-task-index-dirty'
import { assertPstoWorkflowLinesFullyAssigned } from '@/server/psto-workflow-line-guard'
import { assertSecurityScope } from '@/server/security-functions'
import { removeHeatTreatmentSourcedDocumentPositionsForWeldsInTransaction, syncSystemDocumentsForWeldChangesInTransaction } from '@/server/system-document-index'
import { persistRemovedControlAssignmentRequests } from '@/server/control-assignment-request-removal'
import { applyReservedSystemDocumentNames, reserveSystemDocumentNames, type SystemDocumentSequenceTransaction } from '@/server/system-document-sequences'
import { type WeldBatchUpdateData, type WeldDeleteData, type WeldDeleteManyData, type WeldMutationScope, type WeldPayload, type RequestDocumentManagerData, type RepeatedJointCreateData } from '@/server/weld-contracts'
import { loadPreviousWeldRows, loadServerWeldValidationContext, mergeWeldRecordsWithPrevious, prepareServerWeldRecords, validateServerWeldRecords } from '@/server/weld-save-validation'
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { getProfileTimestampUpdates, isJournalFieldOnlyChange, toDbInsert, updateWeldJointsInBatches, WELD_TABLE_RETURNING } from '@/server/weld-persistence'
import { assertExpectedInteractiveWeldVersions, lockInteractiveWeldRows } from '@/server/weld-row-version'
import { getChangedWeldLineMemberships, haveSameWeldLineMemberships, lockWeldLineMemberships } from '@/server/weld-line-membership-lock'
import { restrictWeldMutationRecord } from '@/server/weld-mutation-policy'
import { isWeldWorkflowRemoval } from '@/server/weld-workflow-removal'
import { prepareCardChainActuality, finishCardChainActuality } from './chain-actuality'
import { buildNumberArrayMatch } from '@/server/weld-request-utils'
import { assertEarlyCoilDecisionRowsCanBeDeleted, assertEarlyCoilDecisionSourcesRemainValid, hasActiveEarlyCoilDecisionForSource, refreshEarlyCoilDecisionContextsInTransaction } from '@/server/early-coil-decision-guard'
import { readRequestConclusionSettings } from '@/server/system-document-sequences'
import { prepareLineProgramWeldRecords } from '@/server/line-program-registry'
import { buildLayeredControlAssignment } from '@/lib/layered-control-rules'
import { persistLayeredControlFlags } from '@/server/line-program-control'

import { preparePstoLineMoveRecordInTransaction, buildWeldLineIdentityWhere, removeTransferredPreControlsInTransaction, persistTransferredPrimaryControls } from '@/server/weld-line-move-stage'
import { syncPreHeatTreatmentDocumentsInTransaction } from './pre-heat-treatment-system-documents'
import { captureTransferredSpecialists, restoreTransferredSpecialists } from './document-specialist-transfers'
import { normalizeSubmittedWeldLineIdentity } from '@/lib/psto-line-assignment'

// This module is intentionally domain-scoped. Keep cross-domain rules in weld-server-shared.







































export { getDispatcherDirtyScopes } from '@/server/dispatcher-task-index-dirty'




















export { restrictWeldMutationRecord } from '@/server/weld-mutation-policy'

type RequestDocumentLockIdentity = {
  kind: 'lnk' | 'psto'
  name: unknown
  date: unknown
}

export function getRequestDocumentAdvisoryLockKeys(
  records: readonly WeldInput[],
  mutationScope: WeldMutationScope,
) {
  const identities: RequestDocumentLockIdentity[] = []
  if (mutationScope === 'lnk') {
    for (const record of records) {
      for (const method of LNK_METHODS) {
        identities.push({
          kind: 'lnk',
          name: record[method.requestKey],
          date: record[method.requestDateKey],
        })
      }
    }
  } else if (mutationScope === 'psto') {
    for (const record of records) {
      identities.push({ kind: 'psto', name: record.pstoRequest, date: record.pstoRequestDate })
    }
  }
  return getRequestDocumentIdentityLockKeys(identities)
}

export function getRequestDocumentIdentityLockKeys(
  identities: readonly RequestDocumentLockIdentity[],
) {
  return [...new Set(identities.flatMap(({ kind, name, date }) => {
    const normalizedName = String(name ?? '').trim()
    if (!normalizedName) return []
    const normalizedDate = normalizeDateLikeForStorage(date) ?? String(date ?? '').trim()
    return [`request-document:${kind}:${JSON.stringify([normalizedName, normalizedDate])}`]
  }))].sort()
}

async function lockRequestDocumentIdentities(
  tx: SystemDocumentSequenceTransaction,
  identities: readonly RequestDocumentLockIdentity[],
) {
  await lockRequestDocumentAdvisoryKeys(tx, getRequestDocumentIdentityLockKeys(identities))
}

async function lockSubmittedRequestDocuments(
  tx: SystemDocumentSequenceTransaction,
  records: readonly WeldInput[],
  mutationScope: WeldMutationScope,
) {
  await lockRequestDocumentAdvisoryKeys(tx, getRequestDocumentAdvisoryLockKeys(records, mutationScope))
}

export async function lockRequestDocumentAdvisoryKeys(
  tx: Pick<SystemDocumentSequenceTransaction, 'execute'>,
  rawKeys: readonly string[],
) {
  const keys = [...new Set(rawKeys.map((key) => String(key).trim()).filter(Boolean))].sort()
  if (keys.length === 0) return
  await tx.execute(sql`
    with "ordered_request_document_lock_keys" as materialized (
      select "lock_order", "lock_key"
      from unnest(${sql.param(keys)}::text[]) with ordinality as source("lock_key", "lock_order")
      order by "lock_order"
    )
    select pg_advisory_xact_lock(hashtext("lock_key"))
    from "ordered_request_document_lock_keys"
    order by "lock_order"
  `)
}

export async function createWeldJoint({ data }: { data: CreateWeldPayload }) {
  await assertSecurityScope('edit')
  const db = requireDb()
  return db.transaction(async (tx) => {
    await (await import('./access-payload')).assertSubmittedWeldFields(data, undefined, 'welding')
    let record = restrictWeldMutationRecord(data, 'welding')
    if (data.layeredControlRequest?.assigned === true) record = buildLayeredControlAssignment(record as WeldRow, data.layeredControlRequest.confirmPvk === true)
    await loadControlProcessSettingsFromTransaction(tx)
    await lockWeldLineMemberships(tx, [record])
    await prepareLineProgramWeldRecords(tx, [record])
    const validationContext = await loadServerWeldValidationContext(tx, [record])
    if (data.newPreHeatTreatmentChoice !== undefined) {
      const choice = data.newPreHeatTreatmentChoice
      if (choice?.required !== true || choice.identityKey !== getPstoLineIdentityKey(record)) throw new Error('Линия изменилась. Выберите необходимость НК до ТО заново.')
      const inherited = getNewPreHeatTreatmentInheritance(record, validationContext.programRules?.rows ?? [], validationContext.systemIndexSettings)
      if (inherited.inherited && !inherited.required) throw new Error('Отметка НК до ТО наследуется от исходного стыка. Измените её для всей цепочки.')
      record.preHeatTreatmentRequired = true
    }
    prepareServerWeldRecords({ records: [record], previousRows: new Map(), context: validationContext })
    if (data.newPreHeatTreatmentChoice && !isControlEnabledValue(record.pstoRequired)) throw new Error('На выбранной линии ПСТО не назначено. НК до ТО включить нельзя.')
    validateServerWeldRecords({
      records: [record],
      previousRows: new Map(),
      context: validationContext,
    })
    checkCreateWeldDuplicate(record, validationContext.programRules.rows, data.duplicateReview)
    await prepareTechnologyCardWeldWrites(tx, [record], new Map())
    const [created] = await tx
      .insert(weldJoints)
      .values({ ...toDbInsert(record, true), layeredControlAssigned: record.layeredControlAssigned === true })
      .returning(WELD_TABLE_RETURNING)
    const lengthUpdates = await synchronizeSupportWeldLengths(tx, [created], new Map(), { settings: validationContext.systemIndexSettings })
    Object.assign(created, lengthUpdates.find(row => row.id === created.id))
    await syncSystemDocumentsForWeldChangesInTransaction(tx, [created], new Map())
    await markDispatcherTaskIndexDirty(tx, { scopes: getDispatcherDirtyScopes([record], new Map()) })
    return created
  })
}

export async function updateWeldJoint({ data }: { data: WeldPayload }) {
  return updateWeldJointRecord(data, false)
}

export async function updateSystemWeldJoint({
  data: input,
}: {
  data: SystemRepeatedJointRenameRequest
}) {
  const data = {
    changes: Array.isArray(input.changes)
      ? input.changes.map((change) => ({
          rowId: Number(change?.rowId),
          currentJoint: String(change?.currentJoint ?? '').trim(),
          targetJoint: String(change?.targetJoint ?? '').trim(),
        }))
      : [],
  }
  await assertSecurityScope('edit')
  if (
    data.changes.length === 0 ||
    data.changes.length > 1_000 ||
    data.changes.some((change) => (
      !Number.isInteger(change.rowId) ||
      change.rowId <= 0 ||
      !change.currentJoint ||
      !change.targetJoint ||
      change.currentJoint.toUpperCase() === change.targetJoint.toUpperCase()
    )) ||
    new Set(data.changes.map((change) => change.rowId)).size !== data.changes.length
  ) {
    throw new Error('Некорректные данные системного переименования стыка.')
  }
  const db = requireDb()
  return db.transaction(async (tx) => {
    await loadControlProcessSettingsFromTransaction(tx)
    const firstChange = data.changes[0]!
    const [anchor] = await tx.select().from(weldJoints).where(eq(weldJoints.id, firstChange.rowId)).limit(1)
    if (!anchor) throw new Error('Стык для переименования не найден.')
    const anchorIdentity = normalizePstoLineIdentity(anchor)
    await lockWeldLineMemberships(tx, [anchorIdentity])

    const storedRows = await tx
      .select()
      .from(weldJoints)
      .where(buildWeldLineIdentityWhere(anchorIdentity))
      .orderBy(asc(weldJoints.id))
      .for('update')
    const rows = await attachDuplicateControlRelations(
      await attachHeatTreatmentControlRelations(storedRows as WeldRow[], tx),
      tx,
    )
    const previousRows = new Map(rows.map((row) => [row.id, row as unknown as WeldJoint]))
    for (const change of data.changes) {
      const previous = previousRows.get(change.rowId)
      if (!previous) throw new Error('Состав цепочки уже изменился. Обновите диспетчер задач.')
      if (String(previous.joint ?? '').trim().toUpperCase() !== change.currentJoint.toUpperCase()) {
        throw new Error('Название одного из стыков уже изменилось. Обновите диспетчер задач.')
      }
    }

    const validationContext = await loadServerWeldValidationContext(tx, rows)
    if (!isAuthorizedSystemRepeatedJointRename(
      rows as WeldRow[],
      data,
      validationContext.systemIndexSettings,
    )) {
      throw new Error('Системное переименование больше не соответствует текущим правилам цепочки.')
    }

    const records = data.changes.map((change) => ({
      ...previousRows.get(change.rowId)!,
      joint: change.targetJoint,
    }))
    const allowedJointRenameRowIds = new Set(data.changes.map((change) => change.rowId))
    await assertEarlyCoilDecisionSourcesRemainValid(
      tx,
      records,
      previousRows,
      { allowedJointRenameRowIds },
    )
    validateServerWeldRecords({
      records,
      previousRows,
      context: validationContext,
      allowSystemJointNames: true,
    })
    const updatedRows = await updateWeldJointsInBatches(tx, records, previousRows)
    await syncSystemDocumentsForWeldChangesInTransaction(
      tx,
      updatedRows,
      previousRows,
    )
    await refreshEarlyCoilDecisionContextsInTransaction(
      tx,
      updatedRows,
      validationContext.systemIndexSettings,
    )
    await markDispatcherTaskIndexDirty(tx, {
      scopes: getDispatcherDirtyScopes(records, previousRows),
    })
    return updatedRows
  })
}

export async function updateWeldJointRecord(data: WeldPayload, allowSystemJointNames: boolean) {
  await assertSecurityScope('edit')
  if (!data.id) throw new Error('Не передан id записи')
  const id = data.id
  if (data.preHeatTreatmentConfirmation?.fill) await prepareDocumentCreationIndex(true)
  const db = requireDb()

  return db.transaction(async (tx) => {
    const mutationScope = data.mutationScope ?? 'welding'
    const scopedData = normalizeSubmittedWeldLineIdentity(restrictWeldMutationRecord(data, mutationScope))
    const [identitySnapshot] = await tx
      .select({
        id: weldJoints.id,
        projectTitle: weldJoints.projectTitle,
        subtitleCode: weldJoints.subtitleCode,
        line: weldJoints.line,
      })
      .from(weldJoints)
      .where(eq(weldJoints.id, id))
      .limit(1)
    if (!identitySnapshot) throw new Error(`Запись ${id} не найдена`)
    const identityDraft = { ...identitySnapshot, ...scopedData }
    await lockSubmittedRequestDocuments(tx, [scopedData], mutationScope)
    const processSettings = await loadControlProcessSettingsFromTransaction(tx)
    if (data.preHeatTreatmentConfirmation?.fill) await lockPreHeatTreatmentFillCounters(tx)
    await lockSupportWeldLengthMemberships(
      tx,
      [identitySnapshot, identityDraft],
      [scopedData],
    )
    const preHeatTreatment = await prepareCardPreHeatTreatment(tx, id, data.preHeatTreatmentConfirmation, mutationScope)
    const chainActuality = await prepareCardChainActuality(tx, id, data.chainActualityConfirmation, mutationScope)
    const previousRows = await loadPreviousWeldRows(tx, [scopedData])
    if (!previousRows.has(id)) throw new Error(`Запись ${id} не найдена`)
    await (await import('./access-payload')).assertSubmittedWeldFields(data, previousRows.get(id), mutationScope)
    assertExpectedInteractiveWeldVersions(
      [id],
      [{ id, version: String(data.expectedVersion ?? '').trim() }],
      [...previousRows.values()],
    )
    // An actuality-only card save must not rebuild completed documents as a
    // side effect of an otherwise empty ordinary edit.
    const original = previousRows.get(id)!
    const comparable = (value: unknown) => value == null || value === '' ? null : value instanceof Date ? value.toISOString() : value
    if (chainActuality && !preHeatTreatment && Object.entries(scopedData).every(([key, value]) => key === 'id' ||
      JSON.stringify(comparable(value)) === JSON.stringify(comparable((original as unknown as Record<string, unknown>)[key])))) {
      await finishCardChainActuality(tx, chainActuality)
      return (await loadPreviousWeldRows(tx, [{ id }])).get(id)!
    }
    const [mergedRecord] = mergeWeldRecordsWithPrevious([scopedData], previousRows)
    if (isWeldWorkflowRemoval(mergedRecord, original, mutationScope)) await assertSecurityScope('delete')
    let record = mergedRecord as WeldRow
    const validationContext = await loadServerWeldValidationContext(tx, [
      ...previousRows.values(),
      record,
    ])
    const previousStored = previousRows.get(id)!
    if (previousStored.pstoExceptionBasis && getPstoLineIdentityKey(previousStored) !== getPstoLineIdentityKey(record)) {
      throw new Error('Исключение ПСТО переносится только вместе со всей цепочкой. Откройте перенос цепочки через базовый стык.')
    }
    await assertJointChainIdentityChangesUseDedicatedMove(
      tx,
      [record],
      previousRows,
      validationContext.systemIndexSettings,
    )
    const preparedMove = await preparePstoLineMoveRecordInTransaction({
      tx,
      record,
      previousStored,
      validationContext,
      processSettings,
      disposition: data.pstoLineMoveDisposition,
    })
    record = preparedMove.record
    await prepareLineProgramWeldRecords(tx, [record], previousRows)
    if (data.layeredControlRequest?.assigned === true) record = buildLayeredControlAssignment(record, data.layeredControlRequest.confirmPvk === true)
    const validationPreviousRows = new Map([[id, preparedMove.validationPrevious]])
    const preservesLifecycleHistory = preparedMove.preservesLifecycleHistory

    await assertEarlyCoilDecisionSourcesRemainValid(tx, [record], previousRows)
    prepareServerWeldRecords({
      records: [record],
      previousRows: validationPreviousRows,
      context: validationContext,
      allowPstoLineLifecycleMove: preservesLifecycleHistory,
    })
    validateServerWeldRecords({
      records: [record],
      previousRows: validationPreviousRows,
      context: validationContext,
      allowSystemJointNames,
    })
    await assertControlRequestRemovalPreview(tx, [record], previousRows, data.controlRequestRemovalToken)
    await prepareTechnologyCardWeldWrites(tx, [record], previousRows)
    await persistRemovedControlAssignmentRequests(tx, [record], previousRows, {
      transferredPreControlIds: preparedMove.transferredPreControlIds,
      preserveRecordedControlHistoryRowIds: preparedMove.preserveRecordedControlHistory ? new Set([id]) : undefined,
    })
    const insertData = toDbInsert(record, false, { preserveRecordedControlHistory: preparedMove.preserveRecordedControlHistory,
      previous: previousRows.get(id) })
    const timestampUpdates = getProfileTimestampUpdates(record, previousRows.get(id), new Date())
    const [updated] = await tx
      .update(weldJoints)
      .set({
        ...insertData,
        ...timestampUpdates,
        updatedAt: new Date(),
      })
      .where(eq(weldJoints.id, id))
      .returning(WELD_TABLE_RETURNING)
    if (!updated) throw new Error(`Запись ${id} не найдена`)
    const lengthUpdates = await synchronizeSupportWeldLengths(tx, [updated], previousRows, { settings: validationContext.systemIndexSettings })
    Object.assign(updated, lengthUpdates.find(row => row.id === updated.id))
    await deleteChangedProgramApprovals(tx, [updated], previousRows)
    if (data.layeredControlRequest?.assigned === true) {
      await persistLayeredControlFlags(tx, [id], true)
      updated.layeredControlAssigned = true
    }
    const correctedSpecialists = mutationScope !== 'welding' ? await captureCorrectedDocumentSpecialists(tx, [id]) : null
    const transferredSpecialists = await captureTransferredSpecialists(tx, preparedMove.transferredPreControlIds.length || preparedMove.transferredToPreHeatTreatment ? [id] : [], preparedMove.transferredToPreHeatTreatment ? 'beforeHeatTreatment' : 'primary', data.specialistTransferConfirmation)
    const savedControls = preparedMove.transferredToPreHeatTreatment ? await persistTransferredPrimaryControls(tx, [record]) : []
    await removeTransferredPreControlsInTransaction(tx, preparedMove.transferredPreControlIds)
    // Verify the confirmed history before our own metadata refresh changes
    // document versions, and before actuality removes pending requests.
    if (preHeatTreatment) await finishCardPreHeatTreatment(tx, preHeatTreatment)
    // A card may also change a related stage, approval or assignment. Only
    // an ordinary welding edit equivalent to editing journal cells may reuse
    // that path and preserve historical document versions and memberships.
    const journalFieldsOnly = mutationScope === 'welding' && !preHeatTreatment && !chainActuality &&
      !data.layeredControlRequest && !data.pstoLineMoveDisposition && !data.controlRequestRemovalToken &&
      !preparedMove.preserveRecordedControlHistory && lengthUpdates.length === 0 &&
      isJournalFieldOnlyChange(original, updated)
    await syncSystemDocumentsForWeldChangesInTransaction(tx, [updated], previousRows, { journalFieldsOnly })
    if (savedControls.length) await syncPreHeatTreatmentDocumentsInTransaction(tx, [updated], savedControls)
    await restoreTransferredSpecialists(tx, transferredSpecialists)
    if (correctedSpecialists) await restoreCorrectedDocumentSpecialists(tx, correctedSpecialists, data.specialistCorrectionConfirmation)
    await markDispatcherTaskIndexDirty(tx, { scopes: getDispatcherDirtyScopes([record], previousRows) })
    if (chainActuality) await finishCardChainActuality(tx, chainActuality)
    if (chainActuality || preHeatTreatment) return (await loadPreviousWeldRows(tx, [{ id }])).get(id)!
    return {
      ...updated,
      ...(journalFieldsOnly ? { journalDisplayFromVersion: data.expectedVersion } : {}),
      preHeatTreatmentControls: record.preHeatTreatmentControls ?? [],
      pstoRepeatCycles: record.pstoRepeatCycles ?? [],
      duplicateControls: record.duplicateControls ?? [],
    }
  })
}

export async function createWeldJoints({
  data: input,
}: {
  data: RepeatedJointCreateData
}) {
  const data = {
    source: {
      id: Number(input?.source?.id),
      version: String(input?.source?.version ?? '').trim(),
    },
    targetJoints: [...new Set((Array.isArray(input?.targetJoints) ? input.targetJoints : [])
      .map((joint) => String(joint ?? '').trim())
      .filter(Boolean))],
  }
  await assertSecurityScope('edit')
  if (!Number.isInteger(data.source.id) || data.source.id <= 0) {
    throw new Error('Не передан исходный стык для продолжения цепочки.')
  }
  if (data.targetJoints.length === 0 || data.targetJoints.length > 2) {
    throw new Error('Некорректный состав продолжения цепочки стыка.')
  }
  const db = requireDb()
  return db.transaction(async (tx) => {
    const processSettings = await loadControlProcessSettingsFromTransaction(tx)
    const [sourceReference] = await tx
      .select(WELD_TABLE_RETURNING)
      .from(weldJoints)
      .where(eq(weldJoints.id, data.source.id))
      .limit(1)
    if (!sourceReference) throw new Error('Исходный стык больше не существует. Обновите диспетчер задач.')
    const sourceIdentity = normalizePstoLineIdentity(sourceReference)
    await lockWeldLineMemberships(tx, [sourceIdentity])
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`repeated-joint-source:${data.source.id}`}))`)
    const scopeRows = await tx
      .select(WELD_TABLE_RETURNING)
      .from(weldJoints)
      .where(buildWeldLineIdentityWhere(sourceIdentity))
      .orderBy(asc(weldJoints.id))
      .for('update')
    const sourceRow = scopeRows.find((row) => row.id === data.source.id)
    if (!sourceRow) {
      throw new Error('Исходный стык уже перенесен на другую линию. Обновите диспетчер задач.')
    }
    assertExpectedInteractiveWeldVersions(
      [sourceRow.id],
      [data.source],
      [sourceRow],
    )
    const hydratedScopeRows = await attachDuplicateControlRelations(
      await attachHeatTreatmentControlRelations(scopeRows as WeldRow[], tx),
      tx,
    )
    const hydratedSource = hydratedScopeRows.find((row) => row.id === sourceRow.id)
    if (!hydratedSource) throw new Error('Не удалось проверить исходный стык. Обновите диспетчер задач.')
    const validationContext = await loadServerWeldValidationContext(tx, scopeRows)
    const hasEarlyCoilDecision = await hasActiveEarlyCoilDecisionForSource(tx, sourceRow.id)
    const expectedTargets = getCurrentRepeatedJointTargets(
      hydratedScopeRows,
      hydratedSource,
      validationContext.systemIndexSettings,
      hasEarlyCoilDecision,
    )
    if (!sameNormalizedTextSet(data.targetJoints, expectedTargets)) {
      throw new Error(
        'Продолжение цепочки уже изменилось или больше не требуется. Обновите диспетчер задач.',
      )
    }
    const currentCreationTask = buildRepeatedJointTasks(
      hydratedScopeRows,
      validationContext.welderStamps,
      validationContext.welderStampSuspensions,
      {
        // The dispatcher collapses equal targets for display. A different row
        // order must not revoke the selected source's otherwise valid action.
        creationSourceRowId: sourceRow.id,
        dataListSettings: validationContext.dataListSettings,
        earlyCoilDecisionSourceRowIds: hasEarlyCoilDecision
          ? new Set([sourceRow.id])
          : new Set(),
        systemIndexSettings: validationContext.systemIndexSettings,
      },
    ).find((task) => {
      if (task.row.id !== sourceRow.id || (task.kind !== 'create' && task.kind !== 'coil')) return false
      const taskTargets = task.kind === 'coil' ? task.targetJoints : [task.targetJoint]
      return sameNormalizedTextSet(data.targetJoints, taskTargets)
    })
    if (!currentCreationTask) {
      throw new Error(
        'Создание продолжения сейчас заблокировано проверкой цепочки. Обновите диспетчер задач и исправьте указанное несоответствие.',
      )
    }
    const records = data.targetJoints.map((targetJoint) =>
      buildRepeatedJointDraft(hydratedSource, targetJoint, {
        rows: hydratedScopeRows, approved: validationContext.programRules?.approved,
        settings: validationContext.systemIndexSettings,
      }),
    )
    const targetKeys = new Set(records.map(getDuplicateJointKey).filter((key): key is string => Boolean(key)))
    const duplicate = scopeRows.find((row) => {
      const key = getDuplicateJointKey(row)
      return Boolean(key) && targetKeys.has(key!)
    })
    if (duplicate) {
      throw new Error(
        `Стык ${String(duplicate.joint ?? '').trim() || duplicate.id} уже создан. Обновите диспетчер задач.`,
      )
    }
    prepareServerWeldRecords({
      records,
      previousRows: new Map(),
      context: validationContext,
    })
    validateServerWeldRecords({
      records,
      previousRows: new Map(),
      context: validationContext,
      allowSystemJointNames: true,
      inheritedControlAssignmentSource: hydratedSource,
    })
    const created = await insertWeldJointsInBatches(tx, records, processSettings)
    await syncSystemDocumentsForWeldChangesInTransaction(tx, created, new Map())
    await markDispatcherTaskIndexDirty(tx, { scopes: getDispatcherDirtyScopes(records, new Map()) })
    return created
  })
}

export function getCurrentRepeatedJointTargets(
  rows: WeldRow[],
  sourceRow: WeldRow,
  settings: SystemIndexSettings,
  hasEarlyCoilDecision = false,
) {
  if (isRevisionNotActual(sourceRow.revisionActuality)) return []
  const rejection = getPrimaryRejectedLnkResult(sourceRow)
  const sourceJoint = String(sourceRow.joint ?? '').trim()
  if (!rejection || !sourceJoint || hasCompletedParentBranch(rows, sourceRow, sourceJoint, settings)) return []
  if (getLnkResultRuleIssues(sourceRow, settings).length > 0) return []

  const officialRejectedRows = getOfficialRejectedJointChainRows(rows, sourceRow, sourceJoint, settings)
  const coilTransitionMode = getCoilTransitionModeForSource({
    earlyCoilDecisionSourceRowIds: hasEarlyCoilDecision ? new Set([sourceRow.id]) : undefined,
    officialRejectedRows,
    sourceRow,
    systemIndexSettings: settings,
  })
  const targets = coilTransitionMode
    ? getCoilJointNames(parseRepeatedJointName(sourceJoint, settings).base, settings)
    : [getExpectedRepeatedJointName(sourceRow, sourceJoint, rejection.result, settings)]
  // Match the dispatcher: historical unofficial R/W namesakes do not fulfill
  // the official continuation. Coil existence is a separate physical check.
  const candidateRows = coilTransitionMode ? rows : rows.filter(row => !isUnofficialJoint(row))
  return targets.filter((targetJoint) => !hasRepeatedJointTarget(candidateRows, sourceRow, targetJoint))
}

export function sameNormalizedTextSet(left: readonly string[], right: readonly string[]) {
  const normalizedLeft = left.map(normalizeJointChainPart)
  const normalizedRight = right.map(normalizeJointChainPart)
  if (
    normalizedLeft.length !== normalizedRight.length ||
    new Set(normalizedLeft).size !== normalizedLeft.length ||
    new Set(normalizedRight).size !== normalizedRight.length
  ) return false
  return JSON.stringify(normalizedLeft.sort()) === JSON.stringify(normalizedRight.sort())
}

export async function updateWeldJointRows(data: WeldBatchUpdateData, importMode = false) {
    if (data.records.length === 0) return []
    if (data.records.some((record) => !record.id)) throw new Error('Не передан id одной из записей')
    assertUniqueWeldMutationTargets(data.records)
    const db = requireDb()
    await prepareDocumentCreationIndex(data.documentGrouping)
    return db.transaction(async (tx) => {
      const receipt = await beginDocumentSaveReceipt(tx, data)
      const mutationScope = data.mutationScope ?? 'welding'
      await lockSubmittedRequestDocuments(tx, data.records, mutationScope)
      await loadControlProcessSettingsFromTransaction(tx)
      const documentGrouping = await lockDocumentGroupingPreference(tx, data.documentGrouping)
      let records = data.records
      // Specialty saves contain only editable fields. Naming needs the stored
      // project/subtitle/line, not display context supplied by the client.
      // Reuse this snapshot for line locking; the locked rows are checked below
      // so a concurrent move rolls back the reservation as well as the save.
      const identityRows = await loadWeldLineIdentityRows(
        tx,
        records.map((record) => Number(record.id)),
      )
      const identityRowsById = new Map(identityRows.map((row) => [row.id, row]))
      const systemDocumentSequences = [
        ...(data.systemDocumentSequence ? [data.systemDocumentSequence] : []),
        ...(data.systemDocumentSequences ?? []),
      ].sort((left, right) => (
        getSystemDocumentTemplateId(left).localeCompare(getSystemDocumentTemplateId(right))
      ))
      const systemDocumentReservationInputs = systemDocumentSequences.map((systemDocumentSequence) => {
        if (systemDocumentSequence.sourceKind) throw new Error('НК до ТО сохраняется через отдельное окно своего этапа.')
        const targetRecords = data.records.filter((record) =>
          systemDocumentSequence.fieldKeys.some(
            (fieldKey) =>
              String(record[fieldKey] ?? '').trim() ===
              String(systemDocumentSequence.provisionalName ?? '').trim(),
          ),
        )
        if (targetRecords.length === 0) {
          throw new Error('Не найдены строки с предварительным именем системного документа.')
        }
        return { request: systemDocumentSequence, rows: targetRecords.map(record => ({
          ...identityRowsById.get(Number(record.id)),
          ...restrictWeldMutationRecord(record, mutationScope),
        })) }
      })
      const systemDocumentReservations = await reserveSystemDocumentNames(
        tx,
        systemDocumentReservationInputs,
        { rejectChangedProvisionalNames: Boolean(documentGrouping) },
      )
      records = applyReservedSystemDocumentNames(data.records, systemDocumentReservations)
      const identityDrafts = records.map((record) => ({
        ...identityRowsById.get(Number(record.id)),
        ...restrictWeldMutationRecord(record, mutationScope),
      }))
      const changedLineMemberships = identityDrafts.flatMap((record) => {
        const previous = identityRowsById.get(Number(record.id))
        return previous ? getChangedWeldLineMemberships(previous, record) : []
      })
      await lockSupportWeldLengthMemberships(tx, [...changedLineMemberships, ...identityRows, ...identityDrafts], records)
      const previousRows = await loadPreviousWeldRows(tx, records)
      if (!haveSameWeldLineMemberships(identityRows, [...previousRows.values()])) {
        throw new Error(
          'Один или несколько стыков были перенесены на другую линию другим пользователем. Ничего не сохранено. Обновите отчет и повторите действие.',
        )
      }
      assertExpectedInteractiveWeldVersions(
        records.map((record) => Number(record.id)),
        data.expectedVersions,
        [...previousRows.values()],
      )
      const validationContext = await loadServerWeldValidationContext(tx, [
        ...previousRows.values(),
        ...identityDrafts,
      ])
      if (importMode) {
        assertExistingRowsImportPayload({
          records,
          previousRows,
          mode: 'massFill',
          otherSettings: validationContext.otherSettings,
        })
      }
      for (const submitted of records) await (await import('./access-payload')).assertSubmittedWeldFields(submitted, previousRows.get(Number(submitted.id)), mutationScope)
      records = mergeWeldRecordsWithPrevious(
        records.map((record) => restrictWeldMutationRecord(record, mutationScope)),
        previousRows,
      )
      if (records.some(record => isWeldWorkflowRemoval(record, previousRows.get(Number(record.id)), mutationScope))) {
        await assertSecurityScope('delete')
      }
      await prepareLineProgramWeldRecords(tx, records, previousRows)
      const layeredIds = new Set(data.layeredControl?.rowIds ?? [])
      if (layeredIds.size && (importMode || mutationScope !== 'lnk' || [...layeredIds].some((id) => !previousRows.has(id)))) {
        throw new Error('Послойную отметку можно сохранить только для выбранных стыков через ввод ПВК стыка.')
      }
      records = records.map((record) => {
        if (!layeredIds.has(Number(record.id))) return record
        if (!['годен', 'ремонт', 'вырез'].includes(String(record.pvkResult ?? '').trim().toLowerCase())) throw new Error('Сначала внесите результат ПВК стыка.')
        return buildLayeredControlAssignment(record as WeldRow, data.layeredControl?.confirmPvk === true)
      })
      if (data.requireFullyAssignedPstoLines) {
        await assertPstoWorkflowLinesFullyAssigned(tx, records)
      }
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
        importMode,
      })
      validateServerWeldRecords({
        records,
        previousRows,
        context: validationContext,
        importMode,
      })
      await assertControlRequestRemovalPreview(tx, records, previousRows, data.controlRequestRemovalToken)
      const createdDocuments = validatePrimaryCreationGrouping(documentGrouping, records, previousRows)
      if (documentGrouping && createdDocuments) await assertNewDocumentNamesAvailable(tx, primaryCreationReferences(documentGrouping, records, previousRows))
      const correctedSpecialists = !importMode && mutationScope !== 'welding' && !createdDocuments
        ? await captureCorrectedDocumentSpecialists(tx, records.map(record => Number(record.id))) : null
      const updated = await updateWeldJointsInBatches(tx, records, previousRows)
      await persistLayeredControlFlags(tx, [...layeredIds], true)
      for (const row of updated) if (layeredIds.has(row.id)) row.layeredControlAssigned = true
      await syncSystemDocumentsForWeldChangesInTransaction(tx, updated, previousRows)
      if (correctedSpecialists) await restoreCorrectedDocumentSpecialists(tx, correctedSpecialists, data.specialistCorrectionConfirmation)
      if (documentGrouping?.specialists?.length) {
        if (importMode || !createdDocuments) throw new Error('Назначать специалистов здесь можно только при создании заключений.')
        const { assignCreatedDocumentSpecialists } = await import('@/server/specialists')
        await assignCreatedDocumentSpecialists(tx, documentGrouping.specialists, primaryCreationReferences(documentGrouping, records, previousRows))
      }
      await markDispatcherTaskIndexDirty(tx, { scopes: getDispatcherDirtyScopes(records, previousRows) })
      if (createdDocuments) await rememberDocumentGrouping(tx, documentGrouping)
      await finishDocumentSaveReceipt(tx, receipt, documentGrouping && createdDocuments ? primaryCreationReferences(documentGrouping, records, previousRows) : [])
      return updated
    })
}

export async function updateWeldJoints({ data }: { data: WeldBatchUpdateData }) {
  await assertSecurityScope('edit')
  return updateWeldJointRows(data)
}

export async function extendLnkRequest({
  data: input,
}: {
  data: LnkRequestExtensionRequest
}) {
  const data = normalizeLnkRequestExtensionRequest(input)
  await assertSecurityScope('edit')
  const db = requireDb()

  return db.transaction(async (tx) => {
    await lockRequestDocumentIdentities(tx, [{
      kind: 'lnk',
      name: data.requestName,
      date: data.requestDate,
    }])
    const processSettings = await loadControlProcessSettingsFromTransaction(tx)
    const targetIds = [...new Set(data.targets.map((target) => target.rowId))]
    const lockedRows = await tx
      .select()
      .from(weldJoints)
      .where(or(
        inArray(weldJoints.id, targetIds),
        buildLnkRequestIdentityWhere(data.requestName, data.requestDate),
      ))
      .orderBy(asc(weldJoints.id))
      .for('update')

    const requestDisabledReason = getLnkRequestExtensionDisabledReason(lockedRows, {
      name: data.requestName,
      date: data.requestDate,
    })
    if (requestDisabledReason) throw new Error(requestDisabledReason)

    const targetIdSet = new Set(targetIds)
    const targetRows = lockedRows.filter((row) => targetIdSet.has(row.id))
    if (targetRows.length !== targetIds.length) {
      throw new Error('Один или несколько выбранных стыков больше не существуют. Обновите отчет ЛНК.')
    }

    let records = buildLnkRequestExtensionRows({
      rows: targetRows,
      targets: data.targets,
      requestName: data.requestName,
      requestDate: data.requestDate,
      controlProcessSettings: processSettings,
    })
    const previousRows = new Map(targetRows.map((row) => [row.id, row]))
    const validationContext = await loadServerWeldValidationContext(tx, lockedRows)
    records = mergeWeldRecordsWithPrevious(records, previousRows)
    prepareServerWeldRecords({ records, previousRows, context: validationContext })
    validateServerWeldRecords({ records, previousRows, context: validationContext })

    const updated = await updateWeldJointsInBatches(tx, records, previousRows)
    await syncSystemDocumentsForWeldChangesInTransaction(tx, updated, previousRows)
    await markDispatcherTaskIndexDirty(tx, {
      scopes: getDispatcherDirtyScopes(records, previousRows),
    })
    return updated
  })
}

export async function clearLnkRequestPosition({
  data: input,
}: {
  data: {
    rowId: number
    expectedVersion: string
    methodKey: WeldFieldKey
    requestName: string
    requestDate: string
  }
}) {
  const data = {
    rowId: Number(input?.rowId),
    expectedVersion: String(input?.expectedVersion ?? '').trim(),
    methodKey: String(input?.methodKey ?? '') as WeldFieldKey,
    requestName: String(input?.requestName ?? '').trim(),
    requestDate: normalizeDateLikeForStorage(input?.requestDate) ?? String(input?.requestDate ?? '').trim(),
  }
  await assertSecurityScope('edit')
  if (!Number.isInteger(data.rowId) || data.rowId <= 0 || !data.requestName) {
    throw new Error('Некорректная позиция заявки ЛНК.')
  }
  const method = getLnkMethodByRequestKey(data.methodKey)
  if (!method) throw new Error('Выберите вид контроля')

  const db = requireDb()
  return db.transaction(async (tx) => {
    await lockRequestDocumentIdentities(tx, [{
      kind: 'lnk',
      name: data.requestName,
      date: data.requestDate,
    }])
    await loadControlProcessSettingsFromTransaction(tx)
    const [row] = await tx
      .select(WELD_TABLE_RETURNING)
      .from(weldJoints)
      .where(eq(weldJoints.id, data.rowId))
      .limit(1)
      .for('update')
    if (!row) throw new Error('Стык больше не существует. Обновите отчет ЛНК.')
    assertExpectedInteractiveWeldVersions(
      [row.id],
      [{ id: row.id, version: data.expectedVersion }],
      [row],
    )
    if (!isSameRequestDocument(row[method.requestKey], row[method.requestDateKey], {
      name: data.requestName,
      date: data.requestDate,
    })) {
      throw new Error('Позиция заявки уже изменилась. Обновите отчет ЛНК и повторите действие.')
    }

    const record = buildLnkRequestPositionRemovalRow(row as WeldRow, method.requestKey)
    const previousRows = new Map([[row.id, row]])
    const validationContext = await loadServerWeldValidationContext(tx, [row])
    prepareServerWeldRecords({ records: [record], previousRows, context: validationContext })
    validateServerWeldRecords({ records: [record], previousRows, context: validationContext })
    const [updated] = await updateWeldJointsInBatches(tx, [record], previousRows)
    await syncSystemDocumentsForWeldChangesInTransaction(tx, [updated], previousRows)
    await markDispatcherTaskIndexDirty(tx, {
      scopes: getDispatcherDirtyScopes([record], previousRows),
    })
    return updated
  })
}

export async function manageLnkRequestDocument({
  data: input,
}: {
  data: RequestDocumentManagerData
}) {
  const data = normalizeRequestDocumentManagerData(input)
  await assertSecurityScope('edit')
  if (!data.requestName) throw new Error('Выберите заявку ЛНК')
  const db = requireDb()

  return db.transaction(async (tx) => {
    await lockRequestDocumentIdentities(tx, [
      { kind: 'lnk', name: data.requestName, date: data.requestDate },
      ...(data.action === 'rename'
        ? [{ kind: 'lnk' as const, name: data.nextRequestName, date: data.requestDate }]
        : []),
    ])
    await loadControlProcessSettingsFromTransaction(tx)
    const rows = await tx
      .select(WELD_TABLE_RETURNING)
      .from(weldJoints)
      .where(buildLnkRequestIdentityWhere(data.requestName, data.requestDate))
      .orderBy(asc(weldJoints.id))
      .for('update')
    if (rows.length === 0) throw new Error('Заявка ЛНК не найдена')
    assertExpectedInteractiveWeldVersions(
      rows.map((row) => row.id),
      data.expectedVersions,
      rows,
    )

    if (data.action === 'rename') {
      assertRequestDocumentRenameValues(data, 'ЛНК')
      const settings = await readRequestConclusionSettings(tx)
      if (isSystemDocumentNameForRows(rows as WeldRow[], 'lnkRequest', data.requestName, settings)) {
        throw new Error('Системную заявку ЛНК нельзя переименовать')
      }
      const [duplicate] = await tx
        .select({ id: weldJoints.id })
        .from(weldJoints)
        .where(buildLnkRequestIdentityWhere(data.nextRequestName, data.requestDate))
        .limit(1)
      if (duplicate) throw new Error('Заявка с таким наименованием и датой уже существует')
    }

    const hydratedRows = await attachDuplicateControlRelations(
      await attachHeatTreatmentControlRelations(rows, tx), tx,
    )
    const records = buildLnkRequestManagerRows({ formatMessage: formatAccessValidationMessage,
      records: hydratedRows,
      requestName: data.requestName,
      requestDate: data.requestDate,
      nextRequestName: data.nextRequestName,
      action: data.action,
    })
    const previousRows = new Map(hydratedRows.map((row) => [row.id, row]))
    const validationContext = await loadServerWeldValidationContext(tx, hydratedRows)
    prepareServerWeldRecords({ records, previousRows, context: validationContext })
    validateServerWeldRecords({ records, previousRows, context: validationContext })
    const updated = await updateWeldJointsInBatches(tx, records, previousRows)
    await syncSystemDocumentsForWeldChangesInTransaction(tx, updated, previousRows)
    await markDispatcherTaskIndexDirty(tx, {
      scopes: getDispatcherDirtyScopes(records, previousRows),
    })
    return updated
  })
}

export async function managePstoRequestDocument({
  data: input,
}: {
  data: RequestDocumentManagerData
}) {
  const data = normalizeRequestDocumentManagerData(input)
  await assertSecurityScope('edit')
  if (!data.requestName) throw new Error('Выберите заявку ПСТО')
  const db = requireDb()

  return db.transaction(async (tx) => {
    await lockRequestDocumentIdentities(tx, [
      { kind: 'psto', name: data.requestName, date: data.requestDate },
      ...(data.action === 'rename'
        ? [{ kind: 'psto' as const, name: data.nextRequestName, date: data.requestDate }]
        : []),
    ])
    await loadControlProcessSettingsFromTransaction(tx)
    const rows = await tx
      .select(WELD_TABLE_RETURNING)
      .from(weldJoints)
      .where(and(
        sql`trim(coalesce(${weldJoints.pstoRequest}, '')) = ${data.requestName}`,
        data.requestDate
          ? eq(weldJoints.pstoRequestDate, data.requestDate)
          : isNull(weldJoints.pstoRequestDate),
      ))
      .orderBy(asc(weldJoints.id))
      .for('update')
    if (rows.length === 0) throw new Error('Заявка ПСТО не найдена')
    const rowIds = rows.map(row => row.id)
    assertExpectedInteractiveWeldVersions(
      rowIds,
      data.expectedVersions,
      rows,
    )

    if (data.action === 'rename') {
      assertRequestDocumentRenameValues(data, 'ПСТО')
      const settings = await readRequestConclusionSettings(tx)
      if (isSystemDocumentNameForRows(rows as WeldRow[], 'pstoRequest', data.requestName, settings)) {
        throw new Error('Системную заявку ПСТО нельзя переименовать')
      }
      const [duplicate] = await tx
        .select({ id: weldJoints.id })
        .from(weldJoints)
        .where(and(
          sql`trim(coalesce(${weldJoints.pstoRequest}, '')) = ${data.nextRequestName}`,
          data.requestDate
            ? eq(weldJoints.pstoRequestDate, data.requestDate)
            : isNull(weldJoints.pstoRequestDate),
        ))
        .limit(1)
      if (duplicate) throw new Error('Заявка с таким наименованием и датой уже существует')
    }

    const records = buildPstoRequestManagerRows({ formatMessage: formatAccessValidationMessage,
      heatTreatmentRows: rows as WeldRow[],
      requestName: data.requestName,
      requestDate: data.requestDate,
      nextRequestName: data.nextRequestName,
      action: data.action,
    })
    if (data.action === 'delete') {
      // Repeat creation locks the same parent welds. A legacy row can retain
      // a repeat even when its primary result fields are empty.
      const [repeat] = await tx.select({ weldJointId: pstoRepeatCycles.weldJointId })
        .from(pstoRepeatCycles)
        .where(buildNumberArrayMatch(pstoRepeatCycles.weldJointId, rowIds))
        .limit(1)
      if (repeat) {
        const joint = rows.find(row => row.id === repeat.weldJointId)?.joint || `ID ${repeat.weldJointId}`
        throw new Error(`Стык ${joint}: ${LATER_PSTO_CYCLES_DELETE_BLOCK_REASON}`)
      }
    }
    const previousRows = new Map(rows.map((row) => [row.id, row]))
    const validationContext = await loadServerWeldValidationContext(tx, rows)
    prepareServerWeldRecords({ records, previousRows, context: validationContext })
    validateServerWeldRecords({ records, previousRows, context: validationContext })
    const updated = await updateWeldJointsInBatches(tx, records, previousRows)
    await syncSystemDocumentsForWeldChangesInTransaction(tx, updated, previousRows)
    await markDispatcherTaskIndexDirty(tx, {
      scopes: getDispatcherDirtyScopes(records, previousRows),
    })
    return updated
  })
}

export function normalizeRequestDocumentManagerData(
  data: RequestDocumentManagerData,
): Required<RequestDocumentManagerData> {
  const action = data?.action
  if (action !== 'rename' && action !== 'delete') throw new Error('Неизвестное действие с заявкой')
  return {
    requestName: String(data?.requestName ?? '').trim(),
    requestDate: normalizeDateLikeForStorage(data?.requestDate) ?? String(data?.requestDate ?? '').trim(),
    nextRequestName: String(data?.nextRequestName ?? '').trim(),
    action,
    expectedVersions: (Array.isArray(data?.expectedVersions) ? data.expectedVersions : []).map((entry) => ({
      id: Number(entry?.id),
      version: String(entry?.version ?? '').trim(),
    })),
  }
}

function assertRequestDocumentRenameValues(
  data: Required<RequestDocumentManagerData>,
  kind: 'ЛНК' | 'ПСТО',
) {
  if (!data.nextRequestName) throw new Error(`Введите новое наименование заявки ${kind}`)
  if (data.nextRequestName === data.requestName) {
    throw new Error('Новое наименование совпадает с текущим')
  }
}

export function buildLnkRequestIdentityWhere(requestName: string, requestDate: string) {
  return or(
    ...LNK_METHODS.map((method) => and(
      sql`trim(coalesce(${weldJoints[method.requestKey]}, '')) = ${requestName}`,
      requestDate
        ? eq(weldJoints[method.requestDateKey], requestDate)
        : isNull(weldJoints[method.requestDateKey]),
    )),
  ) ?? sql`false`
}

export async function deleteWeldJoint({
  data: input,
}: {
  data: WeldDeleteData
}) {
  const data = {
    id: Number(input?.id),
    version: String(input?.version ?? '').trim(),
  }
  await assertSecurityScope('delete')
  const db = requireDb()

  await db.transaction(async (tx) => {
    await loadControlProcessSettingsFromTransaction(tx)
    const identityRows = await loadWeldLineIdentityRows(tx, [data.id])
    await lockWeldLineMemberships(tx, identityRows)
    const previousRows = await lockInteractiveWeldRows(tx, [data.id])
    if (!haveSameWeldLineMemberships(identityRows, previousRows)) {
      throw new Error(
        'Стык был перенесен на другую линию другим пользователем. Ничего не удалено. Обновите отчет и повторите действие.',
      )
    }
    assertExpectedInteractiveWeldVersions([data.id], [data], previousRows)
    await deleteLockedWeldRowsInTransaction(tx, previousRows)
  })
  return { ok: true }
}

export async function deleteWeldJoints({
  data: input,
}: {
  data: WeldDeleteManyData
}) {
  const data = {
    targets: Array.isArray(input?.targets)
      ? input.targets.map((target) => ({
          id: Number(target?.id),
          version: String(target?.version ?? '').trim(),
        }))
      : [],
  }
  await assertSecurityScope('delete')
  if (data.targets.length === 0) return { deleted: 0 }
  const ids = data.targets.map((target) => target.id)
  const db = requireDb()
  return db.transaction(async (tx) => {
    await loadControlProcessSettingsFromTransaction(tx)
    const identityRows = await loadWeldLineIdentityRows(tx, ids)
    await lockWeldLineMemberships(tx, identityRows)
    const previousRows = await lockInteractiveWeldRows(tx, ids)
    if (!haveSameWeldLineMemberships(identityRows, previousRows)) {
      throw new Error(
        'Один или несколько стыков были перенесены на другую линию другим пользователем. Ничего не удалено. Обновите отчет и повторите действие.',
      )
    }
    assertExpectedInteractiveWeldVersions(ids, data.targets, previousRows)
    await deleteLockedWeldRowsInTransaction(tx, previousRows)
    return { deleted: previousRows.length }
  })
}

export async function deleteLockedWeldRowsInTransaction(
  tx: Parameters<Parameters<ReturnType<typeof requireDb>['transaction']>[0]>[0],
  previousRows: WeldJoint[],
) {
  if (previousRows.length === 0) return
  const ids = previousRows.map((row) => row.id)
  const previousRowsById = new Map(previousRows.map((row) => [row.id, row]))

  await markTechnologyCardsUsed(tx, previousRows)
  await assertEarlyCoilDecisionRowsCanBeDeleted(tx, previousRows)
  await assertJointChainRowsCanBeDeleted(tx, previousRows)
  const documentIds = await removeHeatTreatmentSourcedDocumentPositionsForWeldsInTransaction({
    tx,
    weldJointIds: ids,
  })
  await tx.delete(weldJoints).where(buildNumberArrayMatch(weldJoints.id, ids))
  await syncSystemDocumentsForWeldChangesInTransaction(tx, [], previousRowsById)
  await deleteEmptyGeneratedDocuments(tx, documentIds)
  await markDispatcherTaskIndexDirty(tx, {
    scopes: getDispatcherDirtyScopes([], previousRowsById),
  })
}

async function loadWeldLineIdentityRows(
  tx: Pick<SystemDocumentSequenceTransaction, 'select'>,
  values: readonly number[],
) {
  const ids = [...new Set(values
    .map(Number)
    .filter((id) => Number.isInteger(id) && id > 0))]
    .sort((left, right) => left - right)
  const rows: Array<{
    id: number
    projectTitle: string | null
    subtitleCode: string | null
    line: string | null
  }> = ids.length === 0
    ? []
    : await tx
      .select({
        id: weldJoints.id,
        projectTitle: weldJoints.projectTitle,
        subtitleCode: weldJoints.subtitleCode,
        line: weldJoints.line,
      })
      .from(weldJoints)
      .where(buildNumberArrayMatch(weldJoints.id, ids))
  return rows
}

export async function insertWeldJointsInBatches(
  tx: SystemDocumentSequenceTransaction,
  records: readonly WeldInput[],
  processSettings: Awaited<ReturnType<typeof loadControlProcessSettingsFromTransaction>>,
  options?: { lineProgramsPrepared: boolean },
) {
  const inserted: WeldJoint[] = []
  if (!options?.lineProgramsPrepared) await prepareLineProgramWeldRecords(tx, records)
  await prepareTechnologyCardWeldWrites(tx, records, new Map())
  for (const batch of splitWeldImportInsertBatches(records)) {
    const rows = await tx
      .insert(weldJoints)
      .values(batch.map((record) => toDbInsert({
        ...record, preHeatTreatmentMode: processSettings.preHeatTreatmentMode,
      } as WeldRow, true)))
      .returning(WELD_TABLE_RETURNING)
    inserted.push(...rows)
  }
  const lengthUpdates = await synchronizeSupportWeldLengths(tx, inserted)
  const lengthById = new Map(lengthUpdates.map(row => [row.id, row]))
  for (const row of inserted) Object.assign(row, lengthById.get(row.id))
  return inserted
}

export type { WeldMutationScope } from '@/server/weld-contracts'
