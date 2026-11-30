/** Copy complete selected lines and their control history from the verified
 * local 500k template into a fresh, separately owned comparison database.
 * Use scale-stat-small, scale-stat-medium, scale-stat-edge or scale-stat-edge-large.
 * node --import tsx e2e/prepare-statistics-comparison.ts TEMPLATE_DIR
 * To retire that separate copy, pass its own receipt directory and the trailing argument cleanup. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import pg from 'pg'
import { E2E_ADMIN_DATABASE_URL, E2E_DATABASE_NAME, E2E_DATABASE_URL, assertSafeE2eDatabaseUrl, withE2eDatabase, dropE2eDatabase } from './database'

const profile=process.env.E2E_DATABASE_PROFILE
const counts:Record<string,number>={'scale-stat-small':400,'scale-stat-medium':20000,'scale-stat-edge':6000,'scale-stat-edge-large':42000}
assert.ok(profile && Object.hasOwn(counts,profile))
assert.equal(execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim(),'main')
const count=counts[profile]
const edgeFixture=profile==='scale-stat-edge'||profile==='scale-stat-edge-large'
const temp=await realpath(tmpdir()), sourceDir=await realpath(process.argv[2])
assert.equal(dirname(sourceDir),temp)
if(process.argv[3]==='cleanup'){
  assert.match(basename(sourceDir),new RegExp('^wj-statistics-comparison-'+count+'-[A-Za-z0-9]+$'))
  assert.equal((await stat(sourceDir)).mode & 0o077,0)
  const receipt=JSON.parse(await readFile(join(sourceDir,'owner.json'),'utf8'))
  assert.equal(receipt.name,E2E_DATABASE_NAME)
  assert(Number.isSafeInteger(receipt.oid)&&receipt.oid>0)
  const local=new URL(E2E_ADMIN_DATABASE_URL)
  assert.equal(local.hostname,'127.0.0.1');assert.equal(local.port,'5432');assert.equal(local.pathname,'/postgres')
  const admin=new pg.Client({connectionString:local.href})
  await admin.connect()
  try{
    const {rows:[current]}=await admin.query('select datname as name,oid from pg_database where datname=$1',[E2E_DATABASE_NAME])
    assert.deepEqual(current,receipt,'Preserve a replacement or missing database')
    await admin.query('drop database '+E2E_DATABASE_NAME)
    await unlink(join(sourceDir,'env.json'))
    console.log(JSON.stringify({dropped:receipt}))
  }finally{await admin.end()}
  process.exit(0)
}
assert.equal(process.argv[3],undefined)
assert.match(basename(sourceDir),/^wj-system-scale-500000-[A-Za-z0-9]+$/)
assert.equal((await stat(sourceDir)).mode & 0o077,0)
const sourceIdentity=JSON.parse(await readFile(join(sourceDir,'owner.json'),'utf8'))
assert.equal(sourceIdentity.name,'welding_tracker_500k_template_e2e')
assert.ok(Number.isSafeInteger(sourceIdentity.oid)&&sourceIdentity.oid>0)
const sourceUrl=new URL(E2E_ADMIN_DATABASE_URL)
assert.equal(sourceUrl.hostname,'127.0.0.1');assert.equal(sourceUrl.port,'5432')
sourceUrl.pathname='/'+sourceIdentity.name
assertSafeE2eDatabaseUrl(E2E_DATABASE_URL)
Object.assign(process.env,{DATABASE_URL:E2E_DATABASE_URL,WELDING_ENV_LOADED:'1'})
const source=new pg.Client({connectionString:sourceUrl.href,options:'-c default_transaction_read_only=on'})
const directory=await mkdtemp(join(temp,'wj-statistics-comparison-'+count+'-'))
const identitySql='select current_database() as name, oid from pg_database where datname=current_database()'
await source.connect()
try {
  assert.deepEqual((await source.query(identitySql)).rows[0],sourceIdentity)
  await source.query('begin isolation level repeatable read read only')
  await (await import('./global-setup')).default()
  const copied:Record<string,number>={}
  let edge:Record<string,number>|undefined
  await withE2eDatabase(async target=>{
    const identity=(await target.query(identitySql)).rows[0]
    assert.equal(identity.name,E2E_DATABASE_NAME)
    await target.query('begin')
    try {
      assert.equal((await target.query('select count(*)::int n from weld_joints')).rows[0].n,1)
      assert.equal((await target.query("delete from weld_joints where project_title='E2E проект' and joint='F1' and line='E2E-L1'")).rowCount,1)
      const ordinary=(await source.query("select id from line_programs where line like 'AGS-L-%' order by line")).rows.map(r=>r.id as number)
      const chosen=count===400?[...ordinary.slice(0,3),ordinary.at(-1)!]:edgeFixture?[...ordinary.slice(0,10),...ordinary.slice(10-count/100)]:[
        (await source.query("select id from line_programs where line='AGS-HEAVY-4000-A'")).rows[0].id,
        ...ordinary.slice(0,10),...ordinary.slice(-150),
      ]
      const ids=(await source.query('select id from weld_joints where line_program_id=any($1) order by id',[chosen])).rows.map(r=>r.id as number)
      assert.equal(ids.length,count)
      // The copying connection only ever reads the immutable template. A batch
      // is small enough for complete JSON, including the longest text fields.
      async function copy(table:string,where:string,params:unknown[]) {
        const {rows:[{data,n}]}=await source.query(`select json_agg(t)::text data,count(*)::int n from (select * from ${table} where ${where}) t`,params)
        copied[table]=(copied[table]??0)+n
        if (n) assert.equal((await target.query(`insert into ${table} select * from json_populate_recordset(null::${table},$1::json)`,[data])).rowCount,n)
      }
      await copy('line_programs','id=any($1)',[chosen])
      await copy('welder_stamps',"naks_stamp ~ '^[QR][0-9]{3}$'",[])
      for(let i=0;i<ids.length;i+=500) await copy('weld_joints','id=any($1)',[ids.slice(i,i+500)])
      for(const table of ['pre_heat_treatment_controls','psto_repeat_cycles','duplicate_controls','weld_joint_program_states']) {
        for (let i=0;i<ids.length;i+=500) await copy(table,'weld_joint_id=any($1)',[ids.slice(i,i+500)])
      }
      // Extra stored duplicates, a blank weld date and unofficial status
      // exercise factual/non-factual branches absent in the bulk template.
      await target.query(`insert into duplicate_controls(weld_joint_id,method,result,control_date,conclusion,conclusion_date)
        values($1,'РК','не годен','2026-10-03','STAT-РК-001','2026-10-04'),($1,'РК','годен','2026-10-05','STAT-РК-002','2026-10-06')`,[ids.at(-3)])
      await target.query('update weld_joints set weld_date=null where id=$1',[ids.at(-2)])
      await target.query("update weld_joints set officiality='неофициальный' where id=$1",[ids.at(-1)])
      for(const table of ['weld_joints','line_programs','welder_stamps','pre_heat_treatment_controls','psto_repeat_cycles','duplicate_controls']) {
        await target.query(`select setval(pg_get_serial_sequence($1,'id'),coalesce(max(id),1),count(*)>0) from ${table}`,[table])
      }
      if(edgeFixture){
        // PostgreSQL places blank dates first in the production DESC order.
        // Put a same-name rejected occurrence at the far end, past every batch.
        const project='E2E AG Grid scale 2026-11-07'
        const {rows}=await target.query(`insert into weld_joints(project_title,subtitle_code,line,joint,connection_type,
          weld_date,officiality,revision_actuality,isometry,wdi,d1,d2,t1,t2,has_rk,rk_result)
          values ($1,'EDGE','Line Hist','F98761','С17',null,'официальный','актуальная','waiting',1,108,108,4,4,null,null),
            ($2,' edge ',' line hist ','f98761','С17','2000-01-01','неофициальный','актуальная','rejected',1,108,108,4,4,'да','годен'),
            ($1,'EDGE','Other line','F98761','С17',null,'официальный','актуальная','other',1,108,108,4,4,null,null),
            ($1,'EDGE','Cross type','F98762','С17',null,'официальный','актуальная','cross',1,108,108,4,4,null,null),
            ($2,' edge ',' cross type ','f98762','Т1','2000-01-01','неофициальный','актуальная','support',1,108,108,4,4,'да','вырез')
          returning id,isometry`,[project,' '+project.toLowerCase()+' '])
        const edgeRows:Record<string,number>=Object.fromEntries(rows.map(r=>[r.isometry,r.id]))
        assert.deepEqual(Object.keys(edgeRows).sort(),['cross','other','rejected','support','waiting'])
        assert(Number.isSafeInteger(edgeRows.rejected) && edgeRows.rejected>0)
        edge=edgeRows
        await target.query(`insert into duplicate_controls(weld_joint_id,method,result,control_date) values($1,'РК','ремонт','2000-01-02')`,[edge.rejected])
      }
      await target.query('commit')
    } catch(error){await target.query('rollback');throw error}
    await writeFile(join(directory,'owner.json'),JSON.stringify(identity),{mode:0o600})
    await writeFile(join(directory,'env.json'),JSON.stringify({DATABASE_URL:E2E_DATABASE_URL,E2E_DATABASE_PROFILE:profile,
      E2E_EXPECTED_DB_OID:String(identity.oid)}),{mode:0o600})
    const actualCount=(await target.query('select count(*)::int n from weld_joints')).rows[0].n
    assert.equal(actualCount,count+(edge?Object.keys(edge).length:0))
    await writeFile(join(directory,'manifest.json'),JSON.stringify({identity,sourceIdentity,count:actualCount,copied,additionalDuplicateControls:edge?3:2,edge},null,2),{mode:0o600})
    console.log(JSON.stringify({directory,identity,count:actualCount,copied,edge}))
  })
} catch(error) {await dropE2eDatabase();throw error}
finally {await source.end()}
