// Compare the three disposable copies at the boundary between browser rounds.
// Each connection stays read-only. Operational timestamps are expected to differ.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import pg from 'pg'

const root = await realpath(process.argv[2])
const temporary = await realpath(tmpdir())
assert.equal(dirname(root),temporary)
assert.match(basename(root),/^wj-system-scale-500000-[a-zA-Z0-9]+$/)
const output = resolve(process.argv[3])
const outputParent = await realpath(dirname(output))
assert(outputParent.startsWith(temporary+sep) || outputParent.startsWith('/private/tmp/'))
const editions = ['candidate','previous','reference']
const summaries = []
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
for (const edition of editions) {
  const dir = join(root,edition)
  const owner = JSON.parse(await readFile(join(dir,'owner.json'),'utf8'))
  const fixture = JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'))
  const settings = JSON.parse(await readFile(join(dir,'env.json'),'utf8'))
  const database = 'welding_tracker_500k_'+edition+'_e2e'
  assert.equal(owner.name,database)
  assert.equal(Number(owner.oid),Number(settings.E2E_EXPECTED_DB_OID))
  assert.equal(settings.DATABASE_URL,'postgresql://welding:welding@127.0.0.1:5432/'+database)
  const db = new pg.Client({connectionString:settings.DATABASE_URL,options:'-c default_transaction_read_only=on -c statement_timeout=30000'})
  await db.connect()
  try {
    const identity = (await db.query(`select current_database() name, oid::text oid,
      current_setting('default_transaction_read_only') read_only from pg_database where datname=current_database()`)).rows[0]
    assert.deepEqual(identity,{name:database,oid:String(owner.oid),read_only:'on'})
    await db.query('begin isolation level repeatable read read only')
    const totals=(await db.query(`select (select count(*)::int from weld_joints) joints,
      (select count(*)::int from generated_documents) documents`)).rows[0]
    const added=(await db.query(`select joint,weld_date::text from weld_joints
      where line='AGS-L-00001' and joint ~ '^F91[0-9]{4}$' order by joint`)).rows
    assert.equal(totals.joints-added.length,500000)
    const prefix = (await db.query(`select count(*)::int count, min(joint) first, max(joint) last,
      md5(string_agg(id::text,',' order by id)) member_hash,
      count(*) filter(where project_title='АГС второй проект')::int second_project
      from weld_joints where joint like 'F00000001%'`)).rows[0]
    assert.equal(prefix.count,8000)
    assert.equal(prefix.second_project,80)
    const anchor = (await db.query(`select id,joint,isometry,line,project_title,subtitle_code,line_program_id,weld_date::text,
      has_rk,has_vik,has_pvk,has_tvmt from weld_joints where id=$1`,[fixture.scenarios.joint.id])).rows[0]
    assert.equal(anchor.joint,'F000000018001')
    const assigned = (await db.query(`select id,joint,has_pvk from weld_joints where line='AGS-L-00003'
      and project_title='АГС второй проект' and joint like 'F%' and has_pvk='да' order by id`)).rows
    const documents = (await db.query(`select d.type,d.title,d.row_count,
      array_agg(r.weld_joint_id order by r.weld_joint_id) members from generated_documents d
      join generated_document_weld_joints r on r.document_id=d.id
      where (d.type='weldingJournal' and d.title like 'AGS-JSR2-9001%')
        or (d.type='checklist' and d.title like 'AGS-AUDIT-%')
        or (d.type='system:lnkRequest' and d.title='AGS-NK-9001')
      group by d.id order by d.type,d.title`)).rows
    assert.equal(documents.filter(d=>d.title.startsWith('AGS-JSR2-9001')).length,11)
    assert.equal(documents.find(d=>d.title==='AGS-NK-9001')?.members.length,2)
    const newDocuments = (await db.query(`select d.type,d.title,d.row_count,
      array_agg(r.weld_joint_id order by r.weld_joint_id) members from generated_documents d
      left join generated_document_weld_joints r on r.document_id=d.id
      where d.created_at > timestamptz '2026-11-02T09:10:11Z'
      group by d.id order by d.type,d.title`)).rows
    const dispatcher = (await db.query(`select source_revision,computed_revision,full_rebuild,dirty_scopes from dispatcher_task_index_state where id=1`)).rows[0]
    const dispatcherReady = dispatcher.computed_revision===dispatcher.source_revision && !dispatcher.full_rebuild && JSON.parse(dispatcher.dirty_scopes).length===0
    const scheme = fixture.scenarios.scheme
    const drawing = {}
    for (const table of ['line_scheme_points','line_scheme_dimensions','line_scheme_annotations']) {
      drawing[table] = (await db.query(`select count(*)::int count,md5(string_agg(row_to_json(r)::text,'|' order by r.id)) digest
        from ${table} r where revision_id=$1`,[scheme.revision])).rows[0]
    }
    const hashes = {}
    for (const [folder,key] of [['schemes',scheme.fileKey],['templates',fixture.scenarios.journalTemplate.key]]) {
      const file = await realpath(join(dir,folder,key))
      assert(file.startsWith(join(dir,folder)+sep))
      hashes[folder] = sha256(await readFile(file))
    }
    assert.equal(hashes.schemes,scheme.sha256)
    await db.query('commit')
    summaries.push({edition,dispatcher,matched:{totals,added,prefix,anchor,assigned,documents,newDocuments,dispatcherReady,drawing,hashes}})
  } finally { await db.end() }
}
await writeFile(join(outputParent,basename(output)),JSON.stringify(summaries,null,2),{flag:'wx',mode:0o600})
for (const check of summaries) {
  assert.equal(check.matched.dispatcherReady,true,check.edition+' dispatcher still dirty')
  assert.deepEqual(check.matched,summaries[0].matched,check.edition+' differs from candidate')
}
console.log('Three read-only fixture snapshots matched.')
