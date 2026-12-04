/** Manage only databases created by this run. The caller passes its private
 * mkdtemp directory; existing databases without a matching owner receipt
 * are preserved. Stop browser servers before cleanup (no forced disconnects).
 *
 * node --import tsx e2e/system-scale-databases.ts <directory> clone|mixed-compare-create|cleanup
 * node --import tsx e2e/system-scale-databases.ts <directory> cold-create|cold-finish|cold-confirm|cold-finish-core|cold-discard <candidate|previous|reference> <2|3|resource|statistics-fix|statistics-final|line-tabs>
 * cold-finish checks publication (or an untouched dispatcher for line-tabs) after the browser server exits. Failed runs
 * are retained for diagnosis until explicitly discarded using the same receipt.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import pg from 'pg'
import { E2E_ADMIN_DATABASE_URL } from './database'
import type { seedAgGridScaleFixture } from './ag-grid-scale-fixture'
import type { addSystemScaleScenarios } from './system-scale-scenarios'

type Identity = { name: string; oid: number }
type FixtureManifest = {
  identity: Identity
  base: Awaited<ReturnType<typeof seedAgGridScaleFixture>>
  scenarios: Awaited<ReturnType<typeof addSystemScaleScenarios>>
}
const editions = ['candidate', 'previous', 'reference'] as const
const profiles = ['mixed', ...editions] as const
const comparisonProfiles=editions.map(edition=>'mixed-'+edition)
// The previous release defaults to the checked-in main used as the base of
// the candidate. Pass E2E_PREVIOUS_RELEASE when the last deployment differs.
const reference = 'f8fabb7c8dee1fb581a3d3fe7642cbe18c102146'
const previous = process.env.E2E_PREVIOUS_RELEASE ?? execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.match(previous,/^[a-f0-9]{40}$/)
const [rawDirectory, operation, editionArg, repeat] = process.argv.slice(2)
const cold = ['cold-create','cold-finish','cold-confirm','cold-finish-core','cold-discard'].includes(operation)
const mixedComparison=operation==='mixed-compare-create'
const coldEdition = editions.find(edition => edition === editionArg)
assert.ok(rawDirectory && (operation === 'clone' || operation === 'cleanup' || cold || mixedComparison))
if (cold) assert.ok(coldEdition && (repeat === '2' || repeat === '3' || repeat === 'resource' || repeat === 'statistics-fix' || repeat === 'statistics-final' || repeat === 'line-tabs'),
  'Select a release and repetition 2 or 3, or the separate resource check')
else assert.ok(!editionArg && !repeat)
const repetition = ['resource','statistics-fix','statistics-final','line-tabs'].includes(repeat) ? repeat : Number(repeat)
if (operation==='cold-confirm') assert.ok(repetition===2 || repetition===3)
if (operation==='cold-finish-core') assert.equal(repetition,2)
const directory = await realpath(rawDirectory)
assert.equal(dirname(directory), await realpath(tmpdir()))
assert.match(basename(directory), /^wj-system-scale-(20000|500000)-[A-Za-z0-9]+$/)
const rootStat = await stat(directory)
assert.equal(rootStat.mode & 0o077, 0)
assert.equal(rootStat.uid, process.getuid?.())
const pilot = basename(directory).startsWith('wj-system-scale-20000-')
assert.ok(!pilot || operation === 'cleanup')
const root = await readJSON<Identity>(join(directory,'owner.json'))
const nameFor = (label: string) => 'welding_tracker_500k_' + label.replaceAll('-','_') + '_e2e'
assert.equal(root.name, nameFor(pilot ? 'pilot' : 'template'))
assert.ok(Number.isSafeInteger(root.oid) && root.oid > 0)
const adminUrl = new URL(E2E_ADMIN_DATABASE_URL)
assert.equal(adminUrl.hostname, '127.0.0.1')
assert.equal(adminUrl.port, '5432')
assert.equal(adminUrl.pathname, '/postgres')
const admin = new pg.Client({ connectionString: adminUrl.href })
await admin.connect()
try {
  assert.equal((await admin.query('select current_database() as db')).rows[0].db, 'postgres')
  // Serializes clone/cleanup attempts for this namespace. No locks on user data.
  await admin.query('select pg_advisory_lock(573109876)')
  if (operation === 'clone' || operation === 'cold-create' || mixedComparison) {
    await requireOwner(root)
    const manifest = await readJSON<FixtureManifest>(join(directory,'manifest.json'))
    assert.deepEqual(manifest.identity, root)
    assert.deepEqual([manifest.base.counts.joints, manifest.base.counts.documents, manifest.base.counts.relations,
      manifest.base.counts.positions], [500000,2500000,7200000,8200000])
    const env = await readJSON<Record<string,string>>(join(directory, 'env.json'))
    for (const edition of coldEdition ? [coldEdition] : mixedComparison ? editions : profiles) {
      await requireOwner(root)
      const profile = cold ? 'cold' : mixedComparison ? 'mixed-'+edition : edition
      const name = nameFor(profile)
      const dir = join(directory, cold ? 'cold-'+edition+'-'+repeat : profile)
      const existing = (await admin.query('select oid from pg_database where datname=$1', [name])).rows[0]
      let identity: Identity
      if (existing) {
        // Resume interrupted verification only when the original receipt exists.
        identity = await readJSON<Identity>(join(dir,'owner.json'))
        assert.deepEqual(identity, { name, oid:existing.oid })
        if (await exists(join(dir,'env.json'))) {
          assert.ok(!cold, 'This cold copy was already prepared. Use its existing receipt and files.')
          continue
        }
      } else {
        await mkdir(dir, {mode:0o700,recursive:true})
        assert.equal(await realpath(dir),dir)
        assert.equal(await exists(join(dir,'owner.json')), false, 'A database with a previous receipt disappeared')
        await admin.query('create database '+name+' template '+root.name)
        const created = (await admin.query('select oid from pg_database where datname=$1', [name])).rows[0]
        assert.ok(created?.oid)
        identity = { name, oid: created.oid }
        await savePrivate(join(dir,'owner.json'), identity)
      }
      const url = new URL(adminUrl)
      url.pathname = '/' + name
      const client = new pg.Client({ connectionString:url.href })
      await client.connect()
      try {
        const actual = (await client.query('select current_database() as name, oid from pg_database where datname=current_database()')).rows[0]
        assert.deepEqual(actual, identity)
          // Each release checks its own readiness timestamp. All editions
          // read the same business data with the additive candidate schema.
        const commit = edition === 'reference' ? reference : edition === 'previous' ? previous : undefined
        if (commit) {
          const journal = JSON.parse(execFileSync('git',['show',commit+':drizzle/meta/_journal.json'],{encoding:'utf8'}))
          const schemaTime = journal.entries.at(-1)?.when
          assert.ok(Number.isSafeInteger(schemaTime) && schemaTime>0)
          assert.equal((await client.query('select 1 from drizzle.__drizzle_migrations where created_at=$1', [schemaTime])).rowCount, 1)
          if (!journal.entries.some((entry: { tag:string }) => entry.tag === '0078_dispatcher_task_code_weld')) {
            // Older releases used the code-only index. A clone with the
            // candidate's covering index would bias their grid timings.
            await client.query('begin')
            try {
              await client.query('drop index if exists dispatcher_row_tasks_code_weld_idx')
              await client.query('create index if not exists dispatcher_row_tasks_code_idx on dispatcher_row_tasks(code)')
              await client.query('commit')
            } catch (error) {
              await client.query('rollback')
              throw error
            }
          }
          assert.equal((await client.query("update app_settings set value=$1 where key='maintenance:release:line-program:v1'",
            [JSON.stringify({ status:'complete',schemaTime })])).rowCount, 1)
        }
        const summary = (await client.query(`select count(*)::int as documents,
          sum((source_metadata::jsonb->>'positionCount')::int)::int as positions,
          (select count(*)::int from weld_joints) as joints,
          (select count(*)::int from generated_document_weld_joints) as links,
          (select count(*)::int from line_scheme_dimensions) as dimensions
          from generated_documents`)).rows[0]
        const { documents, positions, joints, relations } = manifest.base.counts
        assert.deepEqual(summary, { documents, positions, joints, links:relations, dimensions:1000 })
        const registries = Object.fromEntries((await client.query('select type,count(*)::int as n from generated_documents group by type')).rows.map(r=>[r.type,r.n]))
        assert.deepEqual(registries, manifest.base.storageCounts)
        const projects = (await client.query(`select project_title,count(*)::int joints,count(distinct line_program_id)::int lines,
          count(*) filter(where joint like 'F00000001%')::int as prefix_matches from weld_joints group by project_title order by project_title`)).rows
        assert.deepEqual(projects, manifest.scenarios.projects)
        await savePrivate(join(dir,'manifest.json'), {...manifest, identity, clone:{ edition,commit,summary,registries,projects, ...(cold ? { repeat:repetition }: {}) }})
        if (cold) {
          const before = await snapshotDispatcher(client)
          assert.ok(before.fullRebuild && before.sourceRevision > before.computedRevision, 'The new clone already has a warm dispatcher')
          await savePrivate(join(dir,'dispatcher-before.json'), { identity, template:root, edition, repeat:repetition, state:before })
        }
        console.log(JSON.stringify({edition,identity,summary}))
      } finally { await client.end() }
      for (const key of ['schemes','templates']) {
        await cp(join(directory,key),join(dir,key),{recursive:true})
      }
      await cp(join(directory,'storage-state.json'),join(dir,'storage-state.json'))
      const port = edition === 'mixed' || mixedComparison ? '3193' : '3191'
      await savePrivate(join(dir,'env.json'), {...env, DATABASE_URL:url.href,E2E_DATABASE_PROFILE:'scale-500k-'+profile,
        E2E_EXPECTED_DB_OID:String(identity.oid),E2E_AUTH_STATE:join(dir,'storage-state.json'),E2E_PORT:port,
        BETTER_AUTH_URL:'http://127.0.0.1:'+port,
        AUTH_MAIL_LOCAL_DIR:dir,LINE_SCHEME_STORAGE_PATH:join(dir,'schemes'),DOCUMENT_TEMPLATE_STORAGE_PATH:join(dir,'templates')})
    }
  } else if (cold && coldEdition) {
    const dir = join(directory,'cold-'+coldEdition+'-'+repeat)
    const receipt = await readJSON<Identity>(join(dir,'owner.json'))
    assert.equal(receipt.name,nameFor('cold'))
    await requireOwner(root)
    await requireOwner(receipt)
    assert.equal((await admin.query('select count(*)::int as total from pg_stat_activity where datid=$1 and backend_type=$2',
      [receipt.oid, 'client backend'])).rows[0].total, 0, 'Stop the cold browser server before finalizing its copy')
    if (operation !== 'cold-discard') {
      const before = await readJSON<{ identity:Identity; template:Identity; state:DispatcherState }>(join(dir,'dispatcher-before.json'))
      assert.deepEqual(before.identity, receipt)
      assert.deepEqual(before.template, root)
      const url = new URL(adminUrl)
      url.pathname = '/' + receipt.name
      const client = new pg.Client({ connectionString:url.href })
      await client.connect()
      try {
        const actual = (await client.query('select current_database() as name,oid from pg_database where datname=current_database()')).rows[0]
        assert.deepEqual(actual, receipt)
        const after = await snapshotDispatcher(client)
        assert.ok(before.state.fullRebuild && before.state.sourceRevision > before.state.computedRevision)
        if(repetition==='line-tabs') {
          assert.equal(operation,'cold-finish')
          assert.equal(after.fullRebuild,true)
          assert.equal(after.computedRevision,before.state.computedRevision)
          assert.equal(after.sourceRevision,before.state.sourceRevision)
        } else assert.ok(!after.fullRebuild && after.computedRevision===after.sourceRevision,'Dispatcher is still dirty; preserving the database')
        const snapshot={identity:receipt,template:root,edition:coldEdition,repeat:repetition,state:after}
        if(operation==='cold-finish-core') {
          const cold=await readJSON<typeof snapshot>(join(dir,'dispatcher-after.json'))
          assert.deepEqual(cold.identity,receipt)
          assert.deepEqual(cold.template,root)
          assert.equal(cold.edition,coldEdition)
          assert.equal(cold.repeat,repetition)
          assert.ok(!cold.state.fullRebuild && cold.state.sourceRevision===before.state.sourceRevision && cold.state.computedRevision===cold.state.sourceRevision)
          const core=await readJSON<{identity:Identity;repeats:number;scenarios:number;downloads:number}>(join(dir,'core-complete.json'))
          assert.deepEqual(core.identity,receipt)
          assert.equal(core.scenarios,7)
          assert.equal(core.repeats,3)
          assert.equal(core.downloads,2*core.repeats)
          assert.equal(after.sourceRevision,cold.state.sourceRevision+2*core.repeats)
          const facts=(await client.query(`select (select count(*)::int from weld_joints) joints,
            (select count(*)::int from generated_documents) documents,
            (select isometry from weld_joints where joint='F000000018001' and line='AGS-L-00001') isometry`)).rows[0]
          assert.deepEqual(facts,{joints:500000,documents:2500000,isometry:'AGS-ISO-000000018001'})
          await savePrivate(join(dir,'dispatcher-after-core.json'),{...snapshot,facts,core})
        } else {
          assert.equal(after.sourceRevision,before.state.sourceRevision,'This was not an untouched full dispatcher rebuild')
          await savePrivate(join(dir,'dispatcher-after.json'),snapshot)
        }
      } finally { await client.end() }
    }
    if(operation!=='cold-confirm') {
      await dropOwned(receipt)
      await cleanPrivateFiles(dir)
    }
  } else {
    if (!pilot) assert.equal((await admin.query('select 1 from pg_database where datname=$1', [nameFor('cold')])).rowCount, 0,
      'Finish or discard the separate cold run before cleaning its template')
    const cleanupProfiles=pilot?[]:[...profiles,...comparisonProfiles]
    for (const edition of cleanupProfiles) {
      const path = join(directory,edition,'owner.json')
      if (!(await exists(path))) continue
      const receipt = await readJSON<Identity>(path)
      assert.equal(receipt.name,nameFor(edition))
      await dropOwned(receipt)
    }
    await dropOwned(root)
    const locations = [directory,...cleanupProfiles.map(edition=>join(directory,edition))]
    for (const path of locations) {
      if (!(await exists(join(path,'owner.json')))) continue
      await cleanPrivateFiles(path)
    }
  }
} finally { await admin.end() }

type DispatcherState = { sourceRevision:number; computedRevision:number; fullRebuild:boolean; computedAt:Date | null; observedAt:Date; databaseBytes:string }

async function snapshotDispatcher(client:pg.Client):Promise<DispatcherState> {
  const result = await client.query<DispatcherState>(`select source_revision as "sourceRevision", computed_revision as "computedRevision",
    full_rebuild as "fullRebuild", computed_at as "computedAt", clock_timestamp() as "observedAt",
    pg_database_size(current_database())::text as "databaseBytes" from dispatcher_task_index_state where id=1`)
  assert.equal(result.rowCount, 1)
  return result.rows[0]
}

async function cleanPrivateFiles(path:string) {
  assert.equal(await realpath(path),path)
  // Keep counts, snapshots, manifests and ownership receipts for the report.
  for (const name of await readdir(path)) {
    if (['env.json','storage-state.json','schemes','templates'].includes(name) || /^\d+-[a-f0-9-]+\.eml$/.test(name)) {
      await rm(join(path,name),{recursive:true,force:true})
    }
  }
}

async function requireOwner(receipt: Identity) {
  assert.ok(Number.isSafeInteger(receipt.oid) && receipt.oid > 0)
  const current = (await admin.query('select oid from pg_database where datname=$1', [receipt.name])).rows[0]
  assert.equal(current?.oid,receipt.oid, 'Scale database was replaced or disappeared')
}

async function dropOwned(receipt: Identity) {
  if (!(await admin.query('select 1 from pg_database where datname=$1', [receipt.name])).rowCount) return
  await requireOwner(receipt)
  await admin.query('drop database '+receipt.name)
  console.log(JSON.stringify({ dropped: receipt }))
}

async function readJSON<T>(path:string):Promise<T> {
  assert.equal(await realpath(path),path)
  return JSON.parse(await readFile(path,'utf8'))
}
async function savePrivate(path:string,value:unknown) {
  await writeFile(path, JSON.stringify(value,null,2), {mode:0o600})
}
async function exists(path:string) {
  try { await stat(path); return true } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}
