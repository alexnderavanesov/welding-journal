import assert from 'node:assert/strict'
import type { Client } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import { linePrograms } from '../src/db/schema'
import { loadLineProgramRows, toLineProgramRecord } from '../src/server/line-program'
import { summarizeLineProgram } from '../src/lib/line-program-overview'
import { createHash } from 'node:crypto'
import { realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename,dirname,join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import * as XLSX from 'xlsx'
import { createDocumentTemplateFileStore } from '../src/server/document-template-files'
import { AG_GRID_SCALE_PROJECT } from './ag-grid-scale-fixture'
import { withLineProgramFixture } from './line-program-fixtures'

const revision = 'c3523b12-cd44-43a5-a393-db20c7eb340c'
const fileKey = '164590e5-62de-442d-b540-f356c695f1c8.pdf'
const fileName = 'AGS-500k.pdf'
const secondaryProject = 'АГС второй проект'

export async function addSystemScaleScenarios(count: number, schemes: string) {
  const profile = count === 500000 ? 'scale-500k-template' : count === 20000 ? 'scale-500k-pilot' : undefined
  assert.ok(profile && process.env.E2E_DATABASE_PROFILE===profile)
  const root = dirname(await realpath(schemes))
  assert.equal(dirname(root),await realpath(tmpdir()))
  assert.ok(basename(root).startsWith('wj-system-scale-'+count+'-'))
  assert.equal(await realpath(schemes),join(root,'schemes'))
  assert.equal(await realpath(process.env.DOCUMENT_TEMPLATE_STORAGE_PATH!),join(root,'templates'))
  const pdf = await PDFDocument.create()
  pdf.setCreationDate(new Date('2026-08-01T00:00:00Z'))
  pdf.setModificationDate(new Date('2026-08-01T00:00:00Z'))
  const sheet = pdf.addPage([1191, 842])
  for (let i = 0; i < 100; i++) {
    sheet.drawLine({ start: { x: 20 + i * 9, y: 45 }, end: { x: 45 + i * 9, y: 790 }, thickness: .4 })
  }
  const bytes = await pdf.save()
  await writeFile(join(schemes, fileKey), bytes, { flag: 'wx', mode: 0o600 })
  const digest = createHash('sha256').update(bytes).digest('hex')
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Стык', 'Линия'], ['', '']]), 'Бланк')
  const xlsx = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  const templateKey = 'weldingJournal/ags-500k.xlsx'
  assert.ok(process.env.DOCUMENT_TEMPLATE_STORAGE_PATH)
  await createDocumentTemplateFileStore(process.env.DOCUMENT_TEMPLATE_STORAGE_PATH).set(templateKey, xlsx)

  return withLineProgramFixture(async db => {
    const ordinaryLine = 'AGS-L-00001'
    const [joint] = (await db.query(`select id,joint,isometry,line,line_program_id,project_title,subtitle_code
      from weld_joints where project_title=$1 and line=$2 order by id limit 1`, [AG_GRID_SCALE_PROJECT, ordinaryLine])).rows
    assert.equal(joint.joint, 'F000000018001')
    // Whole 100-row groups preserve every 2/10/20-row document's project.
    const moved = await db.query(`update line_programs set project_title=$1 where project_title=$2 and line='AGS-L-00003' returning id`,
      [secondaryProject, AG_GRID_SCALE_PROJECT])
    assert.equal(moved.rowCount, 1)
    const secondLineId = moved.rows[0].id
    assert.equal((await db.query('update weld_joints set project_title=$1 where line_program_id=$2', [secondaryProject, secondLineId])).rowCount, 100)
    const changedDocs = await db.query(`update generated_documents d set source_metadata=
      jsonb_set(d.source_metadata::jsonb,'{projects}',jsonb_build_array($1::text))::text where d.id in
      (select r.document_id from weld_joints w join generated_document_weld_joints r on r.weld_joint_id=w.id where w.line_program_id=$2)`,
      [secondaryProject, secondLineId])
    assert.ok(changedDocs.rowCount)
    assert.equal((await db.query(`select count(*)::int n from
      (select distinct r.document_id from weld_joints w join generated_document_weld_joints r on r.weld_joint_id=w.id where w.line_program_id=$1) d
      join generated_document_weld_joints r on r.document_id=d.document_id join weld_joints w on w.id=r.weld_joint_id
      where w.line_program_id<>$1`, [secondLineId])).rows[0].n, 0)

    // Same real R/W/Y topology used by the bounded historic-chain load profile.
    const chain = (await db.query(`select id,joint from weld_joints where project_title=$1 and line='AGS-L-00002' order by id limit 8`, [AG_GRID_SCALE_PROJECT])).rows
    assert.equal(chain.length, 8)
    const ids = chain.map(row => row.id as number)
    for (const [i, suffix] of ['', 'R1', 'R1W1', 'R1W2', 'Y1', 'Y1R1', 'Y2', 'Y2R1'].entries()) {
      await db.query('update weld_joints set joint=$2,rk_result=$3 where id=$1',
        [ids[i], chain[0].joint + suffix, ['ремонт', 'вырез', 'вырез', 'вырез', 'ремонт', 'годен', 'ремонт', 'годен'][i]])
      const coil = i === 4 || i === 6
      await db.query(`update weld_joint_program_states set kind=$2,physical_root_id=$3,source_row_id=$4,coil_parent_id=$5,coil_side=$6,
        replaced_by_coil=$7,replacement_coil_ids=$8 where weld_joint_id=$1`, [
        ids[i], i === 0 ? 'primary' : coil ? 'coil' : 'repair', ids[i < 4 ? 0 : i < 6 ? 4 : 6],
        i === 0 ? null : coil ? ids[3] : ids[i-1], coil ? ids[0] : null,
        i === 4 ? 1 : i === 6 ? 2 : null, i === 0, i === 0 ? [ids[4], ids[6]] : [],
      ])
    }
    const specialist = (await db.query(`insert into specialists(name,kind,certificate,methods) values('АГС Специалист','inspector','AGS-CERT',array['ВИК','РК']) returning id,name`)).rows[0]
    const card = (await db.query(`insert into technology_cards(name,welding_methods,connection_type,material_groups,
      diameter_from,diameter_to,thickness_from,thickness_to,psto) values('AGS ТК 108',array['РД'],'С17',array['М01'],50,300,1,20,'any') returning id,name`)).rows[0]
    await db.query('insert into technology_card_names(name,technology_card_id) values($1,$2)', [card.name,card.id])
    await db.query(`insert into document_templates(id,blob_key,file_name,file_type,file_size,metadata,constructor_config)
      select id,$1,'AGS-500k.xlsx','xlsx',$2,$3,$4 from unnest(array['weldingJournal','checklist']) as id`, [templateKey, xlsx.byteLength,
      JSON.stringify({ sheetNames: ['Бланк'], fields: [], markerCount: 0, locations: [], warnings: [] }),
      JSON.stringify({ version: 1, sheetName: 'Бланк', repeatRow: 2,
        bindings: [{ cell: 'A2', mode: 'row', field: 'joint' }, { cell: 'B2', mode: 'row', field: 'line' }] })])

    await db.query(`insert into audit_operations(id,actor_name,action,area,source,created_at)
      select 'ags-scale-history-'||id,'Оператор АГС','updateWeldJoints','welding','application','2026-11-02T09:10:11Z'
      from weld_joints where line_program_id=$1`, [joint.line_program_id])
    await db.query(`insert into audit_changes(operation_id,entity,entity_id,label,joint_id,area,kind,changes)
      select 'ags-scale-history-'||id,'weld_joints',id::text,concat_ws(' · ',project_title,subtitle_code,line,joint),id,'welding','update',
      jsonb_build_object('weldingJournalNote',jsonb_build_object('before','','after',welding_journal_note))
      from weld_joints where line_program_id=$1`, [joint.line_program_id])

    const bundle = (await db.query(`insert into line_scheme_bundles(line_program_id,project_title,subtitle_code,line,active_revision_id)
      values($1,$2,$3,$4,$5) returning id`, [joint.line_program_id, joint.project_title, joint.subtitle_code, ordinaryLine, revision])).rows[0].id
    await db.query("insert into line_scheme_files(key,state) values($1,'ready')", [fileKey])
    await db.query(`insert into line_scheme_revisions(id,bundle_id,file_key,file_name,size,page_count,sha256,author_id,author_name)
      values($1,$2,$3,$4,$5,1,$6,'audit-fixture','Оператор АГС')`, [revision,bundle,fileKey,fileName,bytes.length,digest])
    await db.query('insert into line_scheme_physicals(seed_node_id,last_label,last_line_program_id) select id,joint,$1 from weld_joints where line_program_id=$1 order by id limit 60', [joint.line_program_id])
    await db.query('insert into line_scheme_members(weld_joint_id,physical_id) select seed_node_id,id from line_scheme_physicals where last_line_program_id=$1', [joint.line_program_id])
    await db.query(`insert into line_scheme_points(id,revision_id,physical_id,page,x,y)
      select md5('ags-point-'||id)::uuid::text,$1,id,1,.06+(n%10)*.09,.10+(n/10)*.12 from
      (select id,(row_number() over(order by id)-1)::int n from line_scheme_physicals where last_line_program_id=$2) p`, [revision,joint.line_program_id])
    await db.query(`insert into line_scheme_dimensions(id,revision_id,from_point_id,to_point_id,page,distance_mm,offset_x,offset_y)
      select md5(a.id||b.id)::uuid::text,$1,a.id,b.id,1,1000,0,-.012 from line_scheme_points a
      join line_scheme_points b on a.id<b.id and a.revision_id=b.revision_id where a.revision_id=$1 order by a.id,b.id limit 1000`, [revision])
    await db.query(`insert into line_scheme_annotations(id,revision_id,page,x,y,shape,label,color,size,stroke_width,rotation)
      select md5('ags-shape-'||n)::uuid::text,$1,1,.08+(n%10)*.09,.08+(n/10)*.1,
      case n%3 when 0 then 'triangle' when 1 then 'line' else 'dot' end,'Опора '||n,'#0284c7',24,2,0 from generate_series(0,19) n`, [revision])

    const projects = (await db.query(`select project_title,count(*)::int joints,count(distinct line_program_id)::int lines,
      count(*) filter(where joint like 'F00000001%')::int as prefix_matches from weld_joints group by project_title order by project_title`)).rows
    assert.deepEqual(projects.map(row => row.joints).sort((a,b)=>a-b), [100,count-100])
    assert.equal(projects.reduce((sum,row)=>sum+row.prefix_matches,0), 8000)
    const documents = (await db.query(`select d.type,d.title,d.id,d.row_count,count(*)::int links,
      (d.source_metadata::jsonb->>'positionCount')::int positions from generated_document_weld_joints r
      join generated_documents d on d.id=r.document_id where r.document_id in
      (select document_id from generated_document_weld_joints where weld_joint_id=$1)
      group by d.id order by d.type,d.title`, [joint.id])).rows
    assert.ok(documents.some(row => row.title === 'AGS-JSR2-9001' && row.links === 2))
    assert.ok(documents.some(row => row.title === 'AGS-NK-9001' && row.positions === 4))
    assert.equal((await db.query('select count(*)::int n from line_scheme_dimensions where revision_id=$1',[revision])).rows[0].n,1000)
    const chainStates = (await db.query('select weld_joint_id,kind,physical_root_id,source_row_id,coil_side from weld_joint_program_states where weld_joint_id=any($1) order by weld_joint_id',[ids])).rows
    const workflows = await addScaleWorkflowCandidates(db)
    return { projects, joint, documents, card, specialist, chainStates, secondLineId, workflows,
      scheme: { bundle, revision, line:ordinaryLine, fileName, fileKey, sha256:digest, points:60, dimensions:1000, annotations:20 },
      journalTemplate: { key:templateKey, bytes:xlsx.byteLength }, auditHistoryRows:100 }
  })
}

async function addScaleWorkflowCandidates(db: Client) {
  const percentages = (await db.query(`update line_programs set weld_control_percent=20 where line in ('AGS-L-00003','AGS-L-00004')
    returning id,line,project_title,weld_control_percent,pvk_control_percent`)).rows
  assert.equal(percentages.length,2)
  assert.equal((await db.query('update weld_joints set weld_control_percent=20 where line_program_id=any($1::int[])',
    [percentages.map(row=>row.id)])).rowCount,200)
  const rows = (await db.query(`select id,joint,line_program_id from weld_joints where project_title=$1 and line='AGS-L-00001' order by id limit 30`, [AG_GRID_SCALE_PROJECT])).rows
  assert.equal(rows.length,30)
  const forming = rows.slice(2,6)
  // The checklist retains its original row count, project, date range,
  // actual members and line. The replacements are welded on the same date
  // (the synthetic weld date has a 20-day period).
  for (const [index,row] of forming.entries()) {
    assert.equal((await db.query(`update generated_document_weld_joints r set weld_joint_id=$2 from generated_documents d
      where r.document_id=d.id and d.type='checklist' and r.weld_joint_id=$1`, [row.id,rows[22+index].id])).rowCount,1)
  }
  const eligibleIds = forming.map(row=>row.id)
  assert.equal((await db.query(`select 1 from generated_document_weld_joints r join generated_documents d on d.id=r.document_id
    where r.weld_joint_id=any($1::int[]) and d.type='checklist'`, [eligibleIds])).rowCount,0)
  // Extra assigned PVK with no result/requests leaves ordinary and pre-TO
  // selections meaningful without inventing historical document positions.
  assert.equal((await db.query(`update weld_joints set has_pvk='дополнительный',pvk_control_basis='ТР АГС'
    where id=any($1::int[])`, [eligibleIds])).rowCount,4)
  const repeatable = (await db.query(`update psto_repeat_cycles set tvmt_result='не годен' where sequence=3 and weld_joint_id in
    (select id from weld_joints where project_title=$1 and line='AGS-HEAVY-10000' order by id offset 14 limit 2)
    returning id,weld_joint_id,sequence`, [AG_GRID_SCALE_PROJECT])).rows
  assert.equal(repeatable.length,2)
  const orm = drizzle(db)
  const [line] = await orm.select().from(linePrograms).where(eq(linePrograms.id, rows[0].line_program_id))
  const overview = summarizeLineProgram(await loadLineProgramRows(orm,line,'welds'), toLineProgramRecord(line))
  // Each of the 80 ordinary welds has its own stamp; a positive per-stamp
  // quota rounds up to one place. Four PVK assignments already cover theirs.
  assert.deepEqual([overview.joints,overview.common?.covered,overview.common?.missing,
    overview.pvk?.covered,overview.pvk?.missing],[80,80,0,4,76])
  return { percentages, forming, pvkCandidates:forming, repeatable,
    fullLine:{ id:line.id,line:line.line,joints:overview.joints,common:overview.common,pvk:overview.pvk } }
}
