/** Rehearse the scale fixture's two TVMT documents on two real welds.
 * E2E_DATABASE_PROFILE=scale-document-identity node --import tsx e2e/verify-system-scale-document-identity.ts */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { eq, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { E2E_DATABASE_URL, E2E_DATABASE_NAME, assertSafeE2eDatabaseUrl, withE2eDatabase, dropE2eDatabase } from './database'

assert.equal(process.env.E2E_DATABASE_PROFILE,'scale-document-identity')
assert.equal(execFileSync('git',['branch','--show-current'],{encoding:'utf8'}).trim(),'main')
assertSafeE2eDatabaseUrl(E2E_DATABASE_URL)
Object.assign(process.env,{ DATABASE_URL:E2E_DATABASE_URL, WELDING_ENV_LOADED:'1' })
try {
  await (await import('./global-setup')).default()
  const { requireDb } = await import('../src/db')
  const schema = await import('../src/db/schema')
  const { weldJoints } = schema
  const { AG_GRID_SCALE_PROJECT, persistAgGridScaleDocuments } = await import('./ag-grid-scale-fixture')
  const { syncSystemDocumentsForWeldChangesInTransaction } = await import('../src/server/system-document-index')
  await withE2eDatabase(async client => {
    const identity = 'select current_database() as name, oid from pg_database where datname=current_database()'
    const owned = (await client.query(identity)).rows[0]
    assert.equal(owned.name,E2E_DATABASE_NAME)
    assert.deepEqual((await requireDb().execute(sql.raw(identity))).rows[0],owned)
    await drizzle(client,{schema}).transaction(async tx => {
      const rows = await tx.insert(weldJoints).values(['F-101','F-102'].map(joint => ({
        joint,projectTitle:AG_GRID_SCALE_PROJECT,subtitleCode:'AG-01',line:'AG-L1',weldDate:'2026-08-01',connectionType:'С17',
        tvmtRequest:'AGS-TVMTR-901',tvmtRequestDate:'2026-09-05',tvmtConclusion:'AGS-TVMTC-901',tvmtConclusionDate:'2026-09-06',
      }))).returning()
      await client.query(`create temporary table ag_scale_positions on commit drop as
        select d.storage,d.title,w.id as weld_id,w.line,w.subtitle_code as subtitle,'pstoCycle'::text as kind,
          w.id as relation_id,1 as sequence,'ТВМТ'::text as method,d.event_date
        from weld_joints w cross join lateral (values
          ('system:tvmtRequest',w.tvmt_request,w.tvmt_request_date),('system:tvmtConclusion',w.tvmt_conclusion,w.tvmt_conclusion_date)
        ) d(storage,title,event_date) where w.id=any($1::integer[])`,[rows.map(row=>row.id)])
      await persistAgGridScaleDocuments(client)
      const documents = async () => (await client.query(`select d.id,d.type,d.title,d.source_metadata::jsonb->>'methodCode' as method,
        d.row_count,array_agg(j.weld_joint_id order by j.weld_joint_id) as members from generated_documents d
        join generated_document_weld_joints j on j.document_id=d.id where d.title=any($1)
        group by d.id order by d.id`,[[rows[0].tvmtRequest,rows[0].tvmtConclusion]])).rows
      const baseline = await documents()
      assert.equal(baseline.length,2)
      for (const doc of baseline) {
        assert.equal(doc.method,'ТВМТ')
        assert.equal(doc.row_count,2)
        assert.deepEqual(doc.members,rows.map(row=>row.id).sort((a,b)=>a-b))
      }
      // Isometry edits keep the cycle's named references and source members.
      async function synchronize(touch:number) {
        const [previous] = await tx.select().from(weldJoints).where(eq(weldJoints.id,rows[0].id))
        const [updated] = await tx.update(weldJoints).set({isometry:'SCALE-'+touch,updatedAt:new Date(Date.UTC(2026,10,29,0,0,touch))})
          .where(eq(weldJoints.id,previous.id)).returning()
        await syncSystemDocumentsForWeldChangesInTransaction(tx,[updated],new Map([[previous.id,previous]]))
      }
      await client.query('savepoint canonical_source')
      await client.query(`update generated_documents set source_metadata=(source_metadata::jsonb-'methodCode')::text where id=any($1)`,
        [baseline.map(doc=>doc.id)])
      await synchronize(1)
      const legacy = await documents()
      assert.equal(legacy.length,4,'Missing fixture method metadata used to generate one extra record per TVMT document')
      await client.query('rollback to savepoint canonical_source')
      for (const touch of [1,2]) {
        await synchronize(touch)
        assert.deepEqual(await documents(),baseline)
      }
      console.log(JSON.stringify({ identity:owned,welds:rows.length,oldDocumentsAfterSync:legacy.length,
        correctedDocumentsAfterEachSync:[baseline.length,baseline.length],membersPerDocument:2 }))
    })
  })
} finally {
  await (await import('../src/db')).closeDatabase()
  await dropE2eDatabase()
}
