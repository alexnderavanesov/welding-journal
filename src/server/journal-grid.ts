import { projectClosureRow, selectClosurePositions } from './work-closure-query'
import { getReportTaskPublicationCacheIdentity } from './report-task-publication-cache-key'
import { journalControlValueSql } from './journal-display-sql'
import { createJournalCountCache } from './journal-count-cache'
import { readCacheSnapshotCoalesced } from './derived-calculation-cache'
import { DERIVED_CALCULATION_REVISION_FLOOR } from '@/lib/derived-calculation-cache-version'
import { createHash, randomUUID } from 'node:crypto'
import { createJournalSnapshotCache } from './journal-snapshot-cache'
import type { JournalSelectionCountRequest, JournalSelectionCountResult } from '@/lib/journal-selection-counts'
import type { JournalSelectionSummary } from '@/lib/journal-selection-summary'
import { and, Column, count, eq, getTableColumns, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { readJournalSummaryProjection } from './journal-summary-hydration'
import { alias } from 'drizzle-orm/pg-core'
import { requireDb } from '@/db'
import { derivedCalculationState, dispatcherTaskIndexState, weldJoints, weldJointProgramStates } from '@/db/schema'
import { FIELD_BY_KEY, isVirtualWeldField, type WeldFieldKey } from '@/lib/weld-fields'
import { type JournalGridRequest, type JournalGridQuery, type JournalGridResult, type JournalGridRow, type JournalRevision, isJournalRevision, journalReport } from '@/lib/journal-server-grid'
import { LNK_METHODS } from '@/lib/report-config'
import { buildPstoCurrentReportValueSql } from './psto-report-current-values'
import { attachHeatTreatmentControlRelationsInPlace } from './heat-treatment-control-relations'
import { createWeldGroupSummarizer } from '@/lib/weld-group-summary'
import type { WeldRow } from '@/lib/dispatcher-types'
import { readDispatcherTaskStateContext } from './dispatcher-task-state-context'
import { parseRepeatedJointName } from '@/lib/joint-chain'
import { calculateWdi, isSystemWdiMode } from '@/lib/wdi'
import { journalNumericValue } from '@/lib/welding-journal-grid-state'
import { splitReportQuickSearch } from '@/lib/report-quick-search'
import { prepareJournalPageRows, prepareJournalSummaryRowsInPlace } from '@/lib/use-report-rows'
import { assertSecurityScope } from './security-functions'
import { ensureDispatcherTaskIndexFresh, isDispatcherTaskIndexFresh, readDispatcherPublicationStatus } from './dispatcher-task-index'
import { buildCalculatedReportValueSql } from './report-calculated-values-sql'
import { applyCurrentSystemWdi, filterKeys, getWeldColumn, loadServerOtherSettings, WELD_TABLE_SELECT } from './weld-server-shared'
import { attachDuplicateControlsToPage, attachReportPageMetadata, buildServerReportRows, buildReportQueryWhere, getReportOrderBy, normalizeWeldPageRequest } from './weld-read'
import { compactWeldRowsForTransport, buildNumberArrayMatch } from './weld-request-utils'
import { loadProgramSystemIndexSettings } from './line-program'
import { journalNaturalPageIds, journalOrderedPageIds } from './journal-natural-page'

const changed = () => new Error('Данные журнала изменились. Обновите таблицу и повторите действие.')
type JournalReadDb = Pick<ReturnType<typeof requireDb>, 'select' | 'execute'>
export function normalizeJournalGridRequest(input: JournalGridRequest): JournalGridRequest {
  journalReport(input?.report)
  if (!input || !Array.isArray(input.groupBy) || !Array.isArray(input.route)
    || input.route.length > input.groupBy.length || input.route.some(value => typeof value !== 'string')
    || new Set(input.groupBy).size !== input.groupBy.length
    || input.groupBy.some(key => !FIELD_BY_KEY.has(key) || isVirtualWeldField(FIELD_BY_KEY.get(key)!))
    || !Number.isSafeInteger(input.start) || !Number.isSafeInteger(input.end) || input.start < 0
    || input.end <= input.start || input.end - input.start > 1000
    || input.revision !== undefined && !isJournalRevision(input.revision)) {
    throw new Error('Некорректная выборка сварочного журнала.')
  }
  const filters = normalizeWeldPageRequest({ columnFilters: input.columnFilters, sort: input.sort ?? undefined })
  return { ...input, columnFilters: filters.columnFilters, sort: filters.sort, groupBy: [...input.groupBy], route: [...input.route] }
}
export async function journalRevision(columnFilters: Record<string, string> = {}, publicationField?: string, database?: JournalReadDb) {
  const [row] = await (database ?? requireDb()).select({ revision: derivedCalculationState.sourceRevision }).from(derivedCalculationState).where(eq(derivedCalculationState.id, 1))
  let revision = Number(row?.revision ?? 0)
  // The first summary read initializes the shared cache generation. Do that
  // before pinning journal rows, or a cold database invalidates its own first
  // block when the asynchronous summary arrives. Warm reads stay read-only.
  if (revision < DERIVED_CALCULATION_REVISION_FLOOR) {
    // Snapshot reads are read-only; their caller initializes the generation
    // before entering the transaction, never on another pooled connection.
    if (database) throw changed()
    revision = (await readCacheSnapshotCoalesced('journal-grid:revision')).sourceRevision
  }
  const publication = await getReportTaskPublicationCacheIdentity(columnFilters, publicationField, database)
  return publication.taskPublication
    ? createHash('sha256').update(JSON.stringify([revision, publication])).digest('hex') : revision
}
export async function assertJournalRevision(revision: JournalRevision, columnFilters: Record<string, string> = {}, publicationField?: string, database?: JournalReadDb) {
  if (await journalRevision(columnFilters, publicationField, database) !== revision) throw changed()
}
export type JournalReadIdentity = {
  request: JournalGridRequest
  revision: JournalRevision
  publicationField?: string
  dispatcher: Pick<Awaited<ReturnType<typeof ensureDispatcherTaskIndexFresh>>, 'computedRevision' | 'computedAt'>
}
export type JournalReadContext = JournalReadIdentity & {
  dispatcher: Awaited<ReturnType<typeof ensureDispatcherTaskIndexFresh>>
  db?: JournalReadDb
  settings: Awaited<ReturnType<typeof loadServerOtherSettings>>
  systemSettings: Awaited<ReturnType<typeof loadProgramSystemIndexSettings>>
  base: SQL
  where: SQL
}
// Cached value lists need the same access/freshness barriers as grid rows, but
// do not use row-query settings or SQL predicates.
export function journalReadIdentity(input: JournalGridRequest, publicationField?: string) {
  return readIdentity(input, publicationField, () => readDispatcherPublicationStatus(true))
}

async function readIdentity<T extends NonNullable<Parameters<typeof isDispatcherTaskIndexFresh>[0]>>(
  input: JournalGridRequest, publicationField: string | undefined, dispatcherRead: () => Promise<T>,
) {
  await assertSecurityScope('entry')
  const request = normalizeJournalGridRequest(input)
  // Reject an already stale selection before any potentially expensive index refresh.
  if (request.revision !== undefined) await assertJournalRevision(request.revision, request.columnFilters, publicationField)
  const dispatcher = await dispatcherRead()
  if (!isDispatcherTaskIndexFresh(dispatcher)) throw changed()
  const revision = await journalRevision(request.columnFilters, publicationField)
  if (request.revision !== undefined && request.revision !== revision) throw changed()
  return { request, revision, publicationField, dispatcher }
}
async function journalQuerySettings(request: JournalGridRequest, db: JournalReadDb) {
  const [settings, systemSettings] = await Promise.all([loadServerOtherSettings(db), loadProgramSystemIndexSettings(db)])
  const base = buildReportQueryWhere(journalReport(request.report), splitReportQuickSearch(request.columnFilters), settings)
  return { settings, systemSettings, base }
}

export async function journalReadContext(input: JournalGridRequest, publicationField?: string): Promise<JournalReadContext> {
  const identity = await readIdentity(input, publicationField, ensureDispatcherTaskIndexFresh)
  const context = { ...identity, ...await journalQuerySettings(identity.request, requireDb()) }
  return { ...context, where: journalRouteWhere(context, identity.request.route) }
}
export async function assertJournalContextRevision(context: JournalReadIdentity, database?: JournalReadDb) {
  await assertJournalRevision(context.revision, context.request.columnFilters, context.publicationField, database)
}
type ValueContext = Pick<JournalReadContext, 'settings' | 'request' | 'base'>
export function journalValueSql(key: WeldFieldKey, context: Pick<JournalReadContext, 'settings'> & Partial<Pick<JournalReadContext, 'request'>>): SQLWrapper {
  const report = journalReport(context.request?.report)
  // Current PSTO cycle values take precedence over primary-cycle journal labels.
  return (report === 'heatTreatment' ? buildPstoCurrentReportValueSql(key) : undefined)
    ?? journalControlValueSql(key) ?? buildCalculatedReportValueSql(report, key, context.settings) ?? getWeldColumn(key) ?? sql`null`
}
export function journalGroupSql(key: WeldFieldKey, context: Pick<JournalReadContext, 'settings'> & Partial<Pick<JournalReadContext, 'request'>>): SQL {
  const value = journalValueSql(key, context)
  return FIELD_BY_KEY.get(key)?.kind === 'number' ? sql`coalesce((${value})::double precision::text, '')` : sql`coalesce(${value}::text, '')`
}
export function journalGroupOrder(field: WeldFieldKey, context: JournalReadContext, value: SQLWrapper = journalGroupSql(field, context)) {
  const orderValue = FIELD_BY_KEY.get(field)?.kind === 'number' ? sql`nullif(${value}, '')::double precision` : value
  return context.request.sort?.fieldKey === field && context.request.sort.direction === 'desc'
    ? sql`${orderValue} desc nulls last` : sql`${orderValue} asc nulls last`
}
export function journalRouteWhere(context: ValueContext, route: string[]) {
  return and(context.base, ...route.map((key, index) => journalGroupKeysWhere(context.request.groupBy[index], [key], context)))!
}

/** Text group keys preserve raw spelling. Compare the stored value directly
 * so existing text indexes remain usable; only the empty group includes NULL.
 * Numeric/display/current-cycle expressions keep their exact prior predicate. */
export function journalGroupKeysWhere(field: WeldFieldKey, keys: string[], context: ValueContext): SQL {
  const value = journalValueSql(field, context)
  if (value instanceof Column && value.columnType === 'PgText') {
    const matches = sql`${value} = any(${sql.param(keys)}::text[])`
    return keys.includes('') ? sql`(${matches} or ${value} is null)` : matches
  }
  return sql`${journalGroupSql(field, context)} = any(${sql.param(keys)}::text[])`
}

// Only small group pages are retained. Full cards and the full matching set never
// enter this cache. Every hit still checks the database revision and access.
const groupPages = new Map<string, Promise<JournalGridResult>>()
const groupSummaries = new Map<string, Promise<Map<string, import('@/lib/journal-server-grid').JournalGroup['summary']>>>()
const journalCounts = createJournalCountCache()
function journalCountKey(request: Pick<JournalGridRequest, 'report' | 'columnFilters' | 'groupBy' | 'route'>, revision: JournalRevision) {
  return createHash('sha256').update(JSON.stringify([revision, journalReport(request.report),
    Object.entries(request.columnFilters).sort(([a], [b]) => a.localeCompare(b)), request.groupBy, request.route])).digest('hex')
}
/** Reuse a count already read with the page's snapshot. Invoked INSIDE the
 * derived-summary computation, after its cache captures a revision: the live
 * check prevents an old count being published under a newer cache revision.
 * Legacy top-level filters have a different contract and use their normal SQL. */
export async function peekJournalReportCount(data: ReturnType<typeof normalizeWeldPageRequest>, revision?: JournalRevision) {
  if (revision === undefined || data.controlMethod || filterKeys.some(key => Boolean(data[key]))) return undefined
  const columnFilters = { ...data.columnFilters }
  delete columnFilters.search
  if (data.search?.trim()) columnFilters.search = data.search.trim()
  const pending = journalCounts.peek(journalCountKey({ report: data.report, columnFilters, groupBy: [], route: [] }, revision))
  if (!pending) return undefined
  await assertJournalRevision(revision, columnFilters)
  return pending
}
export async function readJournalGridBlocks(input: import('@/lib/journal-server-grid').JournalGridBlocksRequest, signal?: AbortSignal): Promise<JournalGridResult[]> {
  signal?.throwIfAborted()
  // A transport batch, not a limit on the table or an operator's operation.
  // Larger client caches are split into batches pinned to the first revision.
  if (!input || !Array.isArray(input.blocks) || !input.blocks.length || input.blocks.length > 32) {
    throw new Error('Некорректный набор блоков журнала.')
  }
  const { blocks, ...query } = input
  const requests = blocks.map(block => normalizeJournalGridRequest({ ...query, route: block?.route, start: block?.start, end: block?.end }))
  await assertSecurityScope('entry')
  const first = requests[0]
  // Initialize a cold generation before the read-only transaction. Pinned
  // requests can reject an obsolete view before any dispatcher preparation.
  const currentRevision = await journalRevision(first.columnFilters)
  if (first.revision !== undefined && first.revision !== currentRevision) throw changed()

  const readSnapshot = async () => {
    signal?.throwIfAborted()
    const prepared = await ensureDispatcherTaskIndexFresh()
    return requireDb().transaction(async db => {
      const revision = await journalRevision(first.columnFilters, undefined, db)
      if (first.revision !== undefined && first.revision !== revision) throw changed()
      const [dispatcher] = await db.select().from(dispatcherTaskIndexState).where(eq(dispatcherTaskIndexState.id, 1))
      if (!isDispatcherTaskIndexFresh(dispatcher, prepared)) return null
      // An unpinned replacement may use any committed, coherent revision.
      // Settings, dispatcher, root and viewport all belong to this transaction.
      const settings = await journalQuerySettings(first, db)
      const results: JournalGridResult[] = []
      for (const request of requests) {
        signal?.throwIfAborted()
        const context = { ...settings, request, revision, dispatcher, db }
        results.push(await readJournalPage({ ...context, where: journalRouteWhere(context, request.route) }))
      }
      signal?.throwIfAborted()
      return results
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
  }

  const result = await readSnapshot()
  if (result) return result
  // A concurrent save may have dirtied the dispatcher after it was prepared.
  // Reprepare once for a fresh batch. Keep pinned reads strictly versioned.
  if (first.revision === undefined) {
    const next = await readSnapshot()
    if (next) return next
  }
  throw changed()
}
export async function readJournalGrid(input: JournalGridRequest): Promise<JournalGridResult> {
  const context = await journalReadContext(input)
  const { request, revision } = context
  const key = createHash('sha256').update(JSON.stringify([revision, request])).digest('hex')
  // Count, cards and relations must share one snapshot. Rechecking the live
  // revision after independent reads starved even an initial page while other
  // users kept saving. This snapshot does not lock writers; later blocks and
  // actions still reject its revision after a concurrent change.
  return requireDb().transaction(async db => {
    const [dispatcher] = await db.select().from(dispatcherTaskIndexState).where(eq(dispatcherTaskIndexState.id, 1))
    if (!isDispatcherTaskIndexFresh(dispatcher, context.dispatcher)) throw changed()
    await assertJournalContextRevision(context, db)
    let pending = request.route.length < request.groupBy.length ? groupPages.get(key) : undefined
    if (!pending) {
      pending = readJournalPage({ ...context, dispatcher, db })
      if (request.route.length < request.groupBy.length) {
        groupPages.set(key, pending)
        while (groupPages.size > 32) groupPages.delete(groupPages.keys().next().value!)
        void pending.catch(() => { if (groupPages.get(key) === pending) groupPages.delete(key) })
      }
    }
    return pending
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' })
}
export async function readJournalPage(context: JournalReadContext): Promise<JournalGridResult> {
  const { request, revision, where } = context
  if (request.route.length < request.groupBy.length) return readGroups(context)
  // Sorting and the requested block do not change membership. A new database
  // revision always gets a new count; the caller still checks it after reading.
  // A filter may contain thousands of exact values. Keep retained keys bounded
  // too, rather than retaining another large filter string for every route.
  const countKey = journalCountKey(request, revision)
  const loadCount = () => journalCounts(countKey, async () => {
      const [row] = await (context.db ?? requireDb()).select({ total: count() }).from(weldJoints).where(where)
      return Number(row?.total ?? 0)
    })
  // A transaction owns one pg connection; do not queue concurrent queries on it.
  if (context.db) {
    const total = await loadCount()
    return { rows: total ? await readJournalLeafRows(context, undefined, total) : [], rowCount: total, revision }
  }
  const [total, rows] = await Promise.all([loadCount(), readJournalLeafRows(context)])
  return { rows, rowCount: total, revision }
}
export async function readJournalLeafRows(context: JournalReadContext, ids?: number[], matchingCount?: number): Promise<JournalGridRow[]> {
  const { request, where } = context
  const order = getReportOrderBy(journalReport(request.report), request.sort ?? undefined, context.settings)
  // Deep offsets keep the direct bounded page read. Materializing two large
  // candidate sets would add work without helping random access near the end.
  const narrowPage = !ids && matchingCount !== undefined && matchingCount > 1000 && request.end <= 1000
  const pageWhere = narrowPage && request.sort?.fieldKey === 'joint'
    ? sql`${weldJoints.id} in ${journalNaturalPageIds(where, order, request.end)}`
    // The existing index already serves ascending line order efficiently;
    // narrowing that path showed no benefit in the same before/after fixture.
    : narrowPage && request.sort && !(request.sort.fieldKey === 'line' && request.sort.direction === 'asc')
      && ['projectTitle', 'subtitleCode', 'line', 'weldDate', 'finalStatus'].includes(request.sort.fieldKey)
      ? sql`${weldJoints.id} in ${journalOrderedPageIds(where, order, request.end)}` : where
  const query = (context.db ?? requireDb()).select({
    ...WELD_TABLE_SELECT, ...(journalReport(request.report) === 'weldingJournal' ? selectClosurePositions(request.columnFilters) : {}),
  }).from(weldJoints)
    .where(ids ? and(where, buildNumberArrayMatch(weldJoints.id, ids)) : pageWhere)
    .orderBy(...(ids ? [sql`array_position(${sql.param(ids)}::int[], ${weldJoints.id})`]
      : getReportOrderBy(journalReport(request.report), request.sort ?? undefined, context.settings)))
  const rows = await (ids ? query : query.limit(request.end - request.start).offset(request.start))
  const hydrated = await attachReportPageMetadata(applyCurrentSystemWdi(rows.map(row => projectClosureRow(row, 'grid')), context.settings), { dispatcherState: context.dispatcher, db: context.db })
  const report = journalReport(request.report)
  const prepared = prepareJournalPageRows(report === 'weldingJournal' ? hydrated
    : buildServerReportRows(hydrated, report, { preserveSourceOrder: true }), report)
  return compactWeldRowsForTransport(prepared)
}

async function readGroups(context: JournalReadContext): Promise<JournalGridResult> {
  const { request, where, revision } = context
  const field = request.groupBy[request.route.length]
  const value = journalGroupSql(field, context)
  const nextField = request.groupBy[request.route.length + 1]
  const children = nextField ? sql`count(distinct ${journalGroupSql(nextField, context)})` : sql`count(*)`
  // Bind each computed key once. Repeating its SQL in SELECT/GROUP BY/ORDER BY
  // gives identical values different parameter numbers, which PostgreSQL does
  // not consider the same grouped expression. The outer query also lets numeric
  // ordering use the exact grouped key, without recomputing a current cycle.
  const database = context.db ?? requireDb()
  const grouped = database.select({ key: sql<string>`${value}`.as('group_key'), childCount: sql<number>`${children}::int`.as('child_count'),
    recordCount: sql<number>`count(*)::int`.as('record_count'), total: sql<number>`count(*) over()::int`.as('group_total') })
    .from(weldJoints).where(where).groupBy(sql`1`).as('journal_groups')
  const groups = await database.select({ key: grouped.key, childCount: grouped.childCount, recordCount: grouped.recordCount, total: grouped.total })
    .from(grouped).orderBy(journalGroupOrder(field, context, grouped.key)).limit(request.end - request.start).offset(request.start)
  if (!groups.length) {
    if (request.start === 0) return { rows: [], rowCount: 0, revision }
    const [row] = await (context.db ?? requireDb()).select({ total: sql<number>`count(distinct ${value})::int` }).from(weldJoints).where(where)
    return { rows: [], rowCount: Number(row?.total ?? 0), revision }
  }
  // Adding a child grouping or changing order changes childCount/order, but not
  // a parent group's membership or physical totals. Reuse only its small
  // aggregate at the same checked revision; never retain the member cards.
  const summaryKey = createHash('sha256').update(JSON.stringify([revision, journalReport(request.report),
    Object.entries(request.columnFilters).sort(([a], [b]) => a.localeCompare(b)),
    request.groupBy.slice(0, request.route.length + 1), request.route, groups.map(group => group.key).sort()])).digest('hex')
  // Copy/range readers validate their revision after independent reads. A
  // concurrent write can make those reads incoherent before they are rejected;
  // never publish them into a checked grid transaction's snapshot cache.
  let summaryPending = context.db ? groupSummaries.get(summaryKey) : undefined
  if (!summaryPending) {
    summaryPending = (async () => {
      const allGroups = request.start === 0 && groups.length === Number(groups[0].total)
      const members = await readSummaryRows(context, allGroups ? where
        : and(where, journalGroupKeysWhere(field, groups.map(group => group.key), context))!)
      const extras = await readSummaryContext(context, members)
      const summarize = createWeldGroupSummarizer([...members, ...extras], context.systemSettings,
        { lnk: request.report === 'lnk', heatTreatment: request.report === 'heatTreatment' })
      const byGroup = new Map<string, WeldRow[]>()
      for (const row of members) {
        const key = String((row as WeldRow & { groupKey: string }).groupKey)
        const rows = byGroup.get(key) ?? []; rows.push(row); byGroup.set(key, rows)
      }
      return new Map(groups.map(group => {
        const { rows: _rows, ...summary } = summarize(byGroup.get(group.key) ?? [])
        return [group.key, summary]
      }))
    })()
    if (context.db) {
      groupSummaries.set(summaryKey, summaryPending)
      while (groupSummaries.size > 32) groupSummaries.delete(groupSummaries.keys().next().value!)
      const pending = summaryPending
      void pending.catch(() => { if (groupSummaries.get(summaryKey) === pending) groupSummaries.delete(summaryKey) })
    }
  }
  const summaries = await summaryPending
  return { revision, rowCount: Number(groups[0].total), rows: groups.map((group, index) => {
    return { id: 0, journalGroup: { key: group.key, route: [...request.route, group.key], ordinal: request.start + index,
      childCount: Number(group.childCount), recordCount: Number(group.recordCount), summary: summaries.get(group.key)! } } as JournalGridRow
  }) }
}

async function readSummaryContext(context: JournalReadContext, members: WeldRow[]) {
  // Bring in only the identity context used by the old physical summarizer.
  // In particular, a namesake or legacy root can be outside this group/page.
  const memberIds = new Set(members.map(row => row.id))
  const continuations = readDispatcherTaskStateContext(context.dispatcher).chainContinuations
  const links = new Map(continuations.map(link => [link.sourceRowId, link]))
  const contextIds = new Set<number>()
  for (const row of members) {
    let link = links.get(row.id)
    const seen = new Set<number>()
    while (link?.kind === 'official-joint' && link.targetRowIds.length === 1) {
      const id = link.targetRowIds[0]
      if (seen.has(id)) break
      seen.add(id); if (!memberIds.has(id)) contextIds.add(id); link = links.get(id)
    }
  }
  const legacyRoots = members.filter(row => !row.programChainState && parseRepeatedJointName(String(row.joint ?? ''), context.systemSettings).segments.length)
  const legacyKeys = [...new Set(legacyRoots.map(row => JSON.stringify([row.projectTitle ?? '', row.subtitleCode ?? '', row.line ?? '', parseRepeatedJointName(String(row.joint ?? ''), context.systemSettings).base])))]
  const extraWhere = contextIds.size || legacyKeys.length ? and(context.base, sql`(
    ${contextIds.size ? buildNumberArrayMatch(weldJoints.id, [...contextIds]) : sql`false`}
    or ${legacyKeys.length ? sql`jsonb_build_array(coalesce(${weldJoints.projectTitle}, ''), coalesce(${weldJoints.subtitleCode}, ''), coalesce(${weldJoints.line}, ''), coalesce(${weldJoints.joint}, '')) in (select value from jsonb_array_elements(${JSON.stringify(legacyKeys.map(key => JSON.parse(key)))}::jsonb))` : sql`false`}
  )`) : undefined
  return extraWhere ? readSummaryRows(context, extraWhere) : []
}

// Narrow stage facts, rather than full cards/document attachments, are enough
// for the existing independent LNK/PSTO physical-connection summarizers.
const stageFields = [...new Set([
  ...LNK_METHODS.flatMap(method => [method.enabledKey, method.resultKey, method.requestKey, method.requestDateKey]),
  'preHeatTreatmentRequired', 'pstoRequired', 'pstoRequest', 'pstoRequestDate', 'pstoDate', 'pstoResult', 'heatTreatmentDiagram',
  'tvmtRequest', 'tvmtRequestDate', 'tvmtResult', 'tvmtConclusion', 'tvmtConclusionDate',
] as const)]
const stageProjection = Object.fromEntries(stageFields.map(key => [key, weldJoints[key]]))
async function readSummaryRows(context: JournalReadContext, where: SQL): Promise<WeldRow[]> {
  const report = journalReport(context.request.report)
  const root = alias(weldJoints, 'journal_root')
  const rootState = alias(weldJointProgramStates, 'journal_root_state')
  const key = context.request.groupBy[context.request.route.length]
  const records = await readJournalSummaryProjection<{
    row: WeldRow & { groupKey: string };
    state: typeof weldJointProgramStates.$inferSelect | null;
    root: Pick<typeof weldJoints.$inferSelect, 'id' | 'wdi' | 'connectionType' | 'd1' | 'd2' | 't1' | 't2'> | null;
    rootState: { replaced: boolean } | null;
  }>(context.db ?? requireDb(), {
    row: { ...(report === 'weldingJournal' ? {} : stageProjection), id: weldJoints.id, projectTitle: weldJoints.projectTitle, subtitleCode: weldJoints.subtitleCode,
      line: weldJoints.line, joint: weldJoints.joint, officiality: weldJoints.officiality,
      weldDate: weldJoints.weldDate, finalStatus: weldJoints.finalStatus, wdi: sql<number>`${journalValueSql('wdi', context)}`,
      groupKey: key ? journalGroupSql(key, context) : sql<string>`''` },
    state: getTableColumns(weldJointProgramStates),
    root: { id: root.id, wdi: root.wdi, connectionType: root.connectionType, d1: root.d1, d2: root.d2, t1: root.t1, t2: root.t2 },
    rootState: { replaced: rootState.replacedByCoil },
  }, sql`from ${weldJoints}
    left join ${weldJointProgramStates} on ${weldJointProgramStates.weldJointId} = ${weldJoints.id}
    left join ${weldJoints} as ${sql.identifier('journal_root')} on ${root.id} = ${weldJointProgramStates.physicalRootId}
    left join ${weldJointProgramStates} as ${sql.identifier('journal_root_state')} on ${rootState.weldJointId} = ${root.id}
    where ${where}`)
  const links = new Map(readDispatcherTaskStateContext(context.dispatcher).chainContinuations.map(link => [link.sourceRowId, link]))
  const rows = records.map(({ row, state, root: source, rootState: physicalState }) => Object.assign(row, {
    ...(state ? { programChainState: state } : {}),
    ...(state?.physicalRootId == null ? {} : { groupPhysicalRoot: { id: state.physicalRootId, exists: Boolean(source), replaced: Boolean(physicalState?.replaced),
      wdi: source ? isSystemWdiMode(context.settings) ? calculateWdi(source, context.settings) : journalNumericValue(source.wdi) : null } }),
    ...(links.has(row.id) ? { chainContinuation: links.get(row.id) } : {}),
  })) as unknown as WeldRow[]
  if (report === 'weldingJournal') return rows
  // These narrow rows are owned by this read and already carry the complete
  // chain-state left join, including its legitimate nulls for legacy rows.
  const hydrated = await attachHeatTreatmentControlRelationsInPlace(await attachDuplicateControlsToPage(rows, context.db, true), context.db,
    undefined, { programChainStatesLoaded: true })
  return prepareJournalSummaryRowsInPlace(hydrated, report)
}
export async function selectJournalGridRows(input: JournalGridQuery & { route: string[]; revision: JournalRevision }) {
  const context = await journalReadContext({ ...input, start: 0, end: 100 })
  const rows = await requireDb().select({ id: weldJoints.id }).from(weldJoints).where(context.where).orderBy(weldJoints.id)
  await assertJournalContextRevision(context)
  return { ids: rows.map(row => row.id), revision: context.revision }
}

export async function summarizeJournalGridSelection(input: { ids: number[]; snapshot?: import('@/lib/journal-selection-summary').JournalSelectionSnapshot }, signal?: AbortSignal): Promise<JournalSelectionSummary> {
  if (!input || !Array.isArray(input.ids) || input.ids.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    throw new Error('Некорректный выбор стыков.')
  }
  signal?.throwIfAborted()
  if (input.snapshot) {
    // Refuse an already expired displayed version before journalReadContext
    // can rebuild the dispatcher. The exact-ID context must remain unfiltered
    // so selected hidden rows and their physical roots are still included.
    await assertSecurityScope('entry')
    await assertJournalRevision(input.snapshot.revision, input.snapshot.columnFilters)
  }
  // Checkbox selection survives report filters. Read the exact selected IDs,
  // including unloaded/hidden rows, without applying the current report scope.
  const context = await journalReadContext({ report: 'weldingJournal', columnFilters: {}, groupBy: [], route: [], start: 0, end: 100 })
  if (input.snapshot) await assertJournalRevision(input.snapshot.revision, input.snapshot.columnFilters)
  const ids = [...new Set(input.ids)]
  const members = ids.length ? await readSummaryRows(context, buildNumberArrayMatch(weldJoints.id, ids)) : []
  signal?.throwIfAborted()
  if (members.length !== ids.length) throw new Error('Часть выбранных стыков удалена или недоступна. Обновите таблицу и повторите выбор.')
  const extras = await readSummaryContext(context, members)
  signal?.throwIfAborted()
  const { joints, wdi, missingWdi, weldDate, missingDates } = createWeldGroupSummarizer([...members, ...extras], context.systemSettings)(members)
  await assertJournalContextRevision(context)
  signal?.throwIfAborted()
  if (input.snapshot) await assertJournalRevision(input.snapshot.revision, input.snapshot.columnFilters)
  return { records: members.length, joints, wdi, missingWdi, weldDate, missingDates }
}

type SelectionSnapshot = { scope: string; revision: JournalRevision; total: number; counts: Record<string, number>; complete: boolean; bytes: number }
const selectionSnapshots = createJournalSnapshotCache<SelectionSnapshot>({ bytes: 16 * 1024 * 1024, ttlMs: 60000,
  weigh: value => value.bytes })

export async function countJournalGridSelection(input: JournalSelectionCountRequest): Promise<JournalSelectionCountResult> {
  if (!input || !Array.isArray(input.groupBy) || input.ids !== undefined && (!Array.isArray(input.ids) || input.ids.some(id => !Number.isSafeInteger(id) || id <= 0))
    || input.snapshot !== undefined && typeof input.snapshot !== 'string'
    || !Array.isArray(input.routes) || input.routes.some(route => !Array.isArray(route) || route.length > input.groupBy.length || route.some(key => typeof key !== 'string'))) throw new Error('Некорректный выбор стыков.')
  const context = await journalReadContext({ ...input, route: [], start: 0, end: 100 })
  const scope = JSON.stringify([journalReport(context.request.report), context.request.groupBy, Object.entries(context.request.columnFilters).sort(([a], [b]) => a.localeCompare(b))])
  let snapshot = input.snapshot
  let value = snapshot ? selectionSnapshots.get(snapshot) : undefined
  if (value && (value.scope !== scope || value.revision !== context.revision)) value = undefined
  if (!value) {
    // Never interpret a missing/evicted token as an empty selection. The client
    // resends its exact IDs once; no session or persistent selection is created.
    if (!input.ids) return { total: 0, counts: {}, expired: true }
    const counts: Record<string, number> = {}
    let total = 0
    if (input.ids.length) {
      const path = sql`jsonb_build_array(${sql.join(input.groupBy.map(key => journalGroupSql(key, context)), sql`, `)})`
      const records = await requireDb().select({ path: sql<string[]>`${path}`, count: sql<number>`count(*)::int` })
        .from(weldJoints).where(and(context.base, buildNumberArrayMatch(weldJoints.id, input.ids))).groupBy(sql`1`)
      for (const row of records) {
        total += row.count
        for (let depth = 1; depth <= row.path.length; depth++) {
          const key = JSON.stringify(row.path.slice(0, depth))
          counts[key] = (counts[key] ?? 0) + row.count
        }
      }
    }
    // Compute metadata once, not on every token request for another viewport.
    const keys = Object.keys(counts), countBytes = keys.reduce((size, key) => size + key.length * 2 + 64, 0)
    value = { scope, revision: context.revision, total, counts, bytes: 128 + scope.length * 2 + countBytes,
      complete: keys.length <= 2048 && countBytes <= 256 * 1024 }
    snapshot = randomUUID()
    await assertJournalContextRevision(context)
    selectionSnapshots.put(snapshot, value)
  }
  const counts: Record<string, number> = value.complete ? { ...value.counts } : {}
  for (const route of input.routes) { const key = JSON.stringify(route); counts[key] = value.counts[key] ?? 0 }
  await assertJournalContextRevision(context)
  return { total: value.total, counts, snapshot, complete: value.complete }
}
