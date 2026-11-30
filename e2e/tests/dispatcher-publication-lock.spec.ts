import { expect, test } from '@playwright/test'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import pg from 'pg'
import { lockWeldJointWritesForDispatcherReplacement } from '../../src/server/dispatcher-task-index'
import { E2E_DATABASE_URL } from '../database'

function publicationLock(client: pg.Client) {
  return lockWeldJointWritesForDispatcherReplacement({ execute(statement: SQL) {
    const query = new PgDialect().sqlToQuery(statement)
    return client.query(query.sql, query.params)
  } } as never)
}

for (const first of ['publisher', 'writer'] as const) {
  test(`пересчёт и изменение стыка не блокируют друг друга циклически: первым ${first}`, async () => {
    const publisher = new pg.Client({ connectionString: E2E_DATABASE_URL })
    const writer = new pg.Client({ connectionString: E2E_DATABASE_URL })
    const observer = new pg.Client({ connectionString: E2E_DATABASE_URL })
    let pending: Promise<unknown> | undefined
    await Promise.all([publisher.connect(), writer.connect(), observer.connect()])
    try {
      await publisher.query('begin'); await writer.query('begin')
      await publisher.query("set local statement_timeout='5s'")
      await writer.query("set local statement_timeout='5s'")
      const pid = async (client: pg.Client) => Number((await client.query('select pg_backend_pid() as pid')).rows[0].pid)
      const publisherPid = await pid(publisher), writerPid = await pid(writer)
      const waitForLock = async (id: number) => expect.poll(async () => Number((await observer.query(
        "select count(*) from pg_locks where pid=$1 and locktype='relation' and not granted", [id],
      )).rows[0].count), { timeout: 2000 }).toBeGreaterThan(0)
      if (first === 'publisher') {
        await publicationLock(publisher)
        pending = (async () => {
          await writer.query('select id from weld_joints where id=1 for update')
          await writer.query('update weld_joints set final_status=final_status where id=1')
        })()
        void pending.catch(() => {})
        await waitForLock(writerPid)
        // Reading reports must stay possible during publication.
        expect((await observer.query('select id from weld_joints where id=1')).rowCount).toBe(1)
        await publisher.query('update weld_joints set final_status=final_status where id=1')
        await publisher.query('rollback')
        await pending
      } else {
        await writer.query('select id from weld_joints where id=1 for update')
        pending = publicationLock(publisher)
        void pending.catch(() => {})
        await waitForLock(publisherPid)
        // The queued publisher must not prevent an existing writer upgrading
        // its ROW SHARE lock to ROW EXCLUSIVE and finishing its transaction.
        await writer.query('update weld_joints set final_status=final_status where id=1')
        await writer.query('rollback')
        await pending
        await publisher.query('update weld_joints set final_status=final_status where id=1')
      }
    } finally {
      await Promise.allSettled([publisher.query('rollback'), writer.query('rollback')])
      await pending?.catch(() => {})
      await Promise.all([publisher.end(), writer.end(), observer.end()])
    }
  })
}

test('cached continuation metadata follows the PostgreSQL tuple visible in each snapshot', async () => {
  const { drizzle } = await import('drizzle-orm/node-postgres')
  const { readDispatcherPublication } = await import('../../src/server/dispatcher-publication-read')
  const { serializeDispatcherTaskIndexPayload } = await import('../../src/lib/dispatcher-task-index-payload')
  const reader = new pg.Client({ connectionString: E2E_DATABASE_URL })
  const writer = new pg.Client({ connectionString: E2E_DATABASE_URL })
  // An isolated copy lets both sessions see genuine committed versions while
  // leaving the suite's dispatcher state and revision untouched.
  const schema = 'publication_' + (await import('node:crypto')).randomUUID().replaceAll('-', '')
  await Promise.all([reader.connect(), writer.connect()])
  try {
    await writer.query(`create schema ${schema}`)
    for (const client of [reader, writer]) await client.query(`set search_path to ${schema}, public`)
    await writer.query('create table dispatcher_task_index_state (like public.dispatcher_task_index_state including all)')
    const link = (sourceRowId: number, target: number) => ({ kind: 'repeated-joint' as const, sourceRowId, sourceJoint: 'S',
      targetJoints: ['SR'], targetRowIds: [target], projectTitle: 'P', subtitleCode: 'S', line: 'L' })
    const payload = (target: number) => serializeDispatcherTaskIndexPayload([], [link(2, 7), link(1, 3), link(1, target)])
    await writer.query('insert into dispatcher_task_index_state(id,repeated_tasks) values(1,$1)', [payload(400)])
    const read = (client: pg.Client) => readDispatcherPublication(drizzle(client), [{ id: 1 }])
    await reader.query('begin transaction isolation level repeatable read read only')
    const first = await read(reader)
    expect(first?.chainContinuations).toEqual([link(1, 400)])
    first!.chainContinuations[0].targetRowIds[0] = 100
    expect((await read(reader))?.chainContinuations).toEqual([link(1, 400)])
    // All application revision and timestamp values deliberately stay identical.
    await writer.query('update dispatcher_task_index_state set repeated_tasks=$1 where id=1', [payload(500)])
    expect((await read(writer))?.chainContinuations).toEqual([link(1, 500)])
    expect((await read(reader))?.chainContinuations).toEqual([link(1, 400)])
    await reader.query('commit')
    expect((await read(reader))?.chainContinuations).toEqual([link(1, 500)])
    for (const invalid of ['[]', '{"version":"bad","chainContinuations":null}', 'broken']) {
      await writer.query('update dispatcher_task_index_state set repeated_tasks=$1 where id=1', [invalid])
      expect(await read(reader)).toMatchObject({ version: 0, chainContinuations: [] })
    }
  } finally {
    await reader.end()
    try { await writer.query(`drop schema if exists ${schema} cascade`) } finally { await writer.end() }
  }
})

test('открытие картины переиспользует заголовок и показывает публикацию из снимка карточки', async () => {
  const { ensureDispatcherTaskIndexFresh } = await import('../../src/server/dispatcher-task-index')
  const { serializeDispatcherTaskIndexPayload } = await import('../../src/lib/dispatcher-task-index-payload')
  const { listWeldJointChain } = await import('../../src/server/weld-read')
  const { asE2eOwner } = await import('../with-owner-access')
  const { withE2eDatabase } = await import('../database')
  const { readAcrossCommittedWrite } = await import('../interleaved-read')
  const open = asE2eOwner(listWeldJointChain, 'welding.view')
  const original = await ensureDispatcherTaskIndexFresh()

  await withE2eDatabase(async writer => {
    const { rows: [joint] } = await writer.query("select id,joint from weld_joints where line='E2E-L1' order by id limit 1")
    const read = () => open({ data: { id: joint.id } })
    const publish = (target: number) => writer.query('update dispatcher_task_index_state set repeated_tasks=$1 where id=1', [
      serializeDispatcherTaskIndexPayload([], [{ kind: 'repeated-joint', sourceRowId: joint.id, sourceJoint: joint.joint,
        targetJoints: ['F1R1'], targetRowIds: [target], projectTitle: 'E2E проект', subtitleCode: 'E2E-001', line: 'E2E-L1' }]),
    ])
    try {
      await publish(101)
      expect((await read()).record?.chainContinuation?.targetRowIds).toEqual([101])
      const reads: string[] = []
      const result = await readAcrossCommittedWrite(read, statement => {
        if (statement.includes('repeated_tasks')) reads.push(statement)
        return statement.includes('pg_relation_filenode')
      }, () => publish(102))
      expect(reads).toHaveLength(1)
      // An unchanged tuple sends a SQL NULL instead of the complete task JSON.
      expect(reads[0]).toMatch(/then null else [^;]*?repeated_tasks/i)
      expect(result.record?.chainContinuation?.targetRowIds).toEqual([102])
      expect(result).toEqual(await read())
    } finally {
      await writer.query('update dispatcher_task_index_state set repeated_tasks=$1 where id=1', [original.repeatedTasks])
    }

    // A stale publication still schedules the normal background calculation.
    await writer.query('update dispatcher_task_index_state set source_revision=source_revision+1 where id=1')
    try {
      await read()
      await expect.poll(async () => (await writer.query(
        'select source_revision=computed_revision as fresh from dispatcher_task_index_state where id=1',
      )).rows[0].fresh).toBe(true)
    } finally { await ensureDispatcherTaskIndexFresh() }
  })
})
