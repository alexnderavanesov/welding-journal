import { type WeldFieldKey, type WeldInput } from '@/lib/weld-fields'
import { compareReportRows } from '@/lib/report-row-utils'
import { compareJointChainSuffix, normalizeJointChainPart, parseJointChainName, parseRepeatedJointName } from '@/lib/joint-chain'
import { getJointChainIdentity, isUnofficialJoint } from '@/lib/joint-display'
import type { WeldRow } from '@/lib/dispatcher-types'
import { parseDateLikeToIso } from '@/lib/date-format'
import { loadSystemIndexSettings, type SystemIndexSettings } from '@/lib/system-index-settings'
import { encodeIdentityKey } from '@/lib/identity-key'

export function getRepeatedJointIdentity(row: WeldInput, jointOverride?: string) {
  const joint = String(jointOverride ?? row.joint ?? '').trim()
  if (!joint) return null
  return {
    project: normalizeJointChainPart(row.projectTitle),
    subtitle: normalizeJointChainPart(row.subtitleCode),
    line: normalizeJointChainPart(row.line),
    joint: normalizeJointChainPart(joint),
  }
}

export function getDuplicateJointKey(row: WeldInput) {
  if (isUnofficialJoint(row)) return null
  const values = ['projectTitle', 'subtitleCode', 'line', 'joint'].map((fieldKey) =>
    normalizeJointChainPart(row[fieldKey as WeldFieldKey]),
  )
  if (values.every((value) => value === '')) return null
  return encodeIdentityKey(values)
}

export function getRepeatedJointBranchKey(
  row: WeldInput,
  settings: SystemIndexSettings = loadSystemIndexSettings(),
) {
  const joint = String(row.joint ?? '').trim()
  if (!joint) return null
  const branchJoint = parseRepeatedJointName(joint, settings).base
  const identity = getRepeatedJointIdentity(row, branchJoint)
  if (!identity) return null
  return encodeIdentityKey([
    identity.project,
    identity.subtitle,
    identity.line,
    identity.joint,
  ])
}

export function compareJointChainRows(
  left: WeldRow,
  right: WeldRow,
  settings: SystemIndexSettings = loadSystemIndexSettings(),
) {
  const leftParsed = parseJointChainName(String(left.joint ?? ''), settings)
  const rightParsed = parseJointChainName(String(right.joint ?? ''), settings)
  const leftBase = normalizeJointChainPart(leftParsed.base)
  const rightBase = normalizeJointChainPart(rightParsed.base)
  if (leftBase !== rightBase) return leftBase.localeCompare(rightBase, 'ru', { numeric: true })

  const maxLength = Math.max(leftParsed.segments.length, rightParsed.segments.length)
  for (let index = 0; index < maxLength; index += 1) {
    const leftSegment = leftParsed.segments[index]
    const rightSegment = rightParsed.segments[index]
    if (!leftSegment && rightSegment) return -1
    if (leftSegment && !rightSegment) return 1
    if (!leftSegment || !rightSegment) continue
    const suffixDiff = compareJointChainSuffix(leftSegment.suffix, rightSegment.suffix, settings)
    if (suffixDiff !== 0) return suffixDiff
    if (leftSegment.index !== rightSegment.index) return leftSegment.index - rightSegment.index
  }
  const sameNameLifecycleDiff = compareSameNameLifecycleOrder(left, right)
  if (sameNameLifecycleDiff !== 0) return sameNameLifecycleDiff
  return compareReportRows(left, right)
}

export function getJointChainRows(
  rows: WeldRow[],
  targetRow: WeldInput,
  settings: SystemIndexSettings = loadSystemIndexSettings(),
) {
  const chain = resolveJointChainMembers(rows, targetRow, settings)
  if (chain.ambiguity) throw new Error(chain.ambiguity)
  return chain.members.sort((left, right) => compareJointChainRows(left, right, settings))
}

/** A name-keyed PSTO exception covers every matching row, including duplicate primaries. */
export function filterJointChainMembers<Row extends WeldInput>(
  rows: readonly Row[],
  targetRow: WeldInput,
  settings: SystemIndexSettings,
) {
  const targetIdentity = getJointChainIdentity(targetRow, settings)
  if (!targetIdentity) return []
  return rows.filter((row) => {
    const identity = getJointChainIdentity(row, settings)
    return identity &&
      identity.project === targetIdentity.project &&
      identity.subtitle === targetIdentity.subtitle &&
      identity.line === targetIdentity.line &&
      identity.baseJoint === targetIdentity.baseJoint
  })
}

export function resolveJointChainMembers<Row extends WeldInput>(
  rows: readonly Row[], targetRow: WeldInput, settings: SystemIndexSettings,
) {
  const candidates = filterJointChainMembers(rows, targetRow, settings)
  const base = parseJointChainName(String(targetRow.joint ?? ''), settings).base
  const rootKey = normalizeJointChainPart(base)
  // Only prior unofficial versions and real continuations share a lifecycle.
  // Two official primary rows alone carry no evidence of a shared history.
  const officialRoots = candidates.filter(row =>
    normalizeJointChainPart(row.joint) === rootKey && !isUnofficialJoint(row))
  if (officialRoots.length <= 1) return { members: candidates, ambiguity: '', namesakeReason: '' }
  const namesakeReason = `На линии несколько официальных базовых стыков ${base}. Действие для всей цепочки требует однозначного базового стыка.`
  const ambiguity = officialRoots.length !== candidates.length || candidates.some(row => row.pstoExceptionBasis)
    ? namesakeReason : ''
  return { members: candidates.filter(row => row.id === targetRow.id), ambiguity, namesakeReason }
}

export function getNamesakeCorrectionTargetReason(rows: readonly WeldInput[], target: WeldInput, settings: SystemIndexSettings) {
  const candidates = filterJointChainMembers(rows, target, settings).filter(row => row.id !== target.id)
  if (!candidates.length) return ''
  const root = parseJointChainName(String(target.joint ?? ''), settings).base
  const rootKey = normalizeJointChainPart(root)
  if (normalizeJointChainPart(target.joint) !== rootKey || candidates.some(row =>
    normalizeJointChainPart(row.joint) !== rootKey || isUnofficialJoint(row) || row.pstoExceptionBasis)) {
    return `По новым реквизитам уже есть история цепочки ${root}. Укажите свободный номер или другую линию.`
  }
  return ''
}

function compareSameNameLifecycleOrder(left: WeldRow, right: WeldRow) {
  if (normalizeJointChainPart(left.joint) !== normalizeJointChainPart(right.joint)) return 0
  const unofficialDiff = Number(!isUnofficialJoint(left)) - Number(!isUnofficialJoint(right))
  if (unofficialDiff !== 0) return unofficialDiff
  return compareWeldDates(left.weldDate, right.weldDate)
}

function compareWeldDates(left: unknown, right: unknown) {
  const leftDate = parseDateLikeToIso(left)
  const rightDate = parseDateLikeToIso(right)
  if (leftDate === rightDate) return 0
  if (!leftDate) return 1
  if (!rightDate) return -1
  return leftDate.localeCompare(rightDate)
}
