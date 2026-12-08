// Run only against the separately prepared, verified fixture. No DB creation,
// migrations, seeding or deletion belongs in the browser timing process.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const [variant, fixtureDirectory, bundlePath, outputDirectory, filter] = process.argv.slice(2)
assert.match(variant ?? '', /^(pilot|candidate|previous|reference|cold|mixed(?:-(?:candidate|previous|reference|memory-previous))?)$/)
const mixed = variant.startsWith('mixed')
// Only an explicitly selected historical bundle may omit scheme saves from its audit.
const preSchemeActivity = process.env.SCALE_PRE_SCHEME_ACTIVITY === '1'
if (preSchemeActivity) assert(['mixed-previous', 'mixed-memory-previous', 'mixed-reference'].includes(variant))
const inspectMixedHeap = mixed && ['inspect retained journal memory', 'trace journal heap after cache expiry'].includes(filter)
const traceMixedJournal = process.env.SCALE_OPERATOR_TRACE_JOURNAL === '1'
if (traceMixedJournal) {
  assert(['mixed','mixed-candidate','mixed-previous','mixed-reference'].includes(variant))
  assert.equal(filter,'ordinary writes and scheme edits five-import$')
}
const finalMixedPass = process.env.SCALE_OPERATOR_COMPARISON_PASS === 'final'
if (finalMixedPass) {
  assert(['mixed-candidate','mixed-previous','mixed-reference'].includes(variant))
  assert.equal(filter,'ordinary writes and scheme edits (four|five-import)$')
}
if (variant === 'mixed-memory-previous') assert.equal(filter,'trace journal heap after cache expiry')
const port = mixed ? '3193' : '3191'
const resource = process.env.AUDIT_SCALE_CONTAINER === '1'
const coldCore = variant === 'cold' && !resource && filter === 'direct statistics:|sections:|report journal:|report lnk:|report psto:|journal: draft|measured:'
const coldDetails = variant === 'cold' && !resource && filter === 'registries: line program|complete journal workbook:'
const coldNested = variant === 'cold' && !resource && filter === 'registries: line program, assignments and grouped joints|complete journal workbook:'
const coldWide = variant === 'cold' && !resource && filter === 'wide statistics cards:'
const coldLineTabs = variant === 'cold' && !resource && filter === 'line program: first full-control page and complete section summary'
const sharedActionsOnly = process.env.SCALE_SHARED_ACTIONS_ONLY === '1'
const focusedEntries = process.env.AUDIT_SCALE_FOCUSED_ENTRIES === '1'
const focusedRegistry = process.env.AUDIT_SCALE_FOCUSED_REGISTRY === '1'
const statisticsCpu = process.env.AUDIT_SCALE_STATISTICS_CPU === '1'
if (statisticsCpu) {
  assert(['candidate','previous','reference'].includes(variant))
  assert.equal(filter,'fixed statistics grid frames:')
}
if (focusedRegistry) {
  assert(['candidate','previous','reference'].includes(variant))
  assert.equal(filter,'documents: registries')
}
if (focusedEntries) {
  assert(['candidate','previous','reference'].includes(variant))
  assert.equal(filter,'sections:')
}
const evictCalendar = process.env.AUDIT_SCALE_EVICT_CALENDAR === '1'
if (evictCalendar) {
  assert(['candidate','previous','reference'].includes(variant))
  assert.equal(filter,'direct statistics:')
  assert(!resource)
}
if (resource) {
  assert.equal(variant, 'cold')
  assert(['cold: first useful journal frame|statistics: six complete reports', 'statistics: six complete reports',
    'resource: project statistics with independent count', 'resource: journal search during full statistics',
    'resource: quick welder period change','resource: switch from a running general report to LNK'].includes(filter))
  if (process.env.AUDIT_SCALE_STAT_TAB) {
    assert.equal(filter,'statistics: six complete reports')
    assert(['general','lnk','psto','supports','welders','lineSummary'].includes(process.env.AUDIT_SCALE_STAT_TAB))
  }
  if (process.env.AUDIT_SCALE_TAB_CLICK === '1') assert(process.env.AUDIT_SCALE_STAT_TAB)
} else if (variant === 'cold' && !coldCore && !coldDetails && !coldWide && !coldNested && !coldLineTabs) assert.equal(filter,'cold: first useful journal frame')
const fixture = await realpath(fixtureDirectory)
const temporary = await realpath(tmpdir())
assert(fixture.startsWith(temporary + sep))
const owner = JSON.parse(await readFile(join(fixture, 'owner.json'), 'utf8'))
if(coldLineTabs) {
  const before=JSON.parse(await readFile(join(fixture,'dispatcher-before.json'),'utf8'))
  assert.deepEqual(before.identity,owner)
  assert.equal(before.repeat,'line-tabs')
  assert(before.state.fullRebuild && before.state.sourceRevision>before.state.computedRevision)
}
let wideEdition = variant
if(coldCore || coldDetails || coldWide || coldNested) {
  const ready=JSON.parse(await readFile(join(fixture,'dispatcher-after.json'),'utf8'))
  assert.deepEqual(ready.identity,owner)
  assert.equal(ready.repeat,coldNested ? 3 : 2)
  assert.equal(ready.state.fullRebuild,false)
  assert.equal(ready.state.sourceRevision,ready.state.computedRevision)
  assert.equal(process.env.SCALE_OPERATOR_REPEATS,coldNested || coldWide ? '2' : '3')
  if(coldWide || coldNested) {
    assert(['candidate','previous','reference'].includes(ready.edition))
    wideEdition = ready.edition
  }
  if(coldDetails || coldWide) {
    const core=JSON.parse(await readFile(join(fixture,'core-complete.json'),'utf8'))
    assert.deepEqual(core.identity,owner)
    assert.equal(core.scenarios,7)
    assert.equal(core.downloads,6)
  }
}
assert.equal(owner.name, 'welding_tracker_500k_' + variant.replaceAll('-','_') + '_e2e')
assert(Number.isSafeInteger(Number(owner.oid)) && Number(owner.oid) > 0)
const settings = JSON.parse(await readFile(join(fixture, 'env.json'), 'utf8'))
const allowed = new Set(['E2E_AUTH_STATE','E2E_AUTH_PASSWORD','BETTER_AUTH_SECRET','BETTER_AUTH_URL','AUTH_MAIL_LOCAL_DIR','AUTH_MAIL_MODE','SMTP_HOST','DOCUMENT_TEMPLATE_STORAGE_PATH','LINE_SCHEME_STORAGE_PATH','LINE_SCHEME_STORAGE_DRIVER','E2E_EXPECTED_DB_OID','DATABASE_URL','E2E_DATABASE_PROFILE','E2E_PORT'])
for (const key of Object.keys(settings)) assert(allowed.has(key))
if (settings.DATABASE_URL) assert.equal(settings.DATABASE_URL,'postgresql://welding:welding@127.0.0.1:5432/' + owner.name)
if (settings.E2E_DATABASE_PROFILE) assert.equal(settings.E2E_DATABASE_PROFILE,'scale-500k-' + variant)
if (settings.E2E_EXPECTED_DB_OID) assert.equal(Number(settings.E2E_EXPECTED_DB_OID),Number(owner.oid))
if (settings.E2E_PORT) assert.equal(settings.E2E_PORT,port)
assert.equal(settings.LINE_SCHEME_STORAGE_DRIVER, 'local')
assert.equal(settings.AUTH_MAIL_MODE,'local')
assert.equal(settings.SMTP_HOST,'127.0.0.1')
assert.equal(new URL(settings.BETTER_AUTH_URL).origin,'http://127.0.0.1:'+port)
for (const key of ['LINE_SCHEME_STORAGE_PATH','DOCUMENT_TEMPLATE_STORAGE_PATH','E2E_AUTH_STATE']) assert((await realpath(settings[key])).startsWith(fixture + sep))
const bundle = await realpath(bundlePath)
assert((await stat(join(bundle, 'server', 'index.mjs'))).isFile())
const counters = await mkdtemp(join(tmpdir(),'welding-e2e-sql-'))
const out = resolve(outputDirectory)
await mkdir(out,{recursive:true})
assert.equal((await readdir(out)).length,0,'Choose a new output directory. Playwright clears the output directory at startup.')
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), LANG: 'ru_RU.UTF-8',
  ...(preSchemeActivity ? { SCALE_PRE_SCHEME_ACTIVITY: '1' } : {}),
  ...settings, DATABASE_URL:'postgresql://welding:welding@127.0.0.1:5432/' + owner.name,
  ...(finalMixedPass ? {SCALE_OPERATOR_COMPARISON_PASS:'final'} : {}),
  ...(inspectMixedHeap ? {SCALE_OPERATOR_INSPECT_HEAP:'1'} : {}),
  ...(traceMixedJournal ? {SCALE_OPERATOR_TRACE_JOURNAL:'1'} : {}),
  WELDING_ENV_LOADED:'1', E2E_EXPECTED_DB_OID:String(owner.oid), E2E_PORT:port, E2E_DATABASE_PROFILE:'scale-500k-' + variant,
  E2E_CHROME:'1', E2E_USE_PRODUCTION_BUILD:'1', E2E_AUDIT_OUTPUT_DIR:bundle, AUDIT_SQL_COUNTS:'1', AUDIT_MEMORY:'1',
  AUDIT_SQL_COUNTS_FILE:join(counters,'counts.json'), SCALE_NAVIGATION:!sharedActionsOnly && (variant === 'pilot' || variant === 'candidate') ? '1':'0',
  AUDIT_SCALE_FOCUSED_ENTRIES:focusedEntries ? '1':'0',
  AUDIT_SCALE_FOCUSED_REGISTRY:focusedRegistry ? '1':'0',
  AUDIT_SCALE_STATISTICS_CPU:statisticsCpu ? '1':'0',
  AUDIT_SCALE_WIDE_EDITION:wideEdition,
  AUDIT_SCALE_NESTED_ONLY:coldNested ? '1' : '0',
  AUDIT_SCALE_LINE_TAB_TIMING:coldLineTabs ? '1':'0',
  AUDIT_SCALE_PUBLISH_LINE_JOURNALS:variant === 'candidate' && filter === 'published line journals:' ? '1' : '0',
  AUDIT_500K_GRID_TIMING:filter === 'isolated: journal search' ? '1' : '0',
  AUDIT_500K_DOCUMENT_TIMING:filter?.includes('isolated: filtered document') ? '1' : '0',
  AUDIT_500K_STATISTICS_READS:!resource && (filter?.includes('statistics:') || filter?.includes('sections:')) ? '1' : '0',
  AUDIT_SCALE_EVICT_CALENDAR:evictCalendar ? '1':'0',
  SCALE_OPERATOR_REPEATS:process.env.SCALE_OPERATOR_REPEATS || '2', SMOOTHNESS_LABEL:variant, NODE_OPTIONS:'--max-old-space-size=8192' }
if (resource) {
  Object.assign(env, { AUDIT_SCALE_CONTAINER:'1', AUDIT_CONTAINER_MEMORY_MIB:'4096', AUDIT_CONTAINER_CPUS:'4',
    SCALE_OPERATOR_REPEATS:'1', SMOOTHNESS_LABEL:'resource-4cpu-4g',
    ...(process.env.AUDIT_SCALE_STAT_TAB ? { AUDIT_SCALE_STAT_TAB:process.env.AUDIT_SCALE_STAT_TAB } : {}),
    ...(process.env.AUDIT_SCALE_TAB_CLICK === '1' ? { AUDIT_SCALE_TAB_CLICK:'1' } : {}) })
}
assert(/^[1-6]$/.test(env.SCALE_OPERATOR_REPEATS))
const args = [resolve('node_modules/@playwright/test/cli.js'),'test',mixed ? 'system-scale-concurrent.spec.ts' : 'system-scale-operator.spec.ts','--output',out]
if (resource) args.push('--config=e2e/system-scale-resource.config.ts')
if (filter) args.push('--grep',filter)
const child = spawn(process.execPath,args,{env,stdio:'inherit'})
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal))
process.exitCode = await new Promise(resolve => child.on('exit',(code)=>resolve(code ?? 1)))

await writeFile(join(out,'system-scale-run.json'),JSON.stringify({variant,bundle,profile:env.E2E_DATABASE_PROFILE,
  database:owner.name,oid:Number(owner.oid),repeats:Number(env.SCALE_OPERATOR_REPEATS),filter,finalMixedPass,sharedActionsOnly,container:resource,exitCode:process.exitCode},null,2))
if(coldCore && process.exitCode===0) {
  const scenarios=(await readdir(out,{withFileTypes:true})).filter(entry=>entry.isDirectory() && entry.name.startsWith('system-scale-operator-'))
  assert.equal(scenarios.length,7)
  let downloads=0
  for(const entry of scenarios) {
    const proof=JSON.parse(await readFile(join(out,entry.name,'native-timings.json'),'utf8'))
    assert.deepEqual(proof.failureResponses,[])
    downloads+=proof.points.filter(point=>point.downloadCompleteMs>0).length
  }
  assert.equal(downloads,6)
  await writeFile(join(fixture,'core-complete.json'),JSON.stringify({identity:owner,bundle,repeats:3,scenarios:7,downloads}),{mode:0o600,flag:'wx'})
}
try { await copyFile(join(counters,'counts.json'),join(out,'server-counts.json')) }
catch (error) {
  // A rejected startup (for example, an occupied port) has no SQL evidence.
  if (!process.exitCode || error.code !== 'ENOENT') throw error
}
if(coldLineTabs && process.exitCode===0) await copyFile(join(counters,'scale-facet-trace.json'),join(out,'program-sql-phases.json'))
if (resource) {
  // The last periodic flush may precede a process-level OOM. Keep the
  // external container exit and cgroup evidence, including on a failed test.
  for (const name of ['container.json','scale-memory.ndjson']) {
    try { await copyFile(join(counters,name),join(out,name)) }
    catch (error) { if (!process.exitCode || error.code !== 'ENOENT') throw error }
  }
}
