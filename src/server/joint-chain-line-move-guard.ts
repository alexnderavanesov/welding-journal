import { and, eq, exists, isNotNull, ne, or, sql } from 'drizzle-orm'

import { weldJoints, weldJointProgramStates, type WeldJoint } from '@/db/schema'
import type { WeldRow } from '@/lib/dispatcher-types'
import { normalizeJointChainPart, parseJointChainName } from '@/lib/joint-chain'
import type {
  PstoWeldLineMoveDisposition,
  WeldChainLineMovePlan,
} from '@/lib/psto-line-assignment'
import { getPstoLineIdentityKey, normalizePstoLineIdentityPart } from '@/lib/psto-line-assignment'
import { getNamesakeCorrectionTargetReason, resolveJointChainMembers } from '@/lib/repeated-joint-row-utils'
import type { SystemIndexSettings } from '@/lib/system-index-settings'
import type { WeldInput } from '@/lib/weld-fields'
import type { SystemDocumentSequenceTransaction } from '@/server/system-document-sequences'
import { buildNumberArrayMatch } from './weld-request-utils'

const CHAIN_IDENTITY_FIELDS = ['projectTitle', 'subtitleCode', 'line', 'joint'] as const
const MAX_CHAIN_LINE_MOVE_ROWS = 1_000
const CHAIN_LINE_MOVE_DISPOSITIONS = new Set<PstoWeldLineMoveDisposition>([
  'keepPrimary',
  'movePreHeatTreatmentToPrimary',
  'movePrimaryToPreHeatTreatment',
])

export function normalizeWeldChainLineMovePlan(value: unknown): WeldChainLineMovePlan | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as {
    expectedRowIds?: unknown
    expectedVersions?: unknown
    decisions?: unknown
  }
  if (
    !Array.isArray(candidate.expectedRowIds) ||
    !Array.isArray(candidate.expectedVersions) ||
    !Array.isArray(candidate.decisions)
  ) return null
  if (
    candidate.expectedRowIds.length === 0 ||
    candidate.expectedRowIds.length > MAX_CHAIN_LINE_MOVE_ROWS ||
    candidate.decisions.length > candidate.expectedRowIds.length
  ) return null

  const expectedRowIds = candidate.expectedRowIds.map(Number)
  const expectedRowIdSet = new Set(expectedRowIds)
  if (
    expectedRowIdSet.size !== expectedRowIds.length ||
    expectedRowIds.some((rowId) => !Number.isInteger(rowId) || rowId <= 0)
  ) return null
  const expectedVersions = candidate.expectedVersions.map((entry) => {
    if (!entry || typeof entry !== 'object') return null
    const versionEntry = entry as { id?: unknown; version?: unknown }
    return {
      id: Number(versionEntry.id),
      version: String(versionEntry.version ?? '').trim(),
    }
  })
  if (
    expectedVersions.some((entry) => !entry) ||
    expectedVersions.length !== expectedRowIds.length ||
    new Set(expectedVersions.map((entry) => entry!.id)).size !== expectedVersions.length ||
    expectedVersions.some((entry) => (
      !entry || !expectedRowIdSet.has(entry.id) || !entry.version
    ))
  ) return null

  const decisions: WeldChainLineMovePlan['decisions'] = []
  const decisionRowIds = new Set<number>()
  for (const value of candidate.decisions) {
    if (!value || typeof value !== 'object') return null
    const decision = value as { rowId?: unknown; disposition?: unknown; specialistTransferConfirmation?: unknown }
    const rowId = Number(decision.rowId)
    const disposition = String(decision.disposition ?? '') as PstoWeldLineMoveDisposition
    if (
      !Number.isInteger(rowId) ||
      !expectedRowIdSet.has(rowId) ||
      decisionRowIds.has(rowId) ||
      !CHAIN_LINE_MOVE_DISPOSITIONS.has(disposition)
    ) return null
    decisionRowIds.add(rowId)
    decisions.push({ rowId, disposition, ...(typeof decision.specialistTransferConfirmation === 'string' ? { specialistTransferConfirmation: decision.specialistTransferConfirmation } : {}) })
  }

  return {
    expectedRowIds,
    expectedVersions: expectedVersions as WeldChainLineMovePlan['expectedVersions'],
    decisions,
  }
}

export async function assertJointChainIdentityChangesUseDedicatedMove(
  tx: SystemDocumentSequenceTransaction,
  records: readonly WeldInput[],
  previousRows: ReadonlyMap<number, WeldJoint>,
  settings: SystemIndexSettings,
) {
  const changedRows = records.flatMap((record) => {
    const previous = previousRows.get(Number(record.id))
    return previous && hasChainIdentityChange(record, previous)
      ? [{ record, previous }]
      : []
  })
  if (changedRows.length === 0) return

  const identities = new Map<string, WeldInput>()
  for (const { record, previous } of changedRows) {
    for (const scope of [previous, record]) identities.set(getPstoLineIdentityKey(scope), scope)
  }
  const identityRows = [...identities.values()]
  const scopeRows = await tx
    .select({ id: weldJoints.id, projectTitle: weldJoints.projectTitle, subtitleCode: weldJoints.subtitleCode,
      line: weldJoints.line, joint: weldJoints.joint, officiality: weldJoints.officiality, pstoExceptionBasis: weldJoints.pstoExceptionBasis })
    .from(weldJoints)
    .where(sql`exists (
      select 1
      from unnest(
        ${sql.param(identityRows.map((row) => normalizePstoLineIdentityPart(row.projectTitle)))}::text[],
        ${sql.param(identityRows.map((row) => normalizePstoLineIdentityPart(row.subtitleCode)))}::text[],
        ${sql.param(identityRows.map((row) => normalizePstoLineIdentityPart(row.line)))}::text[]
      ) as target(project_title, subtitle_code, line)
      where lower(btrim(coalesce(${weldJoints.projectTitle}, ''))) = target.project_title
        and lower(btrim(coalesce(${weldJoints.subtitleCode}, ''))) = target.subtitle_code
        and lower(btrim(coalesce(${weldJoints.line}, ''))) = target.line
    )`)
  const scopeRowsByKey = new Map<string, WeldRow[]>()
  for (const row of scopeRows) {
    const key = getPstoLineIdentityKey(row)
    const rows = scopeRowsByKey.get(key)
    if (rows) rows.push(row as WeldRow)
    else scopeRowsByKey.set(key, [row as WeldRow])
  }

  const correctedNamesakeIds: number[] = []
  for (const { record, previous } of changedRows) {
    const sourceRows = scopeRowsByKey.get(getPstoLineIdentityKey(previous)) ?? []
    const chain = resolveJointChainMembers(sourceRows, previous, settings)
    const reason = getJointChainIdentityChangeBlockReason(
      record,
      previous as unknown as WeldRow,
      sourceRows,
      settings,
      scopeRowsByKey.get(getPstoLineIdentityKey(record)) ?? [],
      chain,
    )
    if (reason) throw new Error(reason)
    if (chain.namesakeReason) correctedNamesakeIds.push(previous.id)
  }
  await assertNoStoredChainLinksForSingleMove(tx, changedRows.map(({ previous }) => previous.id), correctedNamesakeIds)
}

/** Deleted and renamed members retain their physical IDs independently of journal spelling. */
export async function assertNoStoredChainLinksForSingleMove(
  db: Pick<SystemDocumentSequenceTransaction, 'select'>, ids: number[], namesakeIds: number[],
) {
  const reason = await getStoredSingleMoveBlockReason(db, ids, namesakeIds)
  if (reason) throw new Error(reason)
}

export async function getStoredSingleMoveBlockReason(
  db: Pick<SystemDocumentSequenceTransaction, 'select'>, ids: number[], namesakeIds: number[],
) {
  if (!ids.length) return ''
  const s = weldJointProgramStates
  const references = (targets: number[]) => or(
    and(buildNumberArrayMatch(s.physicalRootId, targets), ne(s.physicalRootId, s.weldJointId)),
    buildNumberArrayMatch(s.sourceRowId, targets), buildNumberArrayMatch(s.coilParentId, targets),
  )
  // An unrelated, already deleted draft repair does not block ordinary corrections.
  // For unresolved namesakes even a historical link still prevents guessing its identity.
  const relevantHistory = namesakeIds.length === ids.length ? undefined : or(
    exists(db.select({ id: weldJoints.id }).from(weldJoints).where(eq(weldJoints.id, s.weldJointId))),
    namesakeIds.length ? references(namesakeIds) : undefined,
  )
  const [linked] = await db.select({ id: s.weldJointId }).from(s).where(or(
    and(buildNumberArrayMatch(s.weldJointId, ids), or(ne(s.kind, 'primary'), ne(s.physicalRootId, s.weldJointId),
      isNotNull(s.sourceRowId), isNotNull(s.coilParentId), eq(s.replacedByCoil, true), sql`cardinality(${s.replacementCoilIds}) > 0`)),
    and(references(ids), relevantHistory),
  )).limit(1)
  return linked ? 'В истории выбранного стыка сохранена связь с ремонтом, вырезом или катушкой. Одиночное изменение номера или линии недоступно.' : ''
}

export function getJointChainIdentityChangeBlockReason(
  record: WeldInput,
  previous: WeldRow,
  sourceScopeRows: WeldRow[],
  settings: SystemIndexSettings,
  targetScopeRows: WeldRow[] = sourceScopeRows,
  chain = resolveJointChainMembers(sourceScopeRows, previous, settings),
) {
  const changedFields = CHAIN_IDENTITY_FIELDS.filter((fieldKey) => (
    identityFieldChanged(fieldKey, record, previous)
  ))
  if (changedFields.length === 0) return ''

  const parsed = parseJointChainName(String(previous.joint ?? ''), settings)
  const rootJoint = parsed.base || String(previous.joint ?? '').trim()
  const { members, ambiguity, namesakeReason } = chain
  if (ambiguity) return ambiguity
  const belongsToChain = parsed.segments.length > 0 || members.length > 1
  if (!belongsToChain) return namesakeReason ? getNamesakeCorrectionTargetReason(targetScopeRows, record, settings) : ''

  const joint = String(previous.joint ?? '').trim() || `#${previous.id}`
  if (changedFields.every((fieldKey) => fieldKey === 'line')) {
    return `Линию цепочки ${rootJoint} нельзя менять обычным сохранением стыка ${joint}. ` +
      `Выполните перенос через карточку базового стыка ${rootJoint}: система перенесет все R/W/Y-стыки одной операцией.`
  }
  return `У цепочки ${rootJoint} нельзя отдельно изменять проект, шифр или номер стыка ${joint}. ` +
    `Для изменения линии используйте карточку базового стыка ${rootJoint}.`
}

function identityFieldChanged(key: typeof CHAIN_IDENTITY_FIELDS[number], record: WeldInput, previous: WeldInput) {
  const normalize = key === 'joint' ? normalizeJointChainPart : normalizePstoLineIdentityPart
  return normalize(record[key]) !== normalize(previous[key])
}

function hasChainIdentityChange(record: WeldInput, previous: WeldJoint) {
  return CHAIN_IDENTITY_FIELDS.some(fieldKey => identityFieldChanged(fieldKey, record, previous))
}
