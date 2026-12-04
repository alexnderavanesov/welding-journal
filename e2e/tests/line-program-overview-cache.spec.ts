import pg from 'pg'
import { expect, test } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { getLineProgramIdentityKey } from '../../src/lib/line-program'

const project = 'E2E unchanged line cache'
const scope = (line: string) => ({ projectTitle: project, subtitleCode: 'CACHE', line })
test.afterEach(() => cleanupLineProgramProjects([project]))

test('scoped edits, moves and deletion reuse only unchanged full lines; a global change clears all', async () => {
  await withLineProgramFixture(async db => {
    await db.query(`insert into line_programs(project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent)
      select $1,'CACHE',line,'II','Б(а)',10,0 from unnest(array['A','B','C']) line`, [project])
    await db.query(`insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint,weld_date,
      connection_type,material_group,welding_method,d1,d2,t1,t2,category,group_name,weld_control_percent,pvk_control_percent,stamp_1_k)
      select case when line='C' then null else id end,project_title,subtitle_code,line,'F910','2026-07-01',
        'С17','М01','РАД',108,108,6,6,'II','Б(а)',10,0,'TEST' from line_programs where project_title=$1`, [project])
  })
  const [{ requireDb }, dirty, program, cache] = await Promise.all([
    import('../../src/db'), import('../../src/server/dispatcher-task-index-dirty'), import('../../src/server/line-program'),
    import('../../src/server/line-program-overview-cache'),
  ])
  let wideReads = 0
  const original = pg.Client.prototype.query
  pg.Client.prototype.query = function (this: pg.Client, ...args: Parameters<typeof original>) {
    const query = typeof args[0] === 'string' ? args[0] : (args[0] as { text?: string })?.text ?? ''
    if (/select/i.test(query) && query.includes('"weld_joints"."joint"') && query.includes('join "line_programs"')) wideReads++
    return Reflect.apply(original, this, args)
  } as typeof original
  const request = { tab: 'lines' as const, search: project.toLowerCase() }
  const saved = () => withE2eDatabase(async db => (await db.query(
    `select c.payload,c.source_revision,c.computed_at from derived_calculation_cache c cross join derived_calculation_state s
     left join line_program_overview_revisions r on r.identity_key=c.payload::jsonb->>'identityKey'
     where s.id=1 and c.source_revision >= greatest(case when s.line_overview_tracked_revision=s.source_revision
       then s.line_overview_floor else s.source_revision end, r.source_revision)
     and c.cache_key like 'line-program-overview:%' order by cache_key`,
  )).rows)
  const summary = (value: Awaited<ReturnType<typeof program.loadLineProgramSection>>) => value.rows.map(row => ({ ...row }))
  const mutate = async (query: ReturnType<typeof sql>, scopes: ReturnType<typeof scope>[]) => requireDb().transaction(async tx => {
    await tx.execute(query)
    await dirty.markDispatcherTaskIndexDirty(tx, { scopes })
  })
  try {
    const initial = await program.loadLineProgramSection(request)
    expect(initial.rows).toHaveLength(3)
    expect(wideReads).toBe(1)
    const oldCache = await saved()
    expect(oldCache).toHaveLength(3)
    await mutate(sql`update weld_joints set has_rk='да' where project_title=${project} and line='A'`, [scope('A')])
    const retained = await saved()
    for (const row of retained) {
      expect(row).toEqual(oldCache.find(previous => previous.payload === row.payload))
    }
    expect(retained).toHaveLength(2)
    expect(retained.map(row => row.payload).sort()).toEqual(oldCache.filter(row => JSON.parse(row.payload).identityKey !== getLineProgramIdentityKey(scope('A'))).map(row => row.payload).sort())
    wideReads = 0
    const changed = await program.loadLineProgramSection(request)
    expect(wideReads).toBe(1)
    expect(changed.rows.find(row => row.line === 'A')?.overview.common?.covered).toBe(1)
    for (const line of ['B', 'C']) expect(changed.rows.find(row => row.line === line)).toEqual(initial.rows.find(row => row.line === line))

    // Publication of derived final status must not throw away these independent
    // full-line summaries; ordinary aggregate caches are still invalidated.
    await dirty.invalidateDerivedCalculationCache(requireDb(), { preserveLineOverviews: true })
    wideReads = 0
    expect(summary(await program.loadLineProgramSection(request))).toEqual(summary(changed))
    expect(wideReads).toBe(0)
    const currentCache = await saved()
    await cache.writeLineProgramOverviewCache(initial.revision, oldCache.map(row => JSON.parse(row.payload)))
    expect(await saved()).toEqual(currentCache) // late old result cannot overwrite/promote

    await mutate(sql`update weld_joints set line='B',joint='F911',line_program_id=(select id from line_programs where project_title=${project} and line='B')
      where project_title=${project} and line='A'`, [scope('A'), scope('B')])
    expect((await saved()).map(row => JSON.parse(row.payload).identityKey)).toEqual([getLineProgramIdentityKey(scope('C'))])
    wideReads = 0
    const moved = await program.loadLineProgramSection(request)
    expect(wideReads).toBe(1)
    expect(moved.rows.find(row => row.line === 'A')?.overview.joints).toBe(0)
    expect(moved.rows.find(row => row.line === 'B')?.overview.joints).toBe(2)
    await mutate(sql`delete from weld_joints where project_title=${project} and line='B'`, [scope('B')])
    wideReads = 0
    const deleted = await program.loadLineProgramSection(request)
    expect(wideReads).toBe(1)
    expect(deleted.rows.find(row => row.line === 'B')?.overview.joints).toBe(0)
    expect(deleted.rows.find(row => row.line === 'C')).toEqual(initial.rows.find(row => row.line === 'C'))

    await dirty.markDispatcherTaskIndexDirty(requireDb())
    expect(await saved()).toEqual([])
    wideReads = 0
    expect(summary(await program.loadLineProgramSection(request))).toEqual(summary(deleted))
    expect(wideReads).toBe(1)
  } finally { pg.Client.prototype.query = original }
})

test('support and ordinary overviews of the same line stay distinct across moves and type changes', async () => {
  await withLineProgramFixture(async db => {
    await db.query(`insert into line_programs(project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent)
      select $1,'CACHE',line,'II','A',10,0 from unnest(array['A','B','C']) line`, [project])
    await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,connection_type)
      select $1,'CACHE',line,'F'||n,'2026-07-01',case when n=1 then 'С17' else 'Т1' end
      from unnest(array['A','B','C']) line cross join generate_series(1,3) n`, [project])
  })
  const { requireDb } = await import('../../src/db')
  const { markDispatcherTaskIndexDirty } = await import('../../src/server/dispatcher-task-index-dirty')
  const { loadLineProgramSection, loadLineProgramPage } = await import('../../src/server/line-program')
  const supports = { tab: 'supports' as const, search: project.toLowerCase() }
  const welds = { ...supports, tab: 'lines' as const }
  const readFamilies = async () => ({
    welds: (await loadLineProgramSection(welds)).rows,
    supports: (await loadLineProgramSection(supports)).rows,
  })
  await markDispatcherTaskIndexDirty(requireDb())
  const initial = await readFamilies()
  expect(initial.welds.map(line => line.overview.joints)).toEqual([1, 1, 1])
  expect(initial.supports.map(line => line.overview.joints)).toEqual([2, 2, 2])
  await requireDb().transaction(async tx => {
    await tx.execute(sql`update weld_joints set connection_type='С17',line='B',joint='F4'
      where project_title=${project} and line='A' and joint='F2'`)
    await markDispatcherTaskIndexDirty(tx, { scopes: [scope('A'), scope('B')] })
  })
  const kept = await withE2eDatabase(async db => (await db.query(`select payload::jsonb->>'family' family
    from derived_calculation_cache c left join line_program_overview_revisions r on r.identity_key=$1
    where c.payload is json object and c.payload::jsonb->>'identityKey'=$1
      and c.source_revision >= coalesce(r.source_revision,0)
    order by family nulls first`, [getLineProgramIdentityKey(scope('C'))])).rows)
  expect(kept).toEqual([{ family: null }, { family: 'supports' }])
  const page = await loadLineProgramPage({ ...supports, page: 1 })
  const updated = await readFamilies()
  expect(page.rows).toEqual(updated.supports)
  expect(updated.supports.map(line => line.overview.joints)).toEqual([1, 2, 2])
  expect(updated.welds.map(line => line.overview.joints)).toEqual([1, 2, 1])
  await markDispatcherTaskIndexDirty(requireDb())
  expect(await readFamilies()).toEqual(updated)
})

test('a late cache writer waiting behind a mutation cannot publish against the new revision', async () => {
  const [{ requireDb }, derived] = await Promise.all([import('../../src/db'), import('../../src/server/derived-calculation-cache')])
  await derived.getOrComputeDerivedCalculation('e2e-cache-revision-race', async () => 'before')
  let write: Promise<void> | undefined
  await withE2eDatabase(async db => {
    await db.query('begin')
    try {
      const previous = (await db.query('select source_revision from derived_calculation_state where id=1 for update')).rows[0].source_revision
      write = derived.writeDerivedCalculationCache(previous, [{ cacheKey: 'e2e-cache-revision-race', payload: '"late"' }])
      await expect.poll(async () => {
        // PostgreSQL retains a statistics snapshot inside a transaction. Refresh
        // the observer, otherwise its first pre-wait sample never sees the lock.
        await db.query('select pg_stat_clear_snapshot()')
        return (await db.query(`select count(*)::int n from pg_stat_activity
          where datname=current_database() and pid<>pg_backend_pid() and wait_event_type='Lock'
          and query like '%derived_calculation_state%for update%'`)).rows[0].n
      }).toBeGreaterThan(0)
      await db.query('update derived_calculation_state set source_revision=source_revision+1 where id=1')
      await db.query('delete from derived_calculation_cache')
      await db.query('commit')
    } catch (error) { await db.query('rollback'); await write; throw error }
  })
  await write
  expect(await withE2eDatabase(async db => (await db.query("select * from derived_calculation_cache where cache_key='e2e-cache-revision-race'")).rows)).toEqual([])
  expect(await derived.getOrComputeDerivedCalculation('e2e-cache-revision-race', async () => 'after')).toBe('after')
  // Keep the local module's pool initialized, never replace it or its DB URL.
  expect(requireDb()).toBeDefined()
})

test('late partial publication survives only unrelated edits and refuses a move, global clear, or an untracked writer', async () => {
  const [{ requireDb }, dirty, cache, program] = await Promise.all([
    import('../../src/db'), import('../../src/server/dispatcher-task-index-dirty'),
    import('../../src/server/line-program-overview-cache'), import('../../src/server/line-program'),
  ])
  await seedConcurrentOverviewLines()
  const request = { tab: 'lines' as const, search: project.toLowerCase() }
  const original = await program.loadLineProgramSection(request)
  const source = await withE2eDatabase(async db => (await db.query(
    "select payload::jsonb v from derived_calculation_cache where cache_key like 'line-program-overview:%' order by payload::jsonb->>'identityKey'",
  )).rows.map(row => row.v))
  expect(source.map(item => item.identityKey)).toEqual(['A', 'B', 'C'].map(line => getLineProgramIdentityKey(scope(line))))
  const forgetComputed = () => withE2eDatabase(db => db.query("delete from derived_calculation_cache"))
  const stored = () => withE2eDatabase(async db => (await db.query(
    "select payload::jsonb->>'identityKey' as key, source_revision from derived_calculation_cache where cache_key like 'line-program-overview:%' order by key",
  )).rows)
  await forgetComputed()

  // Test both sides of the lock: first let a mutation hold the revision row.
  let pending: Promise<void> | undefined
  await withE2eDatabase(async db => {
    await db.query('begin')
    try {
      await db.query("update weld_joints set line='B',joint='F2',line_program_id=(select id from line_programs where project_title=$1 and line='B') where project_title=$1 and line='A'", [project])
      const { drizzle } = await import('drizzle-orm/node-postgres')
      await dirty.markDispatcherTaskIndexDirty(drizzle(db), { scopes: [scope('A'), scope('B')] })
      pending = cache.writeLineProgramOverviewCache(original.revision, source)
      await waitForRevisionLock(db, '%derived_calculation_state%for update%')
      await db.query('commit')
    } catch (error) { await db.query('rollback'); await pending; throw error }
  })
  await pending
  expect(await stored()).toEqual([{ key: getLineProgramIdentityKey(scope('C')), source_revision: original.revision }])
  const fresh = await program.loadLineProgramSection(request)
  expect(fresh.rows.map(line => line.overview.joints)).toEqual([0, 2, 1])
  const freshEntries = await withE2eDatabase(async db => (await db.query(
    "select payload::jsonb v from derived_calculation_cache where cache_key like 'line-program-overview:%' order by payload::jsonb->>'identityKey'",
  )).rows.map(row => row.v))
  await forgetComputed()
  await expect(requireDb().transaction(async tx => {
    await dirty.markDispatcherTaskIndexDirty(tx)
    throw Error('rollback-test')
  })).rejects.toThrow('rollback-test')
  await cache.writeLineProgramOverviewCache(fresh.revision, freshEntries)
  expect(await stored()).toHaveLength(3)
  // A damaged physical row at exactly this source revision remains repairable.
  const keyC = getLineProgramIdentityKey(scope('C'))
  await withE2eDatabase(db => db.query("update derived_calculation_cache set payload='invalid' where payload::jsonb->>'identityKey'=$1", [keyC]))
  await dirty.invalidateDerivedCalculationCache(requireDb(), { preserveLineOverviews: true })
  await cache.writeLineProgramOverviewCache(fresh.revision, freshEntries)
  expect((await stored()).map(row => row.key)).toContain(keyC)
  // Older application versions update only the common revision. An unknown
  // change can never be certified by a later explicitly unrelated one.
  await withE2eDatabase(async db => {
    await db.query('begin')
    try {
      await db.query("delete from weld_joints where project_title=$1 and line='C'", [project])
      await db.query('update derived_calculation_state set source_revision=source_revision+1 where id=1')
      await db.query('commit')
    } catch (error) { await db.query('rollback'); throw error }
  })
  // Old physical rows survived the older writer. Its untracked revision forces
  // a fresh calculation immediately, even before a new writer establishes the floor.
  const afterLegacy = await program.loadLineProgramSection(request)
  expect(afterLegacy.rows.map(line => line.overview.joints)).toEqual([0, 2, 0])
  await forgetComputed()
  await cache.writeLineProgramOverviewCache(fresh.revision, freshEntries)
  expect(await stored()).toEqual([])
  await dirty.markDispatcherTaskIndexDirty(requireDb(), { scopes: [scope('B')] })
  await cache.writeLineProgramOverviewCache(fresh.revision, freshEntries)
  expect(await stored()).toEqual([])
  const beforeFull = await program.loadLineProgramSection(request)
  await dirty.markDispatcherTaskIndexDirty(requireDb())
  await cache.writeLineProgramOverviewCache(beforeFull.revision, freshEntries)
  expect(await stored()).toEqual([])
})

function seedConcurrentOverviewLines() {
  return withLineProgramFixture(async db => {
    await db.query(`insert into line_programs(project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent)
      select $1,'CACHE',line,'II','A',10,0 from unnest(array['A', 'B', 'C']) line`, [project])
    await db.query(`insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint,weld_date,connection_type,stamp_1_k)
      select id,project_title,subtitle_code,line,'F1','2026-07-01','С17','TEST' from line_programs where project_title=$1`, [project])
  })
}


async function waitForRevisionLock(db: pg.Client, queryPattern: string) {
  await expect.poll(async () => {
    await db.query('select pg_stat_clear_snapshot()')
    return (await db.query(`select count(*)::int n from pg_stat_activity where datname=current_database() and
      pg_backend_pid()=any(pg_blocking_pids(pid)) and wait_event_type='Lock' and query like $1`, [queryPattern])).rows[0].n
  }).toBeGreaterThan(0)
}

test('an invalidation waiting behind a publisher rejects a previously invisible row; an already-open snapshot stays coherent', async () => {
  const [{ requireDb }, dirty, cache, program, { drizzle }] = await Promise.all([
    import('../../src/db'), import('../../src/server/dispatcher-task-index-dirty'),
    import('../../src/server/line-program-overview-cache'), import('../../src/server/line-program'), import('drizzle-orm/node-postgres'),
  ])
  await seedConcurrentOverviewLines()
  const request = { tab: 'lines' as const, search: project.toLowerCase() }
  const original = await program.loadLineProgramSection(request)
  const oldRows = await withE2eDatabase(async db => (await db.query(
    "select cache_key,payload,source_revision from derived_calculation_cache where cache_key like 'line-program-overview:%' order by payload::jsonb->>'identityKey'",
  )).rows)
  expect(oldRows).toHaveLength(3)
  await withE2eDatabase(async reader => {
    await reader.query('begin isolation level repeatable read read only')
    try {
      const readOld = () => cache.readLineProgramOverviewCache(drizzle(reader), original.revision, original.rows, original.revision)
      const snapshot = await readOld()
      expect(snapshot.size).toBe(3)
      await withE2eDatabase(db => db.query('delete from derived_calculation_cache'))
      let mutation: Promise<void> | undefined
      await withE2eDatabase(async publisher => {
        await publisher.query('begin')
        try {
          await publisher.query('select source_revision from derived_calculation_state where id=1 for update')
          for (const row of oldRows) await publisher.query(
            'insert into derived_calculation_cache(cache_key,payload,source_revision) values ($1,$2,$3)',
            [row.cache_key, row.payload, row.source_revision],
          )
          mutation = requireDb().transaction(async tx => {
            await tx.execute(sql`delete from weld_joints where project_title=${project} and line='A'`)
            await dirty.markDispatcherTaskIndexDirty(tx, { scopes: [scope('A')] })
          })
          await waitForRevisionLock(publisher, '%"dispatcher_lock"%')
          await publisher.query('commit')
        } catch (error) { await publisher.query('rollback'); await mutation; throw error }
      })
      await mutation
      // The CTE could not see the new rows when it started. The physical cache
      // still has A, yet reading the newer snapshot must recalculate it.
      const physical = await withE2eDatabase(db => db.query('select source_revision from derived_calculation_cache where cache_key=$1', [oldRows[0].cache_key]))
      expect(physical.rows).toEqual([{ source_revision: original.revision }])
      const fresh = await program.loadLineProgramSection(request)
      expect(fresh.rows.map(line => line.overview.joints)).toEqual([0, 1, 1])
      expect(await readOld()).toEqual(snapshot)
    } finally { await reader.query('rollback') }
  })
})
