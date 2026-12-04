import { describe, expect, it, vi } from 'vitest'
import { PgDialect } from 'drizzle-orm/pg-core'
import type { SQL } from 'drizzle-orm'
import { getLineProgramIdentityKey } from '@/lib/line-program'
import { LINE_PROGRAM_OVERVIEW_CACHE_PREFIX } from './derived-calculation-cache'
import {
  getDispatcherDirtyScopes,
  markDispatcherTaskIndexDirty,
  invalidateDerivedCalculationCache,
  registerAdditionalDispatcherDirtyScopes,
} from '@/server/dispatcher-task-index-dirty'

describe('markDispatcherTaskIndexDirty', () => {
  it('defers moved descendant scopes to one final invalidation and consumes them only in their own transaction', async () => {
    const root = { projectTitle: 'P', subtitleCode: 'S', line: 'A' }, moved = { ...root, line: 'B' }
    const tx = { execute: vi.fn().mockResolvedValue(undefined) }, other = { execute: vi.fn().mockResolvedValue(undefined) }
    registerAdditionalDispatcherDirtyScopes(tx, [moved, moved])
    expect(tx.execute).not.toHaveBeenCalled()
    await markDispatcherTaskIndexDirty(other, { scopes: [root] })
    const params = (executor: typeof tx, index = 0) => new PgDialect().sqlToQuery(executor.execute.mock.calls[index][0]).params
    expect(params(other)).not.toContain(JSON.stringify([root, moved]))
    await markDispatcherTaskIndexDirty(tx, { scopes: [root] })
    expect(tx.execute).toHaveBeenCalledOnce()
    expect(params(tx)).toContain(JSON.stringify([root, moved]))
    await markDispatcherTaskIndexDirty(tx, { scopes: [root] })
    expect(params(tx, 1)).toContain(JSON.stringify([root]))
    expect(params(tx, 1)).not.toContain(JSON.stringify([root, moved]))
  })

  it('preserves deferred scopes if invalidation fails and keeps implicit/full invalidation full', async () => {
    const scope = { projectTitle: 'P', subtitleCode: 'S', line: 'B' }
    const tx = { execute: vi.fn().mockRejectedValueOnce(new Error('retry')).mockResolvedValue(undefined) }
    registerAdditionalDispatcherDirtyScopes(tx, [scope])
    await expect(markDispatcherTaskIndexDirty(tx, { scopes: [scope] })).rejects.toThrow('retry')
    await markDispatcherTaskIndexDirty(tx)
    const query = new PgDialect().sqlToQuery(tx.execute.mock.calls[1][0])
    expect(query.params).toContain(JSON.stringify([scope]))
    expect(query.sql).not.toContain('retained_overviews')
    await markDispatcherTaskIndexDirty(tx, { scopes: [{ ...scope, line: 'C' }] })
    expect(new PgDialect().sqlToQuery(tx.execute.mock.calls[2][0]).params).not.toContain(JSON.stringify([scope]))
  })
  it('changes dispatcher and calculation revisions in one locked database operation', async () => {
    const execute = vi.fn().mockResolvedValue(undefined)

    await markDispatcherTaskIndexDirty({ execute })

    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('keeps old and new weld line scopes distinct and removes exact duplicates', () => {
    const scopes = getDispatcherDirtyScopes(
      [
        { projectTitle: 'Project', subtitleCode: '400', line: 'L-2' },
        { projectTitle: 'Project', subtitleCode: '400', line: 'L-2' },
      ],
      new Map([[1, { projectTitle: 'Project', subtitleCode: '400', line: 'L-1' }]]),
    )

    expect(scopes).toEqual([
      { projectTitle: 'Project', subtitleCode: '400', line: 'L-2' },
      { projectTitle: 'Project', subtitleCode: '400', line: 'L-1' },
    ])
  })
})

describe('line overview retention during central invalidation', () => {
  const scope = { projectTitle: ' Проект ', subtitleCode: ' S ', line: ' Линия 1 ' }
  const render = (query: SQL) => new PgDialect().sqlToQuery(query)
  async function capture(run: (db: { execute: (query: SQL) => Promise<unknown> }) => Promise<void>) {
    const execute = vi.fn(async (_query: SQL) => undefined)
    await run({ execute })
    expect(execute).toHaveBeenCalledOnce()
    return render(execute.mock.calls[0][0])
  }

  it('records only the touched line and advances the tracked revision, with no writes to unaffected cached overviews', async () => {
    const query = await capture(db => markDispatcherTaskIndexDirty(db, { scopes: [scope] }))
    expect(query.sql).toContain('insert into "line_program_overview_revisions"')
    expect(query.sql).toContain('on conflict ("identity_key") do update')
    expect(query.sql).toContain('not starts_with("cache_key"')
    expect(query.sql).not.toContain('update "derived_calculation_cache"')
    expect(query.params).toContain(LINE_PROGRAM_OVERVIEW_CACHE_PREFIX)
    expect(query.params).toContainEqual([getLineProgramIdentityKey(scope)])
    expect(query.sql).toContain('"line_overview_tracked_revision" <> "derived_calculation_state"."source_revision"')
  })

  it('invalidates both old and new identities on move and deduplicates lower/trim equivalents', async () => {
    const previous = { ...scope, line: 'Old' }
    const scopes = getDispatcherDirtyScopes([scope, { ...scope, projectTitle: 'ПРОЕКТ', line: 'линия 1' }], new Map([[1, previous]]))
    const query = await capture(db => markDispatcherTaskIndexDirty(db, { scopes }))
    expect(query.params).toContainEqual([getLineProgramIdentityKey(scope), getLineProgramIdentityKey(previous)])
  })

  it('retains the deleted last row identity even without a surviving FK/registry lookup', async () => {
    const query = await capture(db => markDispatcherTaskIndexDirty(db, {
      scopes: getDispatcherDirtyScopes([], new Map([[1, scope]])),
    }))
    expect(query.params).toContainEqual([getLineProgramIdentityKey(scope)])
    expect(query.sql).not.toContain('line_program_id')
    expect(query.sql).not.toContain('from "weld_joints"')
  })

  it('uses the full barrier for identities that could exceed PostgreSQL B-tree limits', async () => {
    const query = await capture(db => markDispatcherTaskIndexDirty(db, { scopes: [{ ...scope, line: 'Я'.repeat(1500) }] }))
    expect(query.sql).toContain('delete from "line_program_overview_revisions"')
    expect(query.sql).not.toContain('insert into "line_program_overview_revisions"')
  })

  it('keeps full clear as the default and for fullRebuild even with scopes', async () => {
    for (const run of [
      (db: Parameters<typeof markDispatcherTaskIndexDirty>[0]) => markDispatcherTaskIndexDirty(db),
      (db: Parameters<typeof markDispatcherTaskIndexDirty>[0]) => markDispatcherTaskIndexDirty(db, { scopes: [scope], fullRebuild: true }),
      (db: Parameters<typeof markDispatcherTaskIndexDirty>[0]) => invalidateDerivedCalculationCache(db),
    ]) {
      const query = await capture(run)
      expect(query.sql).toContain('delete from "line_program_overview_revisions"')
      expect(query.sql).toContain('delete from "derived_calculation_cache" where exists')
    }
  })

  it('allows explicit finalStatus/WDI preservation but still deletes aggregate/report caches', async () => {
    const query = await capture(db => invalidateDerivedCalculationCache(db, { preserveLineOverviews: true }))
    expect(query.sql).not.toContain('insert into "line_program_overview_revisions"')
    expect(query.sql).not.toContain('update "derived_calculation_cache"')
    expect(query.params).toContain(LINE_PROGRAM_OVERVIEW_CACHE_PREFIX)
  })

  it('preserves only the previous statistics revision on a work-closure edit', async () => {
    const query = await capture(db => invalidateDerivedCalculationCache(db, { workClosuresOnly: true }))
    expect(query.sql).toContain('"retained_statistics" as')
    expect(query.sql).toContain('cache."source_revision" = state."source_revision" - 1')
    expect(query.sql).toContain('not in (select "cache_key" from "retained_statistics")')
    expect(query.sql).not.toContain('insert into "line_program_overview_revisions"')
  })

  it('retains overviews for explicit reminder-only empty scopes, never for implicit empty/full scopes', async () => {
    const reminder = await capture(db => markDispatcherTaskIndexDirty(db, { scopes: [], fullRebuild: false }))
    expect(reminder.sql).not.toContain('delete from "line_program_overview_revisions"')
    expect(reminder.sql).not.toContain('insert into "line_program_overview_revisions"')
    const unknown = await capture(db => markDispatcherTaskIndexDirty(db, { scopes: [] }))
    expect(unknown.sql).toContain('delete from "line_program_overview_revisions"')
  })
})
