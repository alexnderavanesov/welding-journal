import assert from 'node:assert/strict'
import type { Client } from 'pg'
import { E2E_DATABASE_NAME, E2E_DATABASE_URL, withE2eDatabase } from './database'

const count = 200001
const prefix = 'E2E mixed history '
const types = ['checklist', 'zni', 'custom1', 'custom2', 'weldingJournal']
// Slot five represents historical manual journals, with their stored membership.
// Automatic per-line journals and system documents retain their own lifecycle.
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

type Registry = { type: string; documents: number; links: number; multi: number }
export type MixedDocumentProfile = {
  databaseOid: number
  maxJointId: number
  firstDocumentId: number
  lastDocumentId: number
  registries: Registry[]
  documents: number
  links: number
}

export async function assertMixedDatabase(db: Client) {
  assert.equal(process.env.DATABASE_URL, E2E_DATABASE_URL)
  const { rows: [target] } = await db.query('select current_database() as name, oid from pg_database where datname=current_database()')
  assert.equal(target.name, E2E_DATABASE_NAME)
  if (process.env.E2E_EXPECTED_DB_OID) assert.equal(target.oid, Number(process.env.E2E_EXPECTED_DB_OID))
  return target.oid as number
}

async function registries(db: Client, first: number, last: number) {
  return (await db.query<Registry>(`select type, count(*)::int as documents, sum(row_count)::int as links,
    count(*) filter (where row_count>1)::int as multi from generated_documents
    where id between $1 and $2 group by type order by type`, [first, last])).rows
}

const startingRegistries = {
  requests: { documents: 200, links: 400 },
  journals: { documents: 2000, links: 10000 },
  empty: { documents: 0, links: 0 },
}

export async function seedMixedDocumentProfile(source: keyof typeof startingRegistries = 'requests'): Promise<MixedDocumentProfile> {
  const profile = await withE2eDatabase(async db => {
    const oid = await assertMixedDatabase(db)
    await db.query('begin')
    try {
      const { rows: [before] } = await db.query(`select
        (select count(*)::int from weld_joints) as welds, (select max(id) from weld_joints) as last_joint,
        (select count(*)::int from generated_documents) as docs,
        (select coalesce(max(id),0) from generated_documents) as last_doc,
        (select count(*)::int from generated_document_weld_joints) as links`)
      assert.equal(before.welds, count)
      assert.deepEqual({ documents: before.docs, links: before.links }, startingRegistries[source])
      await db.query(`create temp table mixed_history_welds on commit drop as
        select id, (row_number() over(order by id)-1)::int as n, weld_date,
          coalesce(existing.memberships,0) as memberships
        from weld_joints left join (
          select weld_joint_id,count(*)::int as memberships from generated_document_weld_joints group by weld_joint_id
        ) existing on existing.weld_joint_id=weld_joints.id`)
      const { rows: [sources] } = await db.query('select max(memberships) as max, sum(memberships)::int as links from mixed_history_welds')
      assert.equal(sources.max, before.links ? 1 : 0)
      assert.equal(sources.links, before.links)
      await db.query('create unique index on mixed_history_welds(n)')
      await db.query('analyze mixed_history_welds')
      // Batches end on a multiple of 20 so paired checklist members (1,2;
      // 21,22; ...) are always inserted in the same statement.
      for (let upper = 20000; upper < count; upper += 20000) {
        const lower = upper === 20000 ? 0 : upper - 19999
        await db.query(`with positions as materialized (
          select w.id, w.weld_date, ($3::text[])[slot] as type,
            1 + w.n - case when slot=1 and w.n%20=2 then 1 else 0 end as number
          from mixed_history_welds w cross join lateral generate_series(1,4+w.n%2-w.memberships) as slots(slot)
          where w.n between $1 and $2
        ), documents as (
          insert into generated_documents(type,title,file_name,mime_type,document_number,row_count,period_from,period_to,created_at,updated_at)
          select type,$4||type||' '||number,$4||type||' '||number||'.xlsx',$5,number,count(*)::int,
            min(weld_date),max(weld_date),date '2026-10-01'+(number%28),date '2026-10-01'+(number%28)
          from positions group by type,number returning id,type,document_number
        ) insert into generated_document_weld_joints(document_id,weld_joint_id)
          select d.id,p.id from positions p join documents d on d.type=p.type and d.document_number=p.number`,
        [lower, upper, types, prefix, mime])
      }
      await db.query('analyze generated_documents')
      await db.query('analyze generated_document_weld_joints')
      const firstDocumentId = before.last_doc + 1
      const { rows: [bounds] } = await db.query('select max(id) as last from generated_documents')
      const rows = await registries(db, firstDocumentId, bounds.last)
      const documents = before.docs + rows.reduce((total, row) => total + row.documents, 0)
      const links = before.links + rows.reduce((total, row) => total + row.links, 0)
      assert.deepEqual(rows.map(row => row.type), [...types].sort())
      assert.equal(links, 900004)
      assert.equal(documents, links - 10000 - (before.links - before.docs))
      assert.ok(documents >= count * 4 && documents <= count * 5)
      const result = { databaseOid: oid, maxJointId: before.last_joint as number, firstDocumentId,
        lastDocumentId: bounds.last as number, registries: rows, documents, links }
      await db.query('commit')
      return result
    } catch (error) { await db.query('rollback'); throw error }
  })
  try {
    const actual = await verifyMixedDocumentProfile(profile)
    assert.equal(actual.documents, profile.documents)
    assert.equal(actual.links, profile.links)
  } catch (error) {
    await cleanupMixedDocumentProfile(profile)
    throw error
  }
  return profile
}

/** Verify all original welds, including the setup joint. Later imported welds
 * have their own workflow. Splitting a real system request can change its id
 * and document count while retaining one such membership on each source weld. */
export async function verifyMixedDocumentProfile(profile: MixedDocumentProfile) {
  return withE2eDatabase(async db => {
    assert.equal(await assertMixedDatabase(db), profile.databaseOid)
    const { rows: [facts] } = await db.query(`with original as (
        select id, vik_request, project_title, (row_number() over(order by id)-1)::int as n from weld_joints where id <= $1
      ), memberships as (
        select w.n, count(d.id)::int as total,
          count(d.id) filter(where d.id not between $2 and $3)::int as existing,
          bit_or(1 << (array_position($4::text[],d.type)-1)) filter(where d.id between $2 and $3) as mask,
          bool_and(case when d.id not between $2 and $3 then case d.type
              when 'system:lnkRequest' then d.title is not distinct from w.vik_request
              when 'weldingJournal' then d.title is not distinct from w.project_title
              else false end
            else d.document_number = 1+w.n-case when d.type='checklist' and w.n%20=2 then 1 else 0 end
             and d.row_count=case when d.type='checklist' and w.n%20 in (1,2) then 2 else 1 end
             and d.title=$5||d.type||' '||d.document_number and d.file_name=d.title||'.xlsx' end) as correct
        from original w left join generated_document_weld_joints a on a.weld_joint_id=w.id
        left join generated_documents d on d.id=a.document_id group by w.n
      ) select count(*)::int as welds, count(*) filter(where total=4)::int as four,
        count(*) filter(where total=5)::int as five, sum(total)::int as links,
        count(*) filter(where total<>4+n%2 or existing not between 0 and 1
          or mask is distinct from ((1 << (4+n%2-existing))-1) or correct is not true)::int as wrong
      from memberships`, [profile.maxJointId, profile.firstDocumentId, profile.lastDocumentId, types, prefix])
    assert.deepEqual(facts, { welds: count, four: 100001, five: 100000, links: profile.links, wrong: 0 })
    assert.deepEqual(await registries(db, profile.firstDocumentId, profile.lastDocumentId), profile.registries)
    const { rows: [totals] } = await db.query<{ documents: number; links: number; welds: number }>(`select
      (select count(*)::int from generated_documents) as documents,
      (select count(*)::int from generated_document_weld_joints) as links,
      (select count(*)::int from weld_joints) as welds`)
    const { rows: byRegistry } = await db.query<Registry & { wrong: number }>(`select d.type, count(*)::int as documents,
      coalesce(sum(a.members),0)::int as links, count(*) filter(where a.members>1)::int as multi,
      count(*) filter(where coalesce(a.members,0)<>d.row_count)::int as wrong
      from generated_documents d left join (select document_id,count(*) as members
        from generated_document_weld_joints group by document_id) a on a.document_id=d.id group by d.type order by d.type`)
    assert.ok(byRegistry.every(row => row.wrong === 0))
    assert.equal(byRegistry.reduce((n, row) => n + row.documents, 0), totals.documents)
    assert.equal(byRegistry.reduce((n, row) => n + row.links, 0), totals.links)
    assert.ok(totals.documents >= count*4 && totals.documents <= count*5)
    console.log(JSON.stringify({ phase: 'mixed document profile', ...totals, originalJoints: facts.welds,
      fourDocumentJoints: facts.four, fiveDocumentJoints: facts.five, byRegistry }))
    return { ...totals, byRegistry }
  })
}

/** Only used by suites that reuse their disposable database for another test. */
export async function cleanupMixedDocumentProfile(profile: MixedDocumentProfile) {
  await withE2eDatabase(async db => {
    assert.equal(await assertMixedDatabase(db), profile.databaseOid)
    await db.query('begin')
    try {
      const bounds = [profile.firstDocumentId, profile.lastDocumentId, prefix]
      await db.query(`delete from generated_document_weld_joints a using generated_documents d
        where a.document_id=d.id and d.id between $1 and $2 and starts_with(d.title,$3)`, bounds)
      await db.query('delete from generated_documents where id between $1 and $2 and starts_with(title,$3)', bounds)
      await db.query('commit')
    } catch (error) { await db.query('rollback'); throw error }
  })
}
