import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import * as XLSX from 'xlsx'
import { createDocumentTemplateFileStore } from '../src/server/document-template-files'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, openSync, closeSync, statSync, writeFileSync, readFileSync, mkdirSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'

// Synthetic current-schema rehearsal only. Never loads .env or accepts a remote URL.
const names = ['welding_tracker_audit_restore_source_20261008', 'welding_tracker_audit_restore_target_20261008'] as const
const base = 'postgresql://welding:welding@127.0.0.1:5432/'
const container = 'welding-tracker-postgres'
const admin = new pg.Client({ connectionString: `${base}postgres` })
const owned = new Map<string, number>()
const directory = mkdtempSync(join(tmpdir(), 'welding-synthetic-backup-'))
const dump = join(directory, 'synthetic.dump')
const sourceFiles = join(directory, 'source-files')
const backupFiles = join(directory, 'backup-files')
const targetFiles = join(directory, 'restored-files')
mkdirSync(join(sourceFiles, 'schemes'), { recursive:true, mode:0o700 })
const templateKey = 'weldingJournal/restore.xlsx'
const workbook = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(workbook,XLSX.utils.aoa_to_sheet([['Стык','Линия'],['Шаблон АГС','']]),'Бланк')
const templateBytes = XLSX.write(workbook,{type:'array',bookType:'xlsx'}) as ArrayBuffer
await createDocumentTemplateFileStore(join(sourceFiles,'templates')).set(templateKey, templateBytes)
const pdfKey = randomUUID() + '.pdf'
const pdf = await PDFDocument.create()
pdf.addPage()
const pdfBytes = Buffer.from(await pdf.save())
const legacyKey = randomUUID() + '.pdf'
pdf.addPage([600,400])
const legacyBytes = Buffer.from(await pdf.save())
const schemeFiles = [
  { key:pdfKey, bytes:pdfBytes, pages:1, label:'Схема действующая.pdf' },
  { key:legacyKey, bytes:legacyBytes, pages:2, label:'Схема архивная.pdf' },
]
for (const file of schemeFiles) writeFileSync(join(sourceFiles, 'schemes', file.key), file.bytes, { mode: 0o600, flag: 'wx' })
const command = (program: string, args: string[], options: Parameters<typeof spawnSync>[2] = {}) => {
  const result = spawnSync(program, args, { encoding: 'utf8', timeout: 60_000, ...options })
  assert.equal(result.status, 0, `${program}: ${result.error ?? ''} ${result.stderr ?? ''}`)
  return String(result.stdout ?? '')
}
assert.equal(command('git', ['branch', '--show-current']).trim(), 'main', 'Migrations require main')
assert.match(command('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']).trim(), /^unix:\/\//, 'Local Docker only')
assert.match(command('docker', ['port', container, '5432/tcp']), /:5432/, 'Expected local test PostgreSQL port')
async function connect<T>(name: string, run: (client: pg.Client) => Promise<T>) {
  assert(names.includes(name as typeof names[number]))
  const client = new pg.Client({ connectionString: base + name })
  await client.connect()
  try {
    const identity = (await client.query('select current_database() as name,oid from pg_database where datname=current_database()')).rows[0]
    assert.deepEqual(identity, {name,oid:owned.get(name)})
    return await run(client)
  } finally { await client.end() }
}
async function fingerprint(name: string) {
  return connect(name, async client => {
    const tables = (await client.query("select tablename from pg_tables where schemaname in ('public','drizzle') order by schemaname,tablename")).rows
    const result: Record<string, unknown> = {}
    for (const { tablename } of tables) {
      assert.match(tablename, /^[a-z_]+$/)
      const schema = tablename === '__drizzle_migrations' ? 'drizzle' : 'public'
      result[tablename] = (await client.query(`select count(*)::int n, md5(coalesce(string_agg(to_jsonb(t)::text, E'\n' order by to_jsonb(t)::text),'')) hash from ${schema}."${tablename}" t`)).rows[0]
    }
    result.sequences = (await client.query("select schemaname,sequencename,last_value from pg_sequences where schemaname in ('public','drizzle') order by 1,2")).rows
    return result
  })
}
function migrate(name: string) {
  command('pnpm', ['db:migrate'], { env: { ...process.env, DATABASE_URL: base + name, WELDING_ENV_LOADED: '1' } })
}
await admin.connect()
try {
  for (const name of names) {
    assert.equal((await admin.query('select oid from pg_database where datname=$1', [name])).rowCount, 0, `Refuse existing ${name}`)
    await admin.query(`create database ${name}`)
    owned.set(name, (await admin.query('select oid from pg_database where datname=$1', [name])).rows[0].oid)
    await connect(name, async client => assert.equal((await client.query("select count(*)::int n from information_schema.tables where table_schema='public'")).rows[0].n, 0))
  }
  migrate(names[0])
  await connect(names[0], async client => {
    await client.query("insert into line_programs(project_title,subtitle_code,line,psto_assignment) values('SYNTHETIC','BACKUP','L1','unassigned')")
    const bundle = (await client.query("insert into line_scheme_bundles(line_program_id,project_title,subtitle_code,line) values(1,'SYNTHETIC','BACKUP','L1') returning id")).rows[0].id
    for (const { key,bytes,pages,label } of schemeFiles) {
      await client.query("insert into line_scheme_files(key,state) values($1,'ready')", [key])
      await client.query(`insert into line_scheme_revisions(id,bundle_id,file_key,file_name,size,page_count,author_id,author_name,sha256)
        values($1,$2,$3,$4,$5,$6,'fixture','fixture',$7)`,
        [randomUUID(), bundle, key, label,bytes.length,pages, key === pdfKey ? createHash('sha256').update(bytes).digest('hex') : null])
    }
    await client.query('update line_scheme_bundles set active_revision_id=(select id from line_scheme_revisions where file_key=$1) where id=$2', [pdfKey, bundle])
    await client.query(`insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint,weld_date,material_group,connection_type,d1,t1,d2,t2)
      select 1,'SYNTHETIC','BACKUP','L1','F'||n,'2026-10-01',case when n%2=0 then 'М05 + М01' else 'М01' end,'С17',108,6,108,8 from generate_series(1,200) n`)
    await client.query("insert into weld_joint_program_states(weld_joint_id,kind,physical_root_id) select id,'primary',id from weld_joints")
    await client.query("insert into line_scheme_physicals(seed_node_id,last_label,last_line_program_id) select id,joint,1 from weld_joints where id in (1,2)")
    await client.query('insert into line_scheme_members(weld_joint_id,physical_id) select seed_node_id,id from line_scheme_physicals')
    await client.query(`insert into line_scheme_points(id,revision_id,physical_id,page,x,y)
      select md5(r.id||p.id)::uuid::text,r.id,p.id,1,.2*p.id,.3 from line_scheme_physicals p cross join line_scheme_revisions r`)
    await client.query(`insert into line_scheme_dimensions(id,revision_id,from_point_id,to_point_id,page,distance_mm,offset_x,offset_y)
      select md5('dimension'||revision_id)::uuid::text,revision_id,min(p.id),max(p.id),1,case when r.file_key=$1 then 1234 else 1875 end,0,.02
      from line_scheme_points p join line_scheme_revisions r on r.id=p.revision_id group by revision_id,r.file_key`,[pdfKey])
    await client.query(`insert into line_scheme_annotations(id,revision_id,page,x,y,shape,label,color,size,stroke_width,rotation)
      select md5('annotation'||id)::uuid::text,id,1,.3,.4,'dot',case when file_key=$1 then 'Опора С1' else 'Архив С2' end,'#0284c7',24,2,0 from line_scheme_revisions`,[pdfKey])
    await client.query("insert into duplicate_controls(weld_joint_id,method,result,conclusion) values(1,'ПВК','ремонт','Историческое заключение')")
    await client.query("insert into app_settings(key,value) values('audit:preserve','  Точное значение  ')")
    await client.query("insert into dispatcher_accepted_warnings(key,kind,code,title,weld_joint_id) values('audit:accepted','check','ДЗ-09','Старое решение',1)")
    await client.query("insert into generated_documents(type,title,file_name,mime_type,row_count) values('custom','Документ','backup.xlsx','application/x-test',2)")
    await client.query('insert into generated_document_weld_joints(document_id,weld_joint_id) values(1,1),(1,2)')
    await client.query("insert into document_templates(id,blob_key,file_name,file_type,file_size,metadata) values('weldingJournal',$1,'template.xlsx','xlsx',$2,$3)",
      [templateKey,templateBytes.byteLength,JSON.stringify({ sheetNames:['Бланк'],fields:[],locations:[],warnings:[],markerCount:0 })])
    await client.query(`insert into technology_cards(name,welding_methods,connection_type,material_groups,diameter_from,diameter_to,thickness_from,thickness_to,psto,first_used_at)
      values ('Техкарта после переименования',array['РАД','РД'],'С17',array['М01','М05'],57,159,3,8,'any','2026-10-01')`)
    await client.query(`insert into technology_card_names(name,technology_card_id)
      values ('ТК прежнее название',1),('Техкарта после переименования',1)`)
    await client.query("update weld_joints set technology_card_number='ТК прежнее название' where id=1")
    await client.query(`insert into document_operation_receipts(id,request_hash,result)
      values ('synthetic-restored-operation','synthetic-request-hash','{"processedDocumentIds":[1],"completed":true}')`)
  })
  const before = await fingerprint(names[0])
  const out = openSync(dump, 'wx')
  try { command('docker', ['exec', container, 'pg_dump', '-U', 'welding', '-d', names[0], '-Fc', '--no-owner'], { stdio: ['ignore', out, 'pipe'] }) }
  finally { closeSync(out) }
  cpSync(sourceFiles,backupFiles,{recursive:true,errorOnExist:true,force:false})
  // A clean target store receives only the archived files.
  cpSync(backupFiles,targetFiles,{recursive:true,errorOnExist:true,force:false})
  const input = openSync(dump, 'r')
  try { command('docker', ['exec', '-i', container, 'pg_restore', '-U', 'welding', '-d', names[1], '--no-owner', '--exit-on-error', '--single-transaction'], { stdio: [input, 'pipe', 'pipe'] }) }
  finally { closeSync(input) }
  assert.deepEqual(await fingerprint(names[1]), before, 'Restored facts, links, settings, decisions and sequences must match')
  const restoredTemplate = await connect(names[1],async client=>(await client.query("select blob_key,file_size from document_templates where id='weldingJournal'")).rows[0])
  const restored = await createDocumentTemplateFileStore(join(targetFiles,'templates')).get(restoredTemplate.blob_key)
  assert.ok(restored)
  assert.equal(restored.byteLength,restoredTemplate.file_size)
  assert.deepEqual(Buffer.from(restored),Buffer.from(templateBytes))
  assert.equal(XLSX.read(restored,{type:'array'}).Sheets['Бланк'].A2.v,'Шаблон АГС')
  const markup = await connect(names[1],async client=>(await client.query(`select
    (select count(*)::int from line_scheme_points where page=1 and y=.3) as points,
    (select count(*)::int from line_scheme_dimensions where distance_mm in (1234,1875)) as dimensions,
    (select count(*)::int from line_scheme_annotations where label in ('Опора С1','Архив С2')) as annotations`)).rows[0])
  assert.deepEqual(markup,{points:4,dimensions:2,annotations:2})
  const schemeDir = join(targetFiles,'schemes')
  for (const {key,bytes,pages} of schemeFiles) {
    const restoredPdf = readFileSync(join(schemeDir,key))
    assert.deepEqual(restoredPdf,bytes)
    assert.equal((await PDFDocument.load(restoredPdf)).getPageCount(),pages)
  }
  const verifyPdfs = () => command('pnpm', ['exec', 'tsx', 'scripts/verify-restored-scheme-pdfs.ts', schemeDir],
    { env: { ...process.env, WELDING_ENV_LOADED: '1', DATABASE_URL: base + names[1] } })
  assert.deepEqual(JSON.parse(verifyPdfs()), { database: names[1], confirmedByChecksum: 1, legacySizeOnly: 1 })
  const damaged = Buffer.from(pdfBytes); damaged[damaged.length - 1] ^= 1
  writeFileSync(join(schemeDir, pdfKey), damaged)
  try { assert.throws(verifyPdfs, /PDF checksum mismatch/) }
  finally { writeFileSync(join(schemeDir, pdfKey), pdfBytes) }
  migrate(names[1]); migrate(names[1])
  assert.deepEqual(await fingerprint(names[1]), before, 'Current migrations are idempotent after restore')
  if (process.env.E2E_FILE_RESTORE_BROWSER_BUNDLE) {
    command(process.execPath,['--import','tsx','e2e/verify-restored-file-ui.ts'],{timeout:180_000,stdio:'inherit',
      env:{...process.env,WELDING_ENV_LOADED:'1',DATABASE_URL:base+names[1],E2E_DATABASE_PROFILE:'audit-file-restore',
        E2E_EXPECTED_DB_OID:String(owned.get(names[1])),E2E_FILE_RESTORE_DIRECTORY:targetFiles}})
  }
  console.log(JSON.stringify({ kind: 'synthetic-current-schema-only', joints: 200, tables: Object.keys(before).length - 1, dumpBytes: statSync(dump).size, dump, restored: true, checkedPdfs: 1, legacyPdfs: 1, sameSizeCorruptionRejected: true, repeatedMigrationPreservedFacts: true, externalTemplateBlobsTested:true, markup }))
} finally {
  for (const [name, oid] of owned) {
    const current = (await admin.query('select oid from pg_database where datname=$1', [name])).rows[0]
    if (current) {
      assert.equal(current.oid, oid, 'Refuse to remove a database replaced by another process')
      await admin.query(`drop database ${name} with (force)`)
    }
  }
  await admin.end()
}
