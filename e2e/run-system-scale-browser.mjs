// Run only against the separately prepared, verified fixture. No DB creation,
// migrations, seeding or deletion belongs in the browser timing process.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'

const [variant, fixtureDirectory, bundlePath, outputDirectory, filter] = process.argv.slice(2)
assert.match(variant ?? '', /^(pilot|candidate|previous|reference|cold)$/)
const resource = process.env.AUDIT_SCALE_CONTAINER === '1'
const sharedActionsOnly = process.env.SCALE_SHARED_ACTIONS_ONLY === '1'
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
} else if (variant === 'cold') assert.equal(filter,'cold: first useful journal frame')
const fixture = await realpath(fixtureDirectory)
const temporary = await realpath(tmpdir())
assert(fixture.startsWith(temporary + sep))
const owner = JSON.parse(await readFile(join(fixture, 'owner.json'), 'utf8'))
assert.equal(owner.name, 'welding_tracker_500k_' + variant + '_e2e')
assert(Number.isSafeInteger(Number(owner.oid)) && Number(owner.oid) > 0)
const settings = JSON.parse(await readFile(join(fixture, 'env.json'), 'utf8'))
const allowed = new Set(['E2E_AUTH_STATE','E2E_AUTH_PASSWORD','BETTER_AUTH_SECRET','BETTER_AUTH_URL','AUTH_MAIL_LOCAL_DIR','AUTH_MAIL_MODE','SMTP_HOST','DOCUMENT_TEMPLATE_STORAGE_PATH','LINE_SCHEME_STORAGE_PATH','LINE_SCHEME_STORAGE_DRIVER','E2E_EXPECTED_DB_OID','DATABASE_URL','E2E_DATABASE_PROFILE','E2E_PORT'])
for (const key of Object.keys(settings)) assert(allowed.has(key))
if (settings.DATABASE_URL) assert.equal(settings.DATABASE_URL,'postgresql://welding:welding@127.0.0.1:5432/' + owner.name)
if (settings.E2E_DATABASE_PROFILE) assert.equal(settings.E2E_DATABASE_PROFILE,'scale-500k-' + variant)
if (settings.E2E_EXPECTED_DB_OID) assert.equal(Number(settings.E2E_EXPECTED_DB_OID),Number(owner.oid))
if (settings.E2E_PORT) assert.equal(settings.E2E_PORT,'3191')
assert.equal(settings.LINE_SCHEME_STORAGE_DRIVER, 'local')
assert.equal(settings.AUTH_MAIL_MODE,'local')
assert.equal(settings.SMTP_HOST,'127.0.0.1')
assert.equal(new URL(settings.BETTER_AUTH_URL).origin,'http://127.0.0.1:3191')
for (const key of ['LINE_SCHEME_STORAGE_PATH','DOCUMENT_TEMPLATE_STORAGE_PATH','E2E_AUTH_STATE']) assert((await realpath(settings[key])).startsWith(fixture + sep))
const bundle = await realpath(bundlePath)
assert((await stat(join(bundle, 'server', 'index.mjs'))).isFile())
const counters = await mkdtemp(join(tmpdir(),'welding-e2e-sql-'))
const out = resolve(outputDirectory)
await mkdir(out,{recursive:true})
assert.equal((await readdir(out)).length,0,'Choose a new output directory. Playwright clears the output directory at startup.')
const env = { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: tmpdir(), LANG: 'ru_RU.UTF-8',
  ...settings, DATABASE_URL:'postgresql://welding:welding@127.0.0.1:5432/' + owner.name,
  WELDING_ENV_LOADED:'1', E2E_EXPECTED_DB_OID:String(owner.oid), E2E_PORT:'3191', E2E_DATABASE_PROFILE:'scale-500k-' + variant,
  E2E_CHROME:'1', E2E_USE_PRODUCTION_BUILD:'1', E2E_AUDIT_OUTPUT_DIR:bundle, AUDIT_SQL_COUNTS:'1', AUDIT_MEMORY:'1',
  AUDIT_SQL_COUNTS_FILE:join(counters,'counts.json'), SCALE_NAVIGATION:!sharedActionsOnly && (variant === 'pilot' || variant === 'candidate') ? '1':'0',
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
const args = [resolve('node_modules/@playwright/test/cli.js'),'test','system-scale-operator.spec.ts','--output',out]
if (resource) args.push('--config=e2e/system-scale-resource.config.ts')
if (filter) args.push('--grep',filter)
const child = spawn(process.execPath,args,{env,stdio:'inherit'})
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal))
process.exitCode = await new Promise(resolve => child.on('exit',(code)=>resolve(code ?? 1)))

await writeFile(join(out,'system-scale-run.json'),JSON.stringify({variant,bundle,profile:env.E2E_DATABASE_PROFILE,
  database:owner.name,oid:Number(owner.oid),repeats:Number(env.SCALE_OPERATOR_REPEATS),filter,sharedActionsOnly,container:resource,exitCode:process.exitCode},null,2))
try { await copyFile(join(counters,'counts.json'),join(out,'server-counts.json')) }
catch (error) {
  // A rejected startup (for example, an occupied port) has no SQL evidence.
  if (!process.exitCode || error.code !== 'ENOENT') throw error
}
if (resource) {
  // The last periodic flush may precede a process-level OOM. Keep the
  // external container exit and cgroup evidence, including on a failed test.
  for (const name of ['container.json','scale-memory.ndjson']) {
    try { await copyFile(join(counters,name),join(out,name)) }
    catch (error) { if (!process.exitCode || error.code !== 'ENOENT') throw error }
  }
}
