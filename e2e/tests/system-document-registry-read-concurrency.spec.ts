import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { Client } from 'pg'
import { E2E_DATABASE_NAME, E2E_DATABASE_URL, withE2eDatabase } from '../database'
import type { SystemDocumentSequenceTransaction } from '../../src/server/system-document-sequences'
import { readAcrossCommittedWrite } from '../interleaved-read'
import * as schema from '../../src/db/schema'

const type = 'lnkRequest' as const
const key = 'systemDocumentIndex:' + type
const identity = 'select current_database() as name, oid from pg_database where datname=current_database()'
const date = '2026-10-02'
const table = schema.weldJoints

async function fixture<T>(run: (db: Client, api: typeof import('../../src/server/system-document-index'), prefix: string, ids: number[]) => Promise<T>) {
  expect(process.env.DATABASE_URL).toBe(E2E_DATABASE_URL)
  return withE2eDatabase(async db => {
    const target = (await db.query(identity)).rows[0]
    expect(target.name).toBe(E2E_DATABASE_NAME)
    const [{ requireDb }, api] = await Promise.all([import('../../src/db'), import('../../src/server/system-document-index')])
    expect((await requireDb().execute(sql.raw(identity))).rows[0]).toEqual(target)
    const prefix = 'E2E registry read ' + randomUUID()
    const { rows } = await db.query<{ id:number }>(`insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,officiality,revision_actuality,has_vik,vik_request,vik_request_date)
      values($1,'REG','REG-L','F1001','2026-10-01','действующий','актуальная','да',$2,$3),
        ($1,'REG','REG-L','F1002','2026-10-01','действующий','актуальная','да',$2,$3) returning id`,[prefix,prefix+' A',date])
    const ids = rows.map(r => r.id).sort((a,b) => a-b)
    try { return await run(db,api,prefix,ids) }
    finally {
      // Only fixture-owned rows/records are removed. A failed assertion must also release the writer lock.
      await db.query("delete from generated_documents where type='system:lnkRequest' and title=any($1::text[])",[[prefix+' A',prefix+' B']])
      await db.query('delete from weld_joints where id=any($1::int[])',[ids])
    }
  })
}

function grid(prefix: string) {
  return {type,startRow:0,endRow:100,sortModel:[],rowGroupCols:[],groupKeys:[],columnFilters:{},search:prefix}
}

async function split(tx: SystemDocumentSequenceTransaction, api: typeof import('../../src/server/system-document-index'), id: number, title: string) {
  // Same connection/transaction as the actual weld change, under the writer's ordinary type lock.
  await api.lockSystemDocumentIndex(tx,type)
  const [previous] = await tx.select().from(table).where(eq(table.id,id))
  const [current] = await tx.update(table).set({vikRequest:title}).where(eq(table.id,id)).returning()
  await api.syncSystemDocumentsForWeldChangesInTransaction(tx,[current],new Map([[id,previous]]),{documentNamesOnly:true})
}

async function blocked(db: Client) {
  await db.query('select pg_stat_clear_snapshot()')
  const {rows:[r]} = await db.query(`select count(*)::int n from pg_stat_activity where datname=current_database()
    and wait_event_type='Lock' and wait_event='advisory' and pg_backend_pid()=any(pg_blocking_pids(pid))`)
  return r.n as number
}

test('published system document grid and facets finish while a split is uncommitted; multi-query summaries keep one committed membership', async () => {
  await fixture(async (db,api,prefix,ids) => {
    const orm = drizzle(db,{schema})
    await orm.transaction(async tx => {
      const source = await tx.select().from(table).where(inArray(table.id,ids))
      await api.syncSystemDocumentsForWeldChangesInTransaction(tx,source,new Map(),{documentNamesOnly:true})
    })
    const request = grid(prefix)
    const readGrid = () => api.loadIndexedSystemDocumentHistoryGrid(request)
    const facets = () => api.loadIndexedSystemDocumentHistoryFilterOptions({type,columnFilters:{},fieldKey:'title',search:prefix})
    const summaries = async () => (await api.loadSystemDocumentSummaries(type)).filter(d=>d.title.startsWith(prefix))
      .map(d=>({title:d.title,ids:[...d.rowIds].sort((a,b)=>a-b)})).sort((a,b)=>a.title.localeCompare(b.title))
    // Includes first-use initialization when the suite entered with an older marker.
    expect((await readGrid()).total).toBe(1)
    let reads: Promise<[Awaited<ReturnType<typeof readGrid>>,Awaited<ReturnType<typeof facets>>]> | undefined
    try {
      await orm.transaction(async tx => {
        await split(tx,api,ids[1],prefix+' B')
        let finished = false
        const work = Promise.all([readGrid(),facets()]).finally(()=>{ finished = true })
        reads = work
        void work.catch(()=>{})
        // The baseline produces an advisory-lock waiter. No duration threshold stands in for lock ownership.
        await expect.poll(async () => finished ? 'completed' : (await blocked(db)) ? 'blocked' : 'starting')
          .not.toBe('starting')
        expect(finished, 'published registry reads were queued behind an uncommitted writer').toBe(true)
        const [old,options] = await work
        expect(old.total).toBe(1)
        expect(old.rows).toEqual([expect.objectContaining({title:prefix+' A',rowCount:2})])
        expect(options.options.map(o=>o.value)).toEqual([prefix+' A'])
      })
    } finally { if (reads) await Promise.allSettled([reads]) }
    const divided = [{title:prefix+' A',ids:[ids[0]]},{title:prefix+' B',ids:[ids[1]]}]
    expect((await readGrid()).total).toBe(2)
    expect(await summaries()).toEqual(divided)

    const snapshot = await readAcrossCommittedWrite(summaries, text => text.includes('from "generated_documents"'), async () => {
      await orm.transaction(async tx => {
        await tx.execute(sql`set local lock_timeout='3s'`)
        await split(tx,api,ids[1],prefix+' A')
      })
    })
    expect(snapshot).toEqual(divided)
    expect(await summaries()).toEqual([{title:prefix+' A',ids}])
  })
})

for (const outcome of ['commit','rollback'] as const) {
  test('cold system document read waits for index publication after '+outcome, async () => {
    await fixture(async (db,api,prefix,ids) => {
      const previous = (await db.query('select value,updated_at from app_settings where key=$1',[key])).rows[0]
      const marker = async () => (await db.query('select value,xmin::text as version from app_settings where key=$1',[key])).rows[0]
      const request = grid(prefix)
      let read: ReturnType<typeof api.loadIndexedSystemDocumentHistoryGrid> | undefined
      try {
        if (outcome === 'commit') await db.query('delete from app_settings where key=$1',[key])
        else await db.query(`insert into app_settings(key,value) values($1,'obsolete-e2e') on conflict(key) do update set value=excluded.value`,[key])
        const abort = new Error('test publisher rollback')
        let pending!: { value:string; version:string }
        try {
          await drizzle(db,{schema}).transaction(async tx => {
            // The real preflight has rebuilt the index, but its version and links are still private.
            await api.prepareSystemDocumentHistoryOutput(tx,request)
            pending = await marker()
            expect(pending.value).toBeTruthy()
            expect(pending.value).not.toBe('obsolete-e2e')
            read = api.loadIndexedSystemDocumentHistoryGrid(request)
            void read.catch(()=>{})
            await expect.poll(()=>blocked(db)).toBeGreaterThan(0)
            if (outcome === 'rollback') throw abort
          })
        } catch (error) { if (error !== abort) throw error }
        const result = await read!
        expect(result.total).toBe(1)
        expect(result.rows).toEqual([expect.objectContaining({title:prefix+' A',rowCount:2})])
        const current = await marker()
        expect(current.value).toBe(pending.value)
        // Rechecking under the lock avoids a second rebuild after commit. After rollback, the waiting caller must publish its own version.
        expect(current.version === pending.version).toBe(outcome === 'commit')
        const membership = await db.query(`select a.weld_joint_id from generated_document_weld_joints a
          join generated_documents d on d.id=a.document_id where d.type='system:lnkRequest' and d.title=$1 order by a.weld_joint_id`,[prefix+' A'])
        expect(membership.rows.map(r=>r.weld_joint_id)).toEqual(ids)
      } finally {
        if (read) await Promise.allSettled([read])
        if (previous) await db.query(`insert into app_settings(key,value,updated_at) values($1,$2,$3)
          on conflict(key) do update set value=excluded.value,updated_at=excluded.updated_at`,[key,previous.value,previous.updated_at])
        else await db.query('delete from app_settings where key=$1',[key])
      }
    })
  })
}
