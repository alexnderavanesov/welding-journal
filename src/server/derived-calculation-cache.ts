import { createServerOnlyFn } from '@tanstack/react-start'
import { and, gt, inArray, sql } from 'drizzle-orm'
import { requireDb } from '@/db'
import {
  derivedCalculationCache,
  derivedCalculationState,
  lineProgramOverviewRevisions,
} from '@/db/schema'
import { DERIVED_CALCULATION_CACHE_VERSION, DERIVED_CALCULATION_REVISION_FLOOR } from '@/lib/derived-calculation-cache-version'

const DERIVED_CALCULATION_STATE_ID = 1
const MAX_CACHED_CALCULATIONS = 96
export const LINE_PROGRAM_OVERVIEW_CACHE_FAMILY = 'line-program-overview:'
export const LINE_PROGRAM_OVERVIEW_CACHE_PREFIX = `${LINE_PROGRAM_OVERVIEW_CACHE_FAMILY}v2:rules:v${DERIVED_CALCULATION_CACHE_VERSION}:`
export const MAX_CACHED_LINE_PROGRAM_OVERVIEWS = 2000
export const DERIVED_CALCULATION_CACHE_WRITE_BATCH_SIZE = 500
const inFlightCalculations = new Map<string, Promise<unknown>>()
type DerivedCalculationCacheSnapshot = { sourceRevision: number; payload: string | null }
const inFlightSnapshotReads = new Map<string, Promise<DerivedCalculationCacheSnapshot>>()

export const getOrComputeDerivedCalculation = createServerOnlyFn(
  async function getOrComputeDerivedCalculationOnServer<T>(
    cacheKey: string,
    compute: () => Promise<T>,
  ): Promise<T> {
    const cacheSnapshot = await readCacheSnapshotCoalesced(cacheKey)
    const sourceRevision = cacheSnapshot.sourceRevision
    const inFlightKey = `${sourceRevision}:${cacheKey}`
    const existing = inFlightCalculations.get(inFlightKey)
    if (existing) return existing as Promise<T>

    const calculation = readOrCompute(cacheKey, sourceRevision, cacheSnapshot.payload, compute)
    inFlightCalculations.set(inFlightKey, calculation)
    try {
      return await calculation
    } finally {
      if (inFlightCalculations.get(inFlightKey) === calculation) {
        inFlightCalculations.delete(inFlightKey)
      }
    }
  },
)

async function readOrCompute<T>(
  cacheKey: string,
  sourceRevision: number,
  cachedPayload: string | null,
  compute: () => Promise<T>,
): Promise<T> {
  if (cachedPayload !== null) {
    try {
      return JSON.parse(cachedPayload) as T
    } catch {
      // Recompute and replace under the revision lock. An unconditional delete
      // here could remove a newer payload published after this snapshot read.
    }
  }

  const result = await compute()
  await writeDerivedCalculationCache(sourceRevision, [{ cacheKey, payload: JSON.stringify(result) }])
  return result
}

/** Publish outside a read-only calculation transaction. Every invalidator updates
 * this same state row before touching cache rows, so checking under FOR UPDATE
 * and holding the lock through publication closes the old check/upsert race. */
export async function writeDerivedCalculationCache(
  sourceRevision: number,
  entries: readonly { cacheKey: string; payload: string; identityKey?: string }[],
  partition: 'general' | 'line-overviews' = 'general',
) {
  if (!entries.length || !Number.isSafeInteger(sourceRevision) || sourceRevision < 0) return
  const isOverview = partition === 'line-overviews'
  if (entries.some(entry => isOverview
    ? !entry.cacheKey.startsWith(LINE_PROGRAM_OVERVIEW_CACHE_PREFIX)
    : entry.cacheKey.startsWith(LINE_PROGRAM_OVERVIEW_CACHE_FAMILY))) {
    throw new Error('Invalid derived cache namespace for publication')
  }
  const limit = isOverview ? MAX_CACHED_LINE_PROGRAM_OVERVIEWS : MAX_CACHED_CALCULATIONS
  const bounded = [...new Map(entries.map(entry => [entry.cacheKey, entry])).values()].slice(-limit)
  await requireDb().transaction(async tx => {
    const state = await tx.execute<{ sourceRevision: number; tracked: number; floor: number }>(sql`
      select "source_revision" as "sourceRevision", "line_overview_tracked_revision" as tracked, "line_overview_floor" as floor from ${derivedCalculationState}
      where "id" = ${DERIVED_CALCULATION_STATE_ID} for update
    `)
    const current = state.rows[0]
    // An overview can cross revisions only if every intervening writer tracked
    // dependencies and its identity stayed untouched. Keep its original revision
    // on disk so an old publisher cannot replace a newer snapshot.
    let publish = bounded
    if (current?.sourceRevision !== sourceRevision) {
      if (!current || !isOverview || current.sourceRevision < sourceRevision ||
          current.tracked !== current.sourceRevision || sourceRevision < current.floor) return
      const keys = bounded.flatMap(entry => entry.identityKey ? [entry.identityKey] : [])
      if (!keys.length) return
      const changed = await tx.select({ key: lineProgramOverviewRevisions.identityKey }).from(lineProgramOverviewRevisions)
        .where(and(gt(lineProgramOverviewRevisions.sourceRevision, sourceRevision), inArray(lineProgramOverviewRevisions.identityKey, keys)))
      const excluded = new Set(changed.map(row => row.key))
      publish = bounded.filter(entry => entry.identityKey && !excluded.has(entry.identityKey))
      if (!publish.length) return
    }
    const computedAt = new Date()
    for (let offset = 0; offset < publish.length; offset += DERIVED_CALCULATION_CACHE_WRITE_BATCH_SIZE) {
      await tx.insert(derivedCalculationCache)
        .values(publish.slice(offset, offset + DERIVED_CALCULATION_CACHE_WRITE_BATCH_SIZE)
          .map(({ cacheKey, payload }) => ({ cacheKey, payload, sourceRevision, computedAt })))
        .onConflictDoUpdate({ target: derivedCalculationCache.cacheKey, set: {
          sourceRevision: sql`excluded."source_revision"`,
          payload: sql`excluded."payload"`,
          computedAt: sql`excluded."computed_at"`,
        }, setWhere: sql`${derivedCalculationCache.sourceRevision} <= excluded."source_revision" and
          (${derivedCalculationCache.sourceRevision} < excluded."source_revision"
           or ${derivedCalculationCache.payload} is distinct from excluded."payload")` })
    }
    const partitionWhere = isOverview
      ? sql`"cache_key" like ${LINE_PROGRAM_OVERVIEW_CACHE_FAMILY + '%'}`
      : sql`"cache_key" not like ${LINE_PROGRAM_OVERVIEW_CACHE_FAMILY + '%'}`
    await tx.execute(sql`
      delete from ${derivedCalculationCache} where "cache_key" in (
        select "cache_key" from ${derivedCalculationCache} where ${partitionWhere}
        order by "computed_at" desc, "cache_key" asc offset ${limit}
      )
    `)
  })
}

async function readCacheSnapshot(cacheKey: string) {
  const db = requireDb()
  const read = async () => {
    const { rows } = await db.execute<DerivedCalculationCacheSnapshot>(sql`
      select state.source_revision as "sourceRevision", cache.payload
      from ${derivedCalculationState} as state
      left join ${derivedCalculationCache} as cache
        on cache.cache_key = ${cacheKey} and cache.source_revision = state.source_revision
      where state.id = ${DERIVED_CALCULATION_STATE_ID} and state.source_revision >= ${DERIVED_CALCULATION_REVISION_FLOOR}
    `)
    return rows[0]
  }
  // Existing results are visible at their committed revision while a writer
  // is changing the next one. An UPSERT, even with a false WHERE, would wait.
  const snapshot = await read()
  if (snapshot) return snapshot

  await db.execute(sql`
    with initialized as (
      insert into ${derivedCalculationState} ("id", "source_revision", "line_overview_tracked_revision", "line_overview_floor", "updated_at")
      values (${DERIVED_CALCULATION_STATE_ID}, ${DERIVED_CALCULATION_REVISION_FLOOR}, ${DERIVED_CALCULATION_REVISION_FLOOR}, ${DERIVED_CALCULATION_REVISION_FLOOR}, now())
      on conflict ("id") do update set
        "source_revision" = excluded.source_revision,
        "line_overview_tracked_revision" = excluded.line_overview_tracked_revision,
        "line_overview_floor" = excluded.line_overview_floor,
        "updated_at" = excluded.updated_at
      where ${derivedCalculationState.sourceRevision} < excluded.source_revision
      returning id
    )
    delete from ${derivedCalculationCache} where exists (select 1 from initialized)
  `)
  // A concurrent initializer can win the conflict. A fresh statement sees
  // its committed revision and payload together.
  const initialized = await read()
  if (!initialized) throw new Error('Не удалось получить версию расчёта.')
  return initialized
}

export async function readCacheSnapshotCoalesced(
  cacheKey: string,
  read: (cacheKey: string) => Promise<DerivedCalculationCacheSnapshot> = readCacheSnapshot,
) {
  const existing = inFlightSnapshotReads.get(cacheKey)
  if (existing) return existing

  const pending = read(cacheKey)
  inFlightSnapshotReads.set(cacheKey, pending)
  try {
    return await pending
  } finally {
    if (inFlightSnapshotReads.get(cacheKey) === pending) {
      inFlightSnapshotReads.delete(cacheKey)
    }
  }
}
