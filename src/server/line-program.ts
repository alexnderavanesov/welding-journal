import { createServerFn, RawStream } from '@tanstack/react-start'
import { isTConnectionType } from '@/lib/connection-type'
import { asSupportLineProgram } from '@/lib/line-program'
import { packProgramRows } from '@/lib/line-program-row-payload'
import { createProgramRowsStream, PROGRAM_ROWS_PROTOCOL } from '@/lib/line-program-row-stream'
import { requireIdentity } from './access-context'
import { redactOperationResult } from './access-response'
import { and, asc, count, eq, ilike, or, sql } from 'drizzle-orm'
import { requireDb } from '@/db'
import { appSettings, derivedCalculationState, duplicateControls, preHeatTreatmentControls, pstoRepeatCycles, dispatcherAcceptedWarnings, linePrograms, weldJoints, type LineProgram } from '@/db/schema'
import type { WeldRow } from '@/lib/dispatcher-types'
import { calculateLineProgram, getLineProgramOfficialStamps } from '@/lib/line-program-calculation'
import { compactLineProgramDemand, summarizeLineProgram, isProgramControlComplete } from '@/lib/line-program-overview'
import { projectProgramExcess, getProgramRemovalHints } from '@/lib/line-program-excess'
import { programExcessEntries } from '@/lib/line-program-workspace'
export { compactLineProgramDemand } from '@/lib/line-program-overview'
import { getLineProgramConfigurationIssue, getLineProgramIdentityKey, hasLineProgramIdentityChanges, normalizeLineProgramSaveRequest, type LineProgramSaveRequest, type LineProgramListRequest, type LineProgramRecord, type LineProgramIdentity } from '@/lib/line-program'
import { buildNumberArrayMatch, buildTextArrayMatch } from '@/server/weld-request-utils'
import { OFFICIAL_WELDER_STAMP_FIELD_KEYS } from '@/lib/report-common-config'
import { attachDuplicateControlRelations } from '@/server/duplicate-control-relations'
import { attachHeatTreatmentControlRelations } from '@/server/heat-treatment-control-relations'
import { lockWeldLineMemberships } from '@/server/weld-line-membership-lock'
import { getDispatcherDirtyScopes, markDispatcherTaskIndexDirty } from '@/server/dispatcher-task-index-dirty'
import { assertSecurityScope } from '@/server/security-functions'
import { WELD_TABLE_SELECT } from '@/server/weld-server-shared'
import type { SystemDocumentSequenceTransaction } from '@/server/system-document-sequences'
import { loadLineProgramsForIdentities } from '@/server/line-program-registry'
import { assertWeldImportRowLimit } from '@/lib/weld-import-limits'
import { getNextTimestampVersion } from '@/server/timestamp-version'
import { normalizeControlProcessSettings } from '@/lib/control-process-settings'
import { PROJECT_SETTING_KEYS } from '@/lib/project-settings-remote'
import { lineProgramWeldWhere, renameLineProgramDecisions } from '@/server/line-program-rename'
import { renameLineWeldingJournal } from './line-welding-journal-membership'
import { refreshSystemDocumentIdentityMetadata } from '@/server/system-document-identity-metadata'
import { loadLineProgramWelderNames } from './line-program-welder-names'
import { buildLineProgramDisplay } from '@/lib/line-program-display'
import { applyGeneratedDocumentFields, loadGeneratedDocumentAssignments } from './generated-document-row-fields'
import { loadProgramApprovals } from './program-approval-lifecycle'
import { attachProgramRepairRequirements } from '@/lib/line-program-repair-requirements'
import { attachProgramChainStates } from './line-program-chain-state'
import { normalizeSystemIndexSettings } from '@/lib/system-index-settings'
import { explainLineProgram, PROGRAM_EXPLANATION_LISTS, type ProgramExplanationList } from '@/lib/line-program-explanation'
import { partitionLineProgramBatches } from './line-program-batches'
import { getOrComputeDerivedCalculation } from './derived-calculation-cache'
import { readLineProgramOverviewCache, writeLineProgramOverviewCache, type CachedLineProgramOverview } from './line-program-overview-cache'
import { buildDerivedCalculationCacheKey } from '@/lib/derived-calculation-cache-key'
import { supportConnectionTypeWhere } from './connection-type-sql'
export { lineProgramWeldWhere } from '@/server/line-program-rename'

// Full journal records are fetched only for one opened line or locked mutation targets.
const LINE_PROGRAM_CALCULATION_COLUMNS = {
  id: weldJoints.id, lineProgramId: weldJoints.lineProgramId,
  updatedAt: weldJoints.updatedAt,
  projectTitle: weldJoints.projectTitle, subtitleCode: weldJoints.subtitleCode, line: weldJoints.line, joint: weldJoints.joint,
  weldDate: weldJoints.weldDate, connectionType: weldJoints.connectionType, officiality: weldJoints.officiality,
  revisionActuality: weldJoints.revisionActuality, category: weldJoints.category, groupName: weldJoints.groupName,
  weldControlPercent: weldJoints.weldControlPercent, pvkControlPercent: weldJoints.pvkControlPercent,
  layeredControlAssigned: weldJoints.layeredControlAssigned,
  stamp1K: weldJoints.stamp1K, stamp1Z: weldJoints.stamp1Z,
  hasVik: weldJoints.hasVik, hasRk: weldJoints.hasRk, hasUzk: weldJoints.hasUzk, hasPvk: weldJoints.hasPvk,
  vikControlBasis: weldJoints.vikControlBasis, rkControlBasis: weldJoints.rkControlBasis, uzkControlBasis: weldJoints.uzkControlBasis, pvkControlBasis: weldJoints.pvkControlBasis,
  vikResult: weldJoints.vikResult, rkResult: weldJoints.rkResult, uzkResult: weldJoints.uzkResult, pvkResult: weldJoints.pvkResult,
  preHeatTreatmentRequired: weldJoints.preHeatTreatmentRequired, pstoRequired: weldJoints.pstoRequired, pstoRequest: weldJoints.pstoRequest, pstoResult: weldJoints.pstoResult,
  pstoDate: weldJoints.pstoDate, tvmtResult: weldJoints.tvmtResult,
  pstoRequestDate: weldJoints.pstoRequestDate, heatTreatmentDiagram: weldJoints.heatTreatmentDiagram,
  tvmtRequest: weldJoints.tvmtRequest, tvmtRequestDate: weldJoints.tvmtRequestDate,
  tvmtConclusion: weldJoints.tvmtConclusion, tvmtConclusionDate: weldJoints.tvmtConclusionDate,
  hasTvmt: weldJoints.hasTvmt, vikRequest: weldJoints.vikRequest, vikRequestDate: weldJoints.vikRequestDate,
  vikConclusion: weldJoints.vikConclusion, vikConclusionDate: weldJoints.vikConclusionDate,
  vikDefectDescription: weldJoints.vikDefectDescription, lnkDefectDescription: weldJoints.lnkDefectDescription,
  uzkDefectDescription: weldJoints.uzkDefectDescription, pvkDefectDescription: weldJoints.pvkDefectDescription,
  rkExposureConfirmedDiameter: weldJoints.rkExposureConfirmedDiameter,
  rkRequest: weldJoints.rkRequest, rkRequestDate: weldJoints.rkRequestDate, rkConclusion: weldJoints.rkConclusion, rkConclusionDate: weldJoints.rkConclusionDate,
  uzkRequest: weldJoints.uzkRequest, uzkRequestDate: weldJoints.uzkRequestDate, uzkConclusion: weldJoints.uzkConclusion, uzkConclusionDate: weldJoints.uzkConclusionDate,
  pvkRequest: weldJoints.pvkRequest, pvkRequestDate: weldJoints.pvkRequestDate, pvkConclusion: weldJoints.pvkConclusion, pvkConclusionDate: weldJoints.pvkConclusionDate,
}

export function toLineProgramRecord(row: LineProgram): LineProgramRecord {
  return { id: row.id, projectTitle: row.projectTitle, subtitleCode: row.subtitleCode, line: row.line,
    category: row.category, groupName: row.groupName, weldControlPercent: row.weldControlPercent,
    pvkControlPercent: row.pvkControlPercent, configurationIssue: getLineProgramConfigurationIssue(row),
    supportUzkControlPercent: row.supportUzkControlPercent, supportPvkControlPercent: row.supportPvkControlPercent,
    version: row.updatedAt.toISOString() }
}
type LineProgramReadFamily = 'welds' | 'supports'
function lineProgramFamilyWhere(family: LineProgramReadFamily) {
  const support = supportConnectionTypeWhere(weldJoints.connectionType)
  return family === 'supports' ? support : sql`not (${support})`
}

// Structural writes and card previews retain full-line context by default.
// Display callers opt in before histories are loaded; their JS guard remains.
export async function loadLineProgramRows(db: Pick<SystemDocumentSequenceTransaction, 'select'>, line: LineProgramIdentity, family?: LineProgramReadFamily) {
  const rows = await db.select(LINE_PROGRAM_CALCULATION_COLUMNS).from(weldJoints)
    .where(and(lineProgramWeldWhere(line), family ? lineProgramFamilyWhere(family) : undefined)).orderBy(asc(weldJoints.id))
  // The heat-treatment hydrator already loads stable chain identities once.
  return attachDuplicateControlRelations(await attachHeatTreatmentControlRelations(rows as WeldRow[], db), db)
}
export async function loadProgramSystemIndexSettings(db: Pick<SystemDocumentSequenceTransaction, 'select'>) {
  const [stored] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PROJECT_SETTING_KEYS.systemIndex))
  let value: unknown
  try { value = stored ? JSON.parse(stored.value) : undefined } catch { value = undefined }
  return normalizeSystemIndexSettings(value)
}
/** Compact complete-line batches before reading the next working set. */
export async function loadLineProgramOverviews(db: Pick<SystemDocumentSequenceTransaction, 'select'>, programs: LineProgramRecord[]) {
  return mapLineProgramCalculations(db, programs, ({ line, rows, calculations }, { accepted, systemIndexSettings }) => ({
    ...line, searchStamps: [...new Set(rows.flatMap(getLineProgramOfficialStamps))],
    overview: summarizeLineProgram(rows, line, accepted, calculations, systemIndexSettings),
  }))
}

export const lineProgramIdentityJoin = sql`lower(btrim(coalesce(${weldJoints.projectTitle}, ''))) = lower(btrim(${linePrograms.projectTitle})) and lower(btrim(coalesce(${weldJoints.subtitleCode}, ''))) = lower(btrim(${linePrograms.subtitleCode})) and lower(btrim(coalesce(${weldJoints.line}, ''))) = lower(btrim(${linePrograms.line}))`
type ProgramCalculationBatch = Awaited<ReturnType<typeof loadLineProgramCalculationBatch>>

/** Shared bounded source for registry and printed reports. The caller projects
 * full calculations to compact output before the next SQL batch is materialized.
 * Callers use one repeatable-read snapshot for counts, facts and settings. */
export async function mapLineProgramCalculations<T>(
  db: Pick<SystemDocumentSequenceTransaction, 'select'>,
  programs: LineProgramRecord[],
  project: (item: ProgramCalculationBatch['calculations'][number], context: Pick<ProgramCalculationBatch, 'accepted' | 'systemIndexSettings'>) => T,
): Promise<T[]> {
  if (!programs.length) return []
  const counts = programs.length > 1 ? await db.select({ id: linePrograms.id, joints: count(weldJoints.id) })
    .from(weldJoints).innerJoin(linePrograms, lineProgramIdentityJoin)
    .where(buildNumberArrayMatch(linePrograms.id, programs.map(line => line.id))).groupBy(linePrograms.id) : []
  const batches = partitionLineProgramBatches(programs, new Map(counts.map(row => [row.id, row.joints])))
  const systemIndexSettings = await loadProgramSystemIndexSettings(db)
  const [stored] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, PROJECT_SETTING_KEYS.controlProcesses))
  let value: unknown
  try { value = stored ? JSON.parse(stored.value) : undefined } catch { value = undefined }
  const controlProcessSettings = normalizeControlProcessSettings(value)
  // Keep the per-batch rows out of this loop's async frame: only projections
  // survive while PostgreSQL parses/hydrates the next result set.
  const projectBatch = async (batch: LineProgramRecord[]) => {
    const loaded = await loadLineProgramCalculationBatch(db, batch, systemIndexSettings, controlProcessSettings)
    return loaded.calculations.map(item => project(item, loaded))
  }
  const result: T[] = []
  for (const batch of batches) for (const item of await projectBatch(batch)) result.push(item)
  return result
}

async function loadLineProgramCalculationBatch(
  db: Pick<SystemDocumentSequenceTransaction, 'select'>, programs: LineProgramRecord[],
  systemIndexSettings: Awaited<ReturnType<typeof loadProgramSystemIndexSettings>>,
  controlProcessSettings: ReturnType<typeof normalizeControlProcessSettings>,
) {
  const familyScopes = (['welds', 'supports'] as const).flatMap(family => {
    const ids = programs.filter(line => (line.family ?? 'welds') === family).map(line => line.id)
    return ids.length ? [and(buildNumberArrayMatch(linePrograms.id, ids), lineProgramFamilyWhere(family))] : []
  })
  const rows = await db.select(LINE_PROGRAM_CALCULATION_COLUMNS).from(weldJoints)
    .innerJoin(linePrograms, lineProgramIdentityJoin)
    .where(or(...familyScopes))
  const attached = await attachCalculationRelations(rows as WeldRow[], db, controlProcessSettings)
  const accepted = new Set((await loadProgramApprovals(db, attached.map(row => row.id), { includeEarlyCoil: true })).map(item => item.key))
  const groups = new Map<string, WeldRow[]>()
  for (const row of attached) {
    const key = getLineProgramIdentityKey(row)
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const calculations = programs.map(line => ({ line, rows: attachProgramRepairRequirements((groups.get(getLineProgramIdentityKey(line)) ?? []).filter(row => isTConnectionType(row.connectionType) === (line.family === 'supports')), accepted, systemIndexSettings) })).map(item => ({ ...item,
    calculations: item.line.configurationIssue || item.line.weldControlPercent == null || item.line.pvkControlPercent == null ? [] : calculateLineProgram(item.rows, item.line.weldControlPercent, item.line.pvkControlPercent, systemIndexSettings, accepted, item.line.family === 'supports') }))
  return { calculations, accepted, systemIndexSettings }
}

/** Summary removal hints need request/conclusion presence, loaded in batches, never per joint. */
async function attachCalculationRelations(rows: WeldRow[], db: Pick<SystemDocumentSequenceTransaction, 'select'>, settings: ReturnType<typeof normalizeControlProcessSettings>) {
  if (!rows.length) return rows
  await attachProgramChainStates(rows, db)
  const ids = rows.map(row => row.id)
  const pre = await db.select({ id: preHeatTreatmentControls.id, weldJointId: preHeatTreatmentControls.weldJointId, method: preHeatTreatmentControls.method, result: preHeatTreatmentControls.result, requestName: preHeatTreatmentControls.requestName, requestDate: preHeatTreatmentControls.requestDate, conclusionName: preHeatTreatmentControls.conclusionName, conclusionDate: preHeatTreatmentControls.conclusionDate, defectDescription: preHeatTreatmentControls.defectDescription, rkExposureConfirmedDiameter: preHeatTreatmentControls.rkExposureConfirmedDiameter }).from(preHeatTreatmentControls).where(buildNumberArrayMatch(preHeatTreatmentControls.weldJointId, ids))
  const duplicates = await db.select({ id: duplicateControls.id, weldJointId: duplicateControls.weldJointId, method: duplicateControls.method, result: duplicateControls.result, conclusion: duplicateControls.conclusion, conclusionDate: duplicateControls.conclusionDate, controlDate: duplicateControls.controlDate }).from(duplicateControls).where(buildNumberArrayMatch(duplicateControls.weldJointId, ids))
  const repeats = await db.select().from(pstoRepeatCycles).where(buildNumberArrayMatch(pstoRepeatCycles.weldJointId, ids))
  const byId = new Map(rows.map(row => { row.preHeatTreatmentMode = settings.preHeatTreatmentMode; return [row.id, row] as const }))
  for (const control of pre) { const row = byId.get(control.weldJointId); if (row) (row.preHeatTreatmentControls ??= []).push(control) }
  for (const control of duplicates) { const row = byId.get(control.weldJointId); if (row) (row.duplicateControls ??= []).push({ ...control, method: control.method as 'ВИК' | 'РК' | 'УЗК' | 'ПВК', result: control.result as 'годен' | 'ремонт' | 'вырез', conclusion: control.conclusion ?? '', conclusionDate: control.conclusionDate ?? '', controlDate: control.controlDate ?? '' }) }
  for (const cycle of repeats) { const row = byId.get(cycle.weldJointId); if (row) (row.pstoRepeatCycles ??= []).push(cycle) }
  return rows
}
export const findLineProgram = createServerFn({ method: 'GET' })
  .validator((data: LineProgramIdentity) => data)
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    const [line] = await requireDb().select().from(linePrograms).where(sql`
      lower(btrim(${linePrograms.projectTitle})) = ${String(data.projectTitle ?? '').trim().toLocaleLowerCase('ru')}
      and lower(btrim(${linePrograms.subtitleCode})) = ${String(data.subtitleCode ?? '').trim().toLocaleLowerCase('ru')}
      and lower(btrim(${linePrograms.line})) = ${String(data.line ?? '').trim().toLocaleLowerCase('ru')}`).limit(1)
    return line ? toLineProgramRecord(line) : null
  })

/** Compact section summary, cached separately from line details. No full journal payload or per-line RPC. */
export const getLineProgramSection = createServerFn({ method: 'GET' })
  .validator(normalizeProgramSectionRequest)
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    return loadLineProgramSection(data)
  })

export function normalizeProgramSectionRequest(data: LineProgramListRequest) {
  if (data?.tab != null && !['lines', 'full', 'percentage', 'supports'].includes(data.tab)) throw new Error('Неизвестная вкладка программы линий.')
  return { tab: data?.tab ?? 'lines', search: String(data?.search ?? '').trim().slice(0, 200).toLocaleLowerCase('ru') }
}

export const getLineProgramPage = createServerFn({ method: 'GET' })
  .validator((data: LineProgramListRequest) => {
    const page = data?.page ?? 0
    if (!Number.isSafeInteger(page) || page < 0) throw new Error('Некорректная страница программы линий.')
    return { ...normalizeProgramSectionRequest(data), page }
  })
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    return loadLineProgramPage(data)
  })

type ProgramSectionRequest = ReturnType<typeof normalizeProgramSectionRequest>

/** Search selects line identities, never the weld rows used in their calculation.
 * Match the same normalized identity as the complete-line loader (including
 * legacy joints without lineProgramId). Literal LIKE characters stay literal.
 */
async function findSectionLines(db: Pick<SystemDocumentSequenceTransaction, 'select'>, data: ProgramSectionRequest) {
  const search = `%${data.search.replace(/[\\%_]/g, '\\$&')}%`
  const stampLines = sql`(lower(btrim(${linePrograms.projectTitle})), lower(btrim(${linePrograms.subtitleCode})), lower(btrim(${linePrograms.line}))) in (
    select lower(btrim(coalesce(${weldJoints.projectTitle}, ''))), lower(btrim(coalesce(${weldJoints.subtitleCode}, ''))), lower(btrim(coalesce(${weldJoints.line}, '')))
    from ${weldJoints} where ${or(...OFFICIAL_WELDER_STAMP_FIELD_KEYS.map(key => ilike(weldJoints[key], search)))})`
  const searchWhere = data.search ? or(ilike(linePrograms.projectTitle, search), ilike(linePrograms.subtitleCode, search), ilike(linePrograms.line, search), stampLines) : undefined
  // Presence includes planned and historical supports, using the same identity
  // as calculation (legacy rows may have no lineProgramId). Filter before paging
  // and loading joint histories, not after computing every ordinary line.
  const supportWhere = data.tab === 'supports' ? sql`exists (
    select 1 from ${weldJoints} where ${lineProgramIdentityJoin}
    and ${supportConnectionTypeWhere(weldJoints.connectionType)})` : undefined
  const where = and(searchWhere, supportWhere)
  // Registry metadata is small; resolving configuration here preserves the same
  // distinction between unconfigured and genuinely zero-percent lines as the UI.
  const lines = await db.select().from(linePrograms).where(where)
    .orderBy(asc(linePrograms.projectTitle), asc(linePrograms.subtitleCode), asc(linePrograms.line), asc(linePrograms.id))
  if (data.tab === 'supports') return lines.map(toLineProgramRecord).map(asSupportLineProgram)
  return lines.map(toLineProgramRecord).filter(line => data.tab === 'lines' || !line.configurationIssue &&
    (data.tab === 'full' ? line.weldControlPercent === 100 : line.weldControlPercent != null && line.weldControlPercent < 100))
}

export async function loadLineProgramPage(data: ProgramSectionRequest & { page: number }) {
  return getOrComputeDerivedCalculation(buildDerivedCalculationCacheKey('line-program-page:v4', data),
    async () => {
      const { cacheEntries, ...result } = await requireDb().transaction(async db => {
        const { revision, floor } = await readProgramSnapshotRevision(db)
        const lines = await findSectionLines(db, data)
        const page = Math.min(data.page, Math.max(0, Math.ceil(lines.length / 30) - 1))
        const loaded = await loadCachedLineProgramOverviews(db, lines.slice(page * 30, (page + 1) * 30), revision, floor)
        return { ...loaded, total: lines.length, page, revision }
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
      await writeLineProgramOverviewCache(result.revision, cacheEntries)
      return result
    })
}

export async function loadLineProgramSection(data: ProgramSectionRequest) {
  // Shared across users until a fact, program, approval or setting changes.
  // The calculation retains one repeatable-read snapshot; mutations never use
  // this display cache for validation or for deciding the affected records.
  return getOrComputeDerivedCalculation(
    buildDerivedCalculationCacheKey('line-program-section:v5', data),
    async () => {
      const { cacheEntries, ...result } = await requireDb().transaction(async db => {
        const { revision, floor } = await readProgramSnapshotRevision(db)
        const loaded = await loadCachedLineProgramOverviews(db, await findSectionLines(db, data), revision, floor)
        return { ...loaded, revision }
      }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
      await writeLineProgramOverviewCache(result.revision, cacheEntries)
      return result
    },
  )
}

/** Readonly display path only. Save/approve and exported reports deliberately
 * keep using the uncached complete-line calculation for their own snapshot. */
async function loadCachedLineProgramOverviews(
  db: Pick<SystemDocumentSequenceTransaction, 'select'>, lines: LineProgramRecord[], revision: number, floor: number,
) {
  const cached = await readLineProgramOverviewCache(db, revision, lines, floor)
  const computed = await loadLineProgramOverviews(db, lines.filter(line => !cached.has(line.id)))
  const byId = new Map(computed.map(line => [line.id, line]))
  const cacheEntries: CachedLineProgramOverview[] = computed.map(line => ({
    identityKey: getLineProgramIdentityKey(line), lineId: line.id, version: line.version, family: line.family,
    overviewPayload: { overview: line.overview, searchStamps: line.searchStamps },
  }))
  const rows = lines.map(line => {
    const hit = cached.get(line.id)
    if (hit) return { ...line, overview: hit.overviewPayload.overview, searchStamps: hit.overviewPayload.searchStamps }
    const value = byId.get(line.id)
    if (!value) throw new Error('Не удалось рассчитать выбранную линию. Повторите загрузку.')
    return value
  })
  return { rows, cacheEntries }
}

// Read inside the same repeatable-read transaction as the facts, not from the
// earlier cache lookup. A late full summary must not replace a newer page.
async function readProgramSnapshotRevision(db: Pick<SystemDocumentSequenceTransaction, 'select'>) {
  const [state] = await db.select({
    revision: derivedCalculationState.sourceRevision,
    tracked: derivedCalculationState.lineOverviewTrackedRevision,
    floor: derivedCalculationState.lineOverviewFloor,
  }).from(derivedCalculationState).where(eq(derivedCalculationState.id, 1))
  if (!state) throw new Error('Не удалось определить версию расчёта. Повторите загрузку.')
  return { revision: state.revision, floor: state.revision === state.tracked ? state.floor : state.revision }
}

/** One preview request, batched identities; never initializes or changes a program. */
export const getLineProgramsForImport = createServerFn({ method: 'POST' })
  .validator((data: { identities: LineProgramIdentity[] }) => {
    if (!Array.isArray(data?.identities)) throw new Error('Не переданы линии импорта.')
    assertWeldImportRowLimit(data.identities.length)
    return data
  })
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    const programs = await loadLineProgramsForIdentities(requireDb(), data.identities)
    return [...programs.values()].map(({ projectTitle, subtitleCode, line, category, groupName, weldControlPercent }) => ({
      projectTitle, subtitleCode, line, category, groupName, weldControlPercent,
    }))
  })

export const getLineProgramCalculation = createServerFn({ method: 'GET' })
  .validator((data: { id: number; family?: 'supports' }) => normalizeProgramDetailRequest(data))
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    return requireDb().transaction(async (tx) => {
    const [storedLine] = await tx.select().from(linePrograms).where(eq(linePrograms.id, data.id)).limit(1)
    if (!storedLine) throw new Error('Линия больше не существует.')
    const line = data.family === 'supports' ? asSupportLineProgram(toLineProgramRecord(storedLine)) : toLineProgramRecord(storedLine)
    const issue = line.configurationIssue
    if (issue || line.weldControlPercent == null || line.pvkControlPercent == null) return { line, stamps: [], stampRows: [], unassigned: null, summary: null, issue }
    const loadedRows = (await loadLineProgramRows(tx, line, line.family ?? 'welds')).filter(row => isTConnectionType(row.connectionType) === (line.family === 'supports'))
    const settings = await loadProgramSystemIndexSettings(tx)
    const accepted = await loadProgramApprovals(tx, loadedRows.map(row => row.id))
    const approvedKeys = new Set(accepted.map(warning => warning.key))
    const rows = attachProgramRepairRequirements(loadedRows, approvedKeys, settings)
    const calculations = calculateLineProgram(rows, line.weldControlPercent, line.pvkControlPercent, settings, approvedKeys, line.family === 'supports')
    const goodIds = new Set(rows.filter(row => isProgramControlComplete(row)).map(row => row.id))
    const displayedCalculations = projectProgramExcess(line.id, rows, calculations, approvedKeys)
    const display = buildLineProgramDisplay(rows, displayedCalculations, line.weldControlPercent, line.pvkControlPercent, getProgramRemovalHints(line.id, rows, calculations, approvedKeys), line.family === 'supports')
    const welderNames = await loadLineProgramWelderNames(tx, display.stampRows.map(group => group.stamp))
    const stamps = displayedCalculations.map((stamp) => ({
      scope: stamp.scope ?? 'stamp', stamp: stamp.stamp, count: stamp.rowIds.length, rejected: stamp.rejectedRowIds.length,
      welderName: welderNames.get(stamp.stamp.trim().toUpperCase()) ?? '',
      good: stamp.rowIds.filter(id => goodIds.has(id)).length,
      fullControlRequired: stamp.fullControlRequired,
      common: compactLineProgramDemand(stamp.common), pvk: compactLineProgramDemand(stamp.pvk),
    }))
    return { line, stamps, ...display, stampRows: display.stampRows.map(stamp => ({ ...stamp, welderName: welderNames.get(stamp.stamp.trim().toUpperCase()) ?? '' })), issue: null }
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  })

export function normalizeProgramDetailRequest(data: { id: number; family?: 'supports' }) {
  if (!Number.isSafeInteger(data?.id) || data.id <= 0 || data.family !== undefined && data.family !== 'supports') throw new Error('Некорректный запрос программы линии.')
  return { id: data.id, ...(data.family ? { family: data.family } : {}) }
}

export const getLineProgramJointPage = createServerFn({ method: 'GET' })
  .validator((data: { id: number; family?: 'supports'; transport?: typeof PROGRAM_ROWS_PROTOCOL }) => {
    const request = normalizeProgramDetailRequest(data)
    if (data.transport !== undefined && data.transport !== PROGRAM_ROWS_PROTOCOL) throw new Error('Неизвестный формат состава линии. Обновите страницу.')
    return { ...request, ...(data.transport ? { transport: data.transport } : {}) }
  })
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    const payload = await requireDb().transaction(async (db) => {
    const [line] = await db.select().from(linePrograms).where(eq(linePrograms.id, data.id)).limit(1)
    if (!line) throw new Error('Линия больше не существует.')
    const rows = await db.select(WELD_TABLE_SELECT).from(weldJoints)
      .where(and(lineProgramWeldWhere(line), lineProgramFamilyWhere(data.family ?? 'welds'))).orderBy(asc(weldJoints.id))
    const attached = await attachDuplicateControlRelations(await attachHeatTreatmentControlRelations(rows.filter(row => isTConnectionType(row.connectionType) === (data.family === 'supports')) as WeldRow[], db), db)
    const approvals = await loadProgramApprovals(db, attached.map(row => row.id))
    // One bounded document-metadata query for the opened line, never one query per joint.
    const withRequirements = attachProgramRepairRequirements(attached, new Set(approvals.map(item => item.key)), await loadProgramSystemIndexSettings(db))
    const detailed = applyGeneratedDocumentFields(withRequirements, await loadGeneratedDocumentAssignments(attached, db))
    return { total: detailed.length, ...packProgramRows(detailed), approvals, approvedKeys: approvals.map(row => row.key) }
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
    // An already open older client still expects the original shape. Its
    // response continues through the global field-redaction middleware.
    if (!data.transport) return payload
    // Raw streams are opaque to the global result middleware. Apply the same
    // field policy to the entire packed snapshot before creating any stream,
    // after the transaction has released its database connection.
    const readable = redactOperationResult(await requireIdentity(), 'line-program.ts', 'getLineProgramJointPage', payload)
    return { protocol: PROGRAM_ROWS_PROTOCOL, stream: new RawStream(createProgramRowsStream(readable)) } as const
  })

/** Detail is loaded only when requested and transfers at most 50 explanatory rows. */
export const getLineProgramExplanation = createServerFn({ method: 'GET' })
  .validator((data: { id: number; family?: 'supports'; stamp?: string; kind: 'common' | 'pvk'; list: ProgramExplanationList; page: number }) => {
    normalizeProgramDetailRequest(data)
    if (!Number.isSafeInteger(data.id) || data.id <= 0 || !['common', 'pvk'].includes(data.kind) || !Object.hasOwn(PROGRAM_EXPLANATION_LISTS, data.list) || !Number.isSafeInteger(data.page) || data.page < 0) throw new Error('Некорректный запрос состава расчёта.')
    return { ...data, stamp: data.stamp?.trim().slice(0, 100) }
  })
  .handler(async ({ data }) => {
    await assertSecurityScope('entry')
    return requireDb().transaction(async tx => {
      const [storedLine] = await tx.select().from(linePrograms).where(eq(linePrograms.id, data.id)).limit(1)
      if (!storedLine) throw new Error('Обновите программу линии: расчёт недоступен.')
      const line = data.family === 'supports' ? asSupportLineProgram(toLineProgramRecord(storedLine)) : toLineProgramRecord(storedLine)
      if (line.configurationIssue || line.weldControlPercent == null || line.pvkControlPercent == null) throw new Error('Обновите программу линии: расчёт недоступен.')
      const rows = (await loadLineProgramRows(tx, line, data.family ?? 'welds')).filter(row => isTConnectionType(row.connectionType) === (data.family === 'supports'))
      const approved = new Set((await loadProgramApprovals(tx, rows.map(row => row.id))).map(item => item.key))
      return explainLineProgram(rows, line.weldControlPercent, line.pvkControlPercent, { ...data, support: data.family === 'supports', lineId: line.id, approved, settings: await loadProgramSystemIndexSettings(tx) })
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  })

export const saveLineProgram = createServerFn({ method: 'POST' })
  .validator(normalizeLineProgramSaveRequest)
  .handler(async ({ data }) => {
    await assertSecurityScope('edit')
    return requireDb().transaction((tx) => saveLineProgramInTransaction(tx, data))
  })

/** Whole-line edit: no result/state revalidation or document regeneration as no joint is moved alone. */
export async function saveLineProgramInTransaction(tx: SystemDocumentSequenceTransaction, input: LineProgramSaveRequest) {
  const data = normalizeLineProgramSaveRequest(input)
  const [snapshot] = data.id ? await tx.select().from(linePrograms).where(eq(linePrograms.id, data.id)).limit(1) : []
  // Read the source before taking locks, then recheck its version under lock. Always lock
  // both memberships in the shared order used by imports, joint moves and PSTO operations.
  await lockWeldLineMemberships(tx, snapshot ? [snapshot, data] : [data])
  let updatedAt = new Date()
  let previous: LineProgram | undefined
  if (data.id) {
    const [locked] = await tx.select().from(linePrograms).where(eq(linePrograms.id, data.id)).for('update')
    previous = locked
    if (!previous || previous.updatedAt.toISOString() !== data.version) throw new Error('Программа линии изменена другим пользователем. Обновите её.')
    updatedAt = getNextTimestampVersion(previous.updatedAt)
  }
  const target = (await loadLineProgramsForIdentities(tx, [data])).get(getLineProgramIdentityKey(data))
  if (target && target.id !== data.id) throw new Error('Линия с таким проектом, шифром и названием уже существует. Объединение линий здесь недоступно.')
  const renamed = previous && hasLineProgramIdentityChanges(previous, data)
  if (previous && getLineProgramIdentityKey(previous) !== getLineProgramIdentityKey(data)) {
    const occupied = await tx.select({ id: weldJoints.id }).from(weldJoints).where(lineProgramWeldWhere(data)).limit(1)
    if (occupied.length) throw new Error('На целевой линии уже есть стыки. Выберите свободную связку проекта, шифра и линии.')
  }
  if (previous) {
    const inconsistent = await tx.select({ id: weldJoints.id }).from(weldJoints).where(sql`
      (${weldJoints.lineProgramId} = ${previous.id} and not (${lineProgramWeldWhere(previous)})) or
      ((${lineProgramWeldWhere(previous)}) and ${weldJoints.lineProgramId} <> ${previous.id})`).limit(1)
    if (inconsistent.length) throw new Error('Связь стыков с программой линии противоречит их названиям. Сначала исправьте данные линии.')
  }
  const source = previous ?? data
  if (previous && renamed) await renameLineWeldingJournal(tx, previous, data)
  // Lock narrowly, in ID order, before touching decisions; no full journal records are loaded.
  await tx.execute(sql`select ${weldJoints.id} from ${weldJoints} where ${lineProgramWeldWhere(source)} order by ${weldJoints.id} for update`)
  const values = { projectTitle: data.projectTitle, subtitleCode: data.subtitleCode, line: data.line,
    category: data.category, groupName: data.groupName, weldControlPercent: data.weldControlPercent,
    pvkControlPercent: data.pvkControlPercent,
    supportUzkControlPercent: data.supportUzkControlPercent === undefined ? previous?.supportUzkControlPercent ?? null : data.supportUzkControlPercent,
    supportPvkControlPercent: data.supportPvkControlPercent === undefined ? previous?.supportPvkControlPercent ?? null : data.supportPvkControlPercent,
    configurationIssue: getLineProgramConfigurationIssue(data), updatedAt }
  const [saved] = data.id ? await tx.update(linePrograms).set(values).where(eq(linePrograms.id, data.id)).returning() :
    await tx.insert(linePrograms).values(values).returning()
  await tx.update(weldJoints).set({ projectTitle: saved.projectTitle, subtitleCode: saved.subtitleCode, line: saved.line,
    lineProgramId: saved.id, category: saved.category, groupName: saved.groupName,
    weldControlPercent: saved.weldControlPercent, pvkControlPercent: saved.pvkControlPercent, hasVik: 'да',
    ...(renamed ? { weldingUpdatedAt: new Date() } : {}),
    updatedAt: sql`greatest(clock_timestamp(), ${weldJoints.updatedAt} + interval '1 millisecond')` })
    .where(lineProgramWeldWhere(source))
  if (previous && renamed) {
    // Match weld saves: system-document locks precede dispatcher locks.
    await refreshSystemDocumentIdentityMetadata(tx, saved.id)
    await renameLineProgramDecisions(tx, previous, data)
  }
  await markDispatcherTaskIndexDirty(tx, { scopes: getDispatcherDirtyScopes(previous ? [previous, saved] : [saved], new Map()) })
  return toLineProgramRecord(saved)
}
