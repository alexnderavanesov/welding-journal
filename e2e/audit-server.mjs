// Opt-in instrumentation of the unchanged production bundle. Normal runs log
// counts only. Explicit isolated group/wide-date fixture diagnostics below
// additionally capture their narrowly matched SQL and parameters. The separate
// joint-facet trace records timing/shape hashes only, never SQL or bind values.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { appendFileSync, writeFileSync, renameSync, readFileSync } from 'node:fs'
import { getHeapStatistics } from 'node:v8'
import { Session } from 'node:inspector'
import { channel } from 'node:diagnostics_channel'
import { AsyncLocalStorage } from 'node:async_hooks'
import { Server } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const resourceContainer = process.env.AUDIT_RESOURCE_CONTAINER === '1'
const multiuserScale = process.env.MULTIUSER_SCALE === '1'
const performanceProfile = process.env.E2E_DATABASE_PROFILE === 'precommit-performance'
const releaseAccessProfile = process.env.E2E_DATABASE_PROFILE === 'release-access'
const workflowProfile = process.env.E2E_DATABASE_PROFILE === 'precommit-workflows'
const fileRestore = process.env.E2E_DATABASE_PROFILE === 'audit-file-restore'
const scaleVariant = /^scale-500k-(candidate|previous|reference|pilot|cold|mixed(?:-(?:candidate|previous|reference|memory-previous))?)$/.exec(process.env.E2E_DATABASE_PROFILE ?? '')?.[1]
const mixedVariant=scaleVariant?.startsWith('mixed')
const scaleResource = process.env.AUDIT_SCALE_CONTAINER === '1'
if (scaleResource) {
  assert.equal(scaleVariant, 'cold')
  assert.equal(resourceContainer, true)
  assert.equal(process.versions.node.split('.')[0], '22')
  assert.equal(process.env.NODE_OPTIONS, undefined)
  assert.equal(readFileSync('/sys/fs/cgroup/memory.max','utf8').trim(), String(4 * 1024 ** 3))
  assert.equal(readFileSync('/sys/fs/cgroup/memory.swap.max','utf8').trim(),'0')
  const [quota,period] = readFileSync('/sys/fs/cgroup/cpu.max','utf8').trim().split(/\s+/).map(Number)
  assert.equal(quota / period,4)
}
if (scaleVariant || fileRestore) {
  assert.equal(resourceContainer, scaleResource)
  assert.equal(process.env.LINE_SCHEME_STORAGE_DRIVER, 'local')
  assert.match(process.env.E2E_EXPECTED_DB_OID ?? '', /^\d+$/)
}
if (releaseAccessProfile || workflowProfile) assert.equal(resourceContainer, false)
const s3Restore = process.env.E2E_DATABASE_PROFILE === 'line-scheme-s3-restore'
const s3Integration = process.env.E2E_DATABASE_PROFILE === 'line-scheme-s3' || s3Restore
if (s3Integration) {
  if (resourceContainer) assert.equal(process.env.E2E_S3_LINUX, '1')
  assert.equal(process.env.LINE_SCHEME_STORAGE_DRIVER, 's3')
  assert.equal(process.env.LINE_SCHEME_S3_BUCKET, 'welding-journal-schemes-test')
  assert.equal(process.env.LINE_SCHEME_S3_ENDPOINT, 'https://s3.ru-1.storage.selcloud.ru')
}
const databaseName = fileRestore ? 'welding_tracker_audit_restore_target_20261008' : scaleVariant ? `welding_tracker_500k_${scaleVariant.replaceAll('-','_')}_e2e` : s3Restore ? 'welding_tracker_s3_restore_20261111' : s3Integration ? 'welding_tracker_s3_e2e_20261111'
  : performanceProfile ? 'welding_tracker_precommit_perf_e2e'
  : releaseAccessProfile ? 'welding_tracker_release_access_e2e'
  : workflowProfile ? 'welding_tracker_precommit_workflows_e2e' : 'welding_tracker_e2e'
if (performanceProfile || releaseAccessProfile || workflowProfile) assert.equal(process.env.LINE_SCHEME_STORAGE_DRIVER, 'local')
assert.equal(process.env.DATABASE_URL, `postgresql://welding:welding@${resourceContainer ? 'host.docker.internal' : '127.0.0.1'}:5432/${databaseName}`)
assert.equal(process.env.PORT, resourceContainer ? '3000' : fileRestore ? '3192' : mixedVariant ? '3193' : scaleVariant ? '3191' : s3Restore ? '3109' : s3Integration ? '3107' : performanceProfile ? '3177' : releaseAccessProfile ? '3175' : multiuserScale ? process.env.E2E_PORT || '3100' : '3100')
assert.equal(process.env.E2E_USE_PRODUCTION_BUILD, '1')
// Saved comparison bundles live outside Vite's mutable .output directory.
// This changes only the local audit runner and keeps the dev server usable.
const root = resolve(process.env.E2E_AUDIT_OUTPUT_DIR ?? '.output', 'server')
const candidates = (await readdir(join(root, '_ssr'))).filter(name => /^db-.*\.mjs$/.test(name))
const sources = await Promise.all(candidates.map(name => readFile(join(root, '_ssr', name), 'utf8')))
const implementations = sources.filter(source => source.includes('async function createDatabase()'))
assert.equal(implementations.length, 1, 'Expected one database implementation, excluding re-export facades')
const source = implementations[0]
const imports = source.match(/\[drizzleModule, pgModule,[\s\S]*?Promise\.all\(\[([\s\S]*?)\]\)/)?.[1]
const pgPath = [...(imports ?? '').matchAll(/import\("([^"]+)"\)/g)][1]?.[1]
assert.match(pgPath ?? '', /^\.\.\/_libs\/[\w.-]+\.mjs$/)
const pg = (await import(pathToFileURL(resolve(root, '_ssr', pgPath)).href)).default
assert.equal(typeof pg.Client.prototype.query, 'function')
if (scaleVariant || fileRestore || multiuserScale || (resourceContainer && process.env.AUDIT_MIXED_LOAD === '1')) {
  assert.match(process.env.E2E_EXPECTED_DB_OID ?? '', /^[1-9]\d*$/)
  const acquire = pg.Pool.prototype.connect
  const verifyQuery = pg.Client.prototype.query
  const verified = new WeakSet()
  pg.Pool.prototype.connect = function (callback) {
    if (!callback) return new Promise((resolve, reject) => this.connect((error, client) => error ? reject(error) : resolve(client)))
    return acquire.call(this, (error, client, release) => {
      if (error || verified.has(client)) return callback(error, client, release)
      verifyQuery.call(client, 'select current_database() as name, oid::text as oid from pg_database where datname=current_database()')
        .then(({ rows }) => {
          assert.deepEqual(rows, [{ name: databaseName, oid: process.env.E2E_EXPECTED_DB_OID }])
          verified.add(client)
        })
        .then(() => callback(null, client, release), failure => { release(failure); callback(failure) })
    })
  }
}
const file = process.env.AUDIT_SQL_COUNTS_FILE
assert(resourceContainer ? file === '/audit-counts/counts.json'
  : file?.startsWith(join(tmpdir(), 'welding-e2e-sql-')) && file.endsWith('/counts.json'))
const counts = { statements: 0, operations: {}, rpcStatements: {}, rpcReleaseReadinessStatements: {} }
const timedReportRoutes = new Set(['/api/document-history-report','/api/report-excel'])
const timeDocumentReports = process.env.AUDIT_500K_DOCUMENT_TIMING === '1'
if (timeDocumentReports) {
  assert(scaleVariant && process.env.AUDIT_MEMORY === '1')
  counts.documentReportReads = []
}
let timedGridRpc
let timedStatisticsRpc
const statisticsScope = new AsyncLocalStorage()
const mixedRpcs = new Map()
const mixedScope = new AsyncLocalStorage()
const mixedTransactions = new WeakMap()
if (mixedVariant || process.env.AUDIT_500K_GRID_TIMING === '1' || process.env.AUDIT_500K_STATISTICS_READS === '1') {
  assert(scaleVariant && process.env.AUDIT_MEMORY === '1')
  const manifests = (await readdir(root)).filter(name => name.includes('tanstack-start-server-fn-resolver') && name.endsWith('.mjs'))
  assert.equal(manifests.length, 1)
  const manifest = await readFile(join(root, manifests[0]), 'utf8')
  if (mixedVariant) {
    for (const match of manifest.matchAll(/"([a-f0-9]{64})":\s*\{\s*functionName:\s*"(importWeldJoints|updateWeldJoint|changeSystemDocumentDate)_createServerFn_handler"/g)) {
      mixedRpcs.set(match[1], match[2])
    }
    assert.equal(mixedRpcs.size, 3)
    counts.mixedWrites = []
  }
  if (process.env.AUDIT_500K_GRID_TIMING === '1') {
    timedGridRpc = manifest.match(/"([a-f0-9]{64})":\s*\{\s*functionName:\s*"readJournalGrid_createServerFn_handler"/)?.[1]
    assert(timedGridRpc)
    counts.gridReads = []
  }
  if (process.env.AUDIT_500K_STATISTICS_READS === '1') {
    timedStatisticsRpc = manifest.match(/"([a-f0-9]{64})":\s*\{\s*functionName:\s*"getStatisticsServerResult_createServerFn_handler"/)?.[1]
    assert(timedStatisticsRpc)
    counts.statisticsRequests = []
  }
}
if (s3Integration) {
  counts.s3Requests = {}
  channel('http.client.request.start').subscribe(({ request }) => {
    if (request.getHeader('host') !== 'welding-journal-schemes-test.s3.ru-1.storage.selcloud.ru') return
    // Counters only: never record authorization, signatures, object keys or headers.
    const operation = request.method + (request.getHeader('range') ? '_RANGE' : '')
    counts.s3Requests[operation] = (counts.s3Requests[operation] ?? 0) + 1
  })
}
const jointFacetTrace = process.env.DEEP_JOINT_FACET_CACHE === '1'
const foundRecheck = process.env.DEEP_POPUP_FOUND_RECHECK === '1'
if (foundRecheck) {
  assert.equal(jointFacetTrace, true)
  assert.equal(process.env.DEEP_PRIORITY_POPUP, '1')
  assert.equal(process.env.DEEP_POPUP_REPORTS, 'journal')
}
let facetTrace, facetScope, facetRpcIds
const flushFacetTrace = () => {
  if (!jointFacetTrace) return
  const target = file.replace(/counts\.json$/, 'joint-facet-trace.json')
  writeFileSync(target + '.tmp', JSON.stringify(facetTrace))
  renameSync(target + '.tmp', target)
}
if (jointFacetTrace) {
  assert.equal(resourceContainer, false)
  assert.equal(process.env.DEEP_POPUP_ROWS, '200000')
  assert.notEqual(process.env.DEEP_FILTER_HTTP_GROUP_REPRO, '1')
  assert.notEqual(process.env.DEEP_WIDE_DATE_CHOICE, '1')
  assert.match(process.env.DEEP_JOINT_FACET_LABEL ?? '', /^[a-z0-9][a-z0-9-]{0,63}$/)
  assert(process.env.E2E_AUDIT_OUTPUT_DIR && resolve(process.env.E2E_AUDIT_OUTPUT_DIR) !== resolve('.output'))
  const manifests = (await readdir(root)).filter(name => name.includes('tanstack-start-server-fn-resolver') && name.endsWith('.mjs'))
  assert.equal(manifests.length, 1)
  const manifest = await readFile(join(root, manifests[0]), 'utf8')
  const names = new Set(['readJournalFilterPage_createServerFn_handler', 'selectJournalFilterValues_createServerFn_handler'])
  facetRpcIds = new Set([...manifest.matchAll(/"([a-f0-9]{64})":\s*\{\s*functionName:\s*"([^"\n]+)"/g)]
    .filter(match => names.has(match[2])).map(match => match[1]))
  assert.equal(facetRpcIds.size, 2)
  facetScope = new AsyncLocalStorage()
  facetTrace = { version: 'joint-facet-http-sql-v1', label: process.env.DEEP_JOINT_FACET_LABEL,
    clock: 'performance.now milliseconds in this server process', requests: [], statements: 0 }
}
// Independent of the historical 200k-only experiment. All existing runner and
// database guards above still apply; no SQL text or bind values are retained.
const scaleRows = process.env.AG_GRID_SCALE_ROWS
const scaleProgramTabs = process.env.AUDIT_SCALE_LINE_TAB_TIMING === '1'
let scaleFacetTrace, scaleFacetScope, scaleFacetRpcNames
let scaleFacetDirty = false
const flushScaleFacetTrace = () => {
  if (!scaleFacetTrace || !scaleFacetDirty) return
  const target = file.replace(/counts\.json$/, 'scale-facet-trace.json')
  writeFileSync(target + '.tmp', JSON.stringify(scaleFacetTrace))
  renameSync(target + '.tmp', target)
  scaleFacetDirty = false
}
if (scaleRows !== undefined || scaleProgramTabs) {
  if (scaleProgramTabs) {
    assert.equal(scaleVariant,'cold')
    assert.equal(scaleRows,undefined)
  } else assert(['50000', '250000'].includes(scaleRows), 'AG_GRID_SCALE_ROWS must be 50000 or 250000')
  assert.equal(resourceContainer, false)
  assert.equal(jointFacetTrace, false, 'Keep the historical joint-facet trace separate')
  assert.notEqual(process.env.DEEP_FILTER_HTTP_GROUP_REPRO, '1')
  assert.notEqual(process.env.DEEP_WIDE_DATE_CHOICE, '1')
  const manifests = (await readdir(root)).filter(name => name.includes('tanstack-start-server-fn-resolver') && name.endsWith('.mjs'))
  assert.equal(manifests.length, 1)
  const manifest = await readFile(join(root, manifests[0]), 'utf8')
  const names = new Set((scaleProgramTabs ? ['getLineProgramPage','getLineProgramSection'] : ['readJournalFilterPage', 'selectJournalFilterValues', 'listJournalFilterOptions',
    'listWeldColumnFilterOptions', 'listSystemDocumentHistoryFilterOptions', 'listRemoteGeneratedDocumentHistoryFilterOptions',
    'listPstoLineFilterOptions', 'listPstoExceptionFilterOptions']).map(name => `${name}_createServerFn_handler`))
  scaleFacetRpcNames = new Map([...manifest.matchAll(/"([a-f0-9]{64})":\s*\{\s*functionName:\s*"([^"\n]+)"/g)]
    .filter(match => names.has(match[2])).map(match => [match[1], match[2].replace(/_createServerFn_handler$/, '')]))
  assert.equal(scaleFacetRpcNames.size, names.size, 'Expected all scale facet endpoints in the saved bundle')
  scaleFacetScope = new AsyncLocalStorage()
  scaleFacetTrace = { version: scaleProgramTabs ? 'line-program-tabs-http-sql-v1':'ag-grid-scale-facet-http-sql-v1', rows: scaleProgramTabs ? 500000:Number(scaleRows),
    ...(scaleProgramTabs ? {timeOrigin:performance.timeOrigin}:{}),
    clock: 'performance.now milliseconds in this server process',
    parameterShapeSampling: 'first 32 parameters; first 8 array items; at most 3 array levels; lengths retained',
    limits: { requests: 256, statements: 4096 }, requests: [], statements: 0, droppedRequests: 0, droppedStatements: 0 }
  scaleFacetDirty = true
}
let facetCpuControl
if (process.env.DEEP_JOINT_FACET_CPU === '1') {
  assert.equal(jointFacetTrace, true)
  assert.equal(process.env.AUDIT_SQL_COUNTS, '1')
  assert.equal(resolve(process.env.E2E_AUDIT_OUTPUT_DIR ?? ''), resolve('outputs/deep-optimization-2026-11-01/candidate-6-output'))
  assert.equal(process.env.DEEP_JOINT_FACET_LABEL, 'joint-facet-cpu-candidate6-200000')
  assert.equal(process.env.E2E_BASELINE_SCHEMA_TIME, undefined)
  assert.notEqual(process.env.E2E_DEEP_JOINT_CHOICE_BASELINE, '1')
  assert(!process.env.AUDIT_CPU_PROFILE && !process.env.AUDIT_HEAP_PROFILE, 'Disable other audit profilers')
  assert(![...process.execArgv, process.env.NODE_OPTIONS ?? ''].some(value => /--(?:cpu-prof|heap-prof|prof)(?:\s|=|$)/.test(value)), 'Disable CLI profilers')
  const { createJointFacetCpuControl } = await import('./joint-facet-cpu.mjs')
  facetCpuControl = await createJointFacetCpuControl({ countsFile: file, label: process.env.DEEP_JOINT_FACET_LABEL })
}
// Keep endpoint budgets independent of other browser tabs and background RPCs.
// Store only the generated RPC identifier and submission count, never payloads.
const rpcScope = new AsyncLocalStorage()
const emit = Server.prototype.emit
Server.prototype.emit = function (event, ...args) {
  if (facetCpuControl && event === 'request' && facetCpuControl(args[0], args[1])) return true
  if (timeDocumentReports && event === 'request' && timedReportRoutes.has(args[0]?.url)) {
    return rpcScope.run(args[0].url, () => emit.call(this, event, ...args))
  }
  const rpc = event === 'request' && /^\/_serverFn\/([\w-]+)(?:\?|$)/.exec(args[0]?.url ?? '')?.[1]
  if (mixedVariant && mixedRpcs.has(rpc)) {
    const request = { name:mixedRpcs.get(rpc), start:Date.now(), transactions:[], slowStatements:[] }
    const role = args[0].headers['x-scale-document-workspace']
    if (request.name === 'changeSystemDocumentDate' && (role === 'lnk' || role === 'psto')) {
      request.workspace = role
      request.lockStatements = []
    }
    counts.mixedWrites.push(request)
    args[1].once('finish', () => { request.end=Date.now(); request.status=args[1].statusCode })
    return rpcScope.run(rpc, () => mixedScope.run(request, () => emit.call(this,event,...args)))
  }
  if (timedStatisticsRpc && rpc===timedStatisticsRpc && counts.statisticsRequests.length<500) {
    // An initial visit can reuse a persisted value from a previous process.
    // Correlate the cache read and work on welds with this browser request.
    const request={startedAt:Date.now(),sqlStatements:0,weldQueries:0,cacheHits:[],cacheWrites:0}
    counts.statisticsRequests.push(request)
    args[1].once('close',()=>{request.endedAt=Date.now()})
    return rpcScope.run(rpc,()=>statisticsScope.run(request,()=>emit.call(this,event,...args)))
  }
  if (jointFacetTrace && rpc && facetRpcIds.has(rpc) && (foundRecheck || args[0]?.headers['x-e2e-facet-trace-id'] !== undefined)) {
    const id = foundRecheck ? `recheck-${facetTrace.requests.length}` : args[0].headers['x-e2e-facet-trace-id']
    assert.match(id, foundRecheck ? /^recheck-\d+$/ : /^facet-c[0-2]-(?:expired|within-16s|across-31s)-(?:first|match|select)$/)
    assert(facetTrace.requests.length < 128 && !facetTrace.requests.some(entry => entry.id === id))
    const entry = { id, rpc, start: performance.now(), sql: [] }
    facetTrace.requests.push(entry)
    const response = args[1]
    let completed = false
    const end = completion => {
      if (completed) return
      completed = true
      entry.end = performance.now(); entry.milliseconds = entry.end - entry.start
      entry.completion = completion; entry.status = response.statusCode
      flushFacetTrace()
    }
    response.once('finish', () => end('finish'))
    response.once('close', () => end('close'))
    return rpcScope.run(rpc, () => facetScope.run(entry, () => emit.call(this, event, ...args)))
  }
  if (scaleFacetTrace && rpc && scaleFacetRpcNames.has(rpc)) {
    if (scaleFacetTrace.requests.length >= scaleFacetTrace.limits.requests) {
      scaleFacetTrace.droppedRequests++; scaleFacetDirty = true
    } else {
      const entry = { id: `scale-facet-${scaleFacetTrace.requests.length}`, rpc, name: scaleFacetRpcNames.get(rpc),
        start: performance.now(), sql: [] }
      scaleFacetTrace.requests.push(entry); scaleFacetDirty = true
      const response = args[1]
      let completed = false
      const end = completion => {
        if (completed) return
        completed = true
        entry.end = performance.now(); entry.milliseconds = entry.end - entry.start
        entry.completion = completion; entry.status = response.statusCode; scaleFacetDirty = true
      }
      response.once('finish', () => end('finish'))
      response.once('close', () => end('close'))
      return rpcScope.run(rpc, () => scaleFacetScope.run(entry, () => emit.call(this, event, ...args)))
    }
  }
  return rpc ? rpcScope.run(rpc, () => emit.call(this, event, ...args)) : emit.call(this, event, ...args)
}
const dispatcherCalculations = []
// Explicit local diagnostic run only; the normal timing run has no profiler.
// Capture through the first substantial calculation, excluding later idle time.
if (process.env.AUDIT_CPU_PROFILE === '1') {
  const profiler = new Session()
  profiler.connect()
  const post = (method) => new Promise((resolve, reject) => profiler.post(method, (error, value) => error ? reject(error) : resolve(value)))
  await post('Profiler.enable')
  await post('Profiler.start')
  const finish = async metrics => {
    if (metrics.milliseconds < 1_000) return
    channel('welding.dispatcher.full-calculation').unsubscribe(finish)
    try {
      const { profile } = await post('Profiler.stop')
      writeFileSync(file.replace(/counts\.json$/, 'dispatcher.cpuprofile'), JSON.stringify(profile))
    } finally { profiler.disconnect() }
  }
  channel('welding.dispatcher.full-calculation').subscribe(finish)
}
channel('welding.dispatcher.scoped-calculation').subscribe(metrics => {
  dispatcherCalculations.push({ ...metrics, kind: 'scoped' })
  if (dispatcherCalculations.length > 20) dispatcherCalculations.shift()
})
channel('welding.dispatcher.full-calculation').subscribe(metrics => {
  dispatcherCalculations.push(metrics)
  if (dispatcherCalculations.length > 20) dispatcherCalculations.shift()
})
const resources = resourceContainer || process.env.AUDIT_MEMORY === '1' ? { heapLimitBytes: getHeapStatistics().heap_size_limit,
  node: process.version, rssPeakBytes: 0, heapUsedPeakBytes: 0, cgroup: {}, samples: [], reads: {} } : undefined
// Diagnostic only: sample allocation stacks without a full, stop-the-world heap
// snapshot. Acceptance runs leave this off and keep the original resource cap.
if (resources && ['1', 'peak'].includes(process.env.AUDIT_HEAP_PROFILE)) {
  const session = new Session()
  session.connect()
  const post = (method, params = {}) => new Promise((resolve, reject) => session.post(method, params, (error, result) => error ? reject(error) : resolve(result)))
  await post('HeapProfiler.startSampling', { samplingInterval: 1024 * 1024 })
  let pending = false, peakCaptured = false
  setInterval(async () => {
    if (pending) return
    if (process.env.AUDIT_HEAP_PROFILE === 'peak') {
      if (peakCaptured || process.memoryUsage().heapUsed < 600 * 1024 ** 2) return
      peakCaptured = true
    }
    pending = true
    try {
      const { profile } = await post('HeapProfiler.getSamplingProfile')
      const allocations = new Map()
      function visit(node, parent = '') {
        const frame = node.callFrame
        const name = `${frame.functionName || '(anonymous)'} @ ${frame.url.split('/').at(-1)}:${frame.lineNumber + 1}`
        const stack = `${parent} > ${name}`.split(' > ').slice(-6).join(' > ')
        if (node.selfSize) allocations.set(stack, (allocations.get(stack) ?? 0) + node.selfSize)
        for (const child of node.children) visit(child, stack)
      }
      visit(profile.head)
      resources.allocations = [...allocations].sort((a, b) => b[1] - a[1]).slice(0, 30)
      resources.allocationUptime = Math.round(process.uptime())
      const total = [...allocations.values()].reduce((sum, bytes) => sum + bytes, 0)
      if (total > (resources.peakAllocationBytes ?? 0)) {
        resources.peakAllocationBytes = total
        resources.peakAllocationStacks = resources.allocations
        resources.peakAllocationUptime = resources.allocationUptime
      }
    } catch (error) { resources.profileError = error.message }
    finally { pending = false }
  }, 1000).unref()
}
const original = pg.Client.prototype.query
// Enabled only for the explicitly labelled synthetic HTTP requests above.
// Keep the original pg promise/return value and callback receiver/arguments.
function traceFacetQuery(client, args, sqlText, operation, request, trace = facetTrace) {
  const scale = trace === scaleFacetTrace
  if (scale && trace.statements >= trace.limits.statements) {
    trace.droppedStatements++; scaleFacetDirty = true
    return original.apply(client, args)
  }
  trace.statements++
  if (scale) scaleFacetDirty = true
  else assert(trace.statements <= 2048, 'Joint-facet diagnostic statement bound exceeded')
  const shape = (value, depth = 0) => value === null ? 'null' : value === undefined ? 'undefined'
    : typeof value === 'string' ? { type: 'string', length: value.length }
    : Array.isArray(value) ? { type: 'array', length: value.length,
      items: (scale ? depth < 3 ? value.slice(0, 8) : [] : value).map(item => shape(item, depth + 1)) }
    : value instanceof Date ? 'date' : Buffer.isBuffer(value) ? { type: 'buffer', length: value.length }
    : typeof value
  const parameters = Array.isArray(args[1]) ? args[1] : args[0]?.values ?? []
  const hash = value => createHash('sha256').update(value).digest('hex')
  const parameterShape = scale ? { length: parameters.length, items: parameters.slice(0, 32).map(value => shape(value)) }
    : parameters.map(value => shape(value))
  const entry = { sequence: trace.statements, operation, start: performance.now(),
    sqlShapeSha256: hash(sqlText ?? ''), parameterShapeSha256: hash(JSON.stringify(parameterShape)),
    ...(scale ? { sqlFeatures: { distinct: /\bdistinct\b/i.test(sqlText ?? ''), groupBy: /\bgroup\s+by\b/i.test(sqlText ?? ''),
      limit: /\blimit\b/i.test(sqlText ?? '') } } : {}) }
  if(scaleProgramTabs) {
    entry.tables=[...new Set([...String(sqlText).matchAll(/\b(?:from|join|into|update)\s+(?:"?public"?\.)?"?([a-z_][a-z_0-9]*)/gi)].map(match=>match[1]))]
    entry.rowLock=/\bfor\s+(?:no\s+key\s+)?update\b/i.test(sqlText)
  }
  request.sql.push(entry)
  let completed = false
  const end = (error, reply, completion) => {
    if (completed) return
    completed = true
    entry.end = performance.now(); entry.milliseconds = entry.end - entry.start; entry.completion = completion
    if (error) entry.error = { kind: 'query-error', ...(typeof error.code === 'string' && /^[A-Z0-9]{5}$/.test(error.code) ? { sqlState: error.code } : {}) }
    else if (reply) { entry.rows = reply.rowCount ?? null; entry.columns = reply.fields?.length ?? null }
    if (scale) scaleFacetDirty = true
    else if (request.end !== undefined) flushFacetTrace()
  }
  const callback = typeof args.at(-1) === 'function' ? args.at(-1) : undefined
  const forwarded = callback ? [...args.slice(0, -1), function (...values) {
    end(values[0], values[1], 'callback')
    return callback.apply(this, values)
  }] : args
  try {
    const result = original.apply(client, forwarded)
    if (!callback && typeof result?.then === 'function') result.then(reply => end(undefined, reply, 'promise'), error => end(error, undefined, 'promise'))
    else if (!callback) end(undefined, undefined, 'unobserved-query-contract')
    return result
  } catch (error) { end(error, undefined, 'synchronous-throw'); throw error }
}
// Explicit synthetic-fixture diagnostic only. Capture the actual large group
// read and its non-executing plan before it can stall; never enable this during
// acceptance timings or against any database outside the runner guard above.
const groupRepro = process.env.DEEP_FILTER_HTTP_GROUP_REPRO === '1'
if (groupRepro) {
  assert.equal(resourceContainer, false)
  assert.equal(process.env.DEEP_FILTER_HTTP, '1')
  assert.equal(process.env.PORT, '3100')
}
const wideDate = process.env.DEEP_WIDE_DATE_CHOICE === '1'
if (wideDate) {
  assert.equal(resourceContainer, false)
  assert.equal(process.env.PORT, '3100')
  assert.equal(process.env.DEEP_POPUP_ROWS, '200000')
  assert.equal(groupRepro, false)
}
let wideDateSequence = 0
async function captureWideDateLeaf(client, args, sqlText, rpc) {
  assert(!args.some(value => typeof value === 'function'), 'Wide-date capture requires a promise query')
  const parameters = Array.isArray(args[1]) ? args[1] : args[0]?.values ?? []
  const record = { sequence: ++wideDateSequence, backendPid: client.processID, rpc,
    capturedAt: new Date().toISOString(), sql: sqlText, parameters, startedAt: new Date().toISOString() }
  const diagnosticFile = file.replace(/counts\.json$/, 'wide-date-leaf.json')
  const save = () => {
    writeFileSync(diagnosticFile + '.tmp', JSON.stringify(record))
    renameSync(diagnosticFile + '.tmp', diagnosticFile)
  }
  save()
  try {
    // No EXPLAIN, query rewrite or settings changes on the HTTP path.
    const result = await original.apply(client, args)
    record.completedAt = new Date().toISOString()
    record.rows = result.rowCount
    save()
    return result
  } catch (error) {
    record.queryError = error.message
    save()
    throw error
  }
}
let groupReproSequence = 0
async function explainGroupRepro(client, args, sqlText) {
  assert(!args.some(value => typeof value === 'function'), 'Group repro requires a promise query')
  const parameters = Array.isArray(args[1]) ? args[1] : args[0]?.values ?? []
  const record = { sequence: ++groupReproSequence, backendPid: client.processID,
    capturedAt: new Date().toISOString(), sql: sqlText, parameters }
  const diagnosticFile = file.replace(/counts\.json$/, 'group-repro-member.json')
  const save = () => {
    writeFileSync(diagnosticFile + '.tmp', JSON.stringify(record))
    renameSync(diagnosticFile + '.tmp', diagnosticFile)
  }
  save()
  try {
    const plan = await original.call(client, { text: 'EXPLAIN (FORMAT JSON) ' + sqlText, values: parameters })
    record.plan = plan.rows
  } catch (error) {
    record.planError = error.message
    save()
    throw error
  }
  record.startedAt = new Date().toISOString()
  save()
  try {
    const result = await original.apply(client, args)
    record.completedAt = new Date().toISOString()
    record.rows = result.rowCount
    save()
    return result
  } catch (error) {
    record.queryError = error.message
    save()
    throw error
  }
}
// The process-wide release gate expires after five seconds, so its two exact
// metadata probes can belong to any RPC. Keep them visible and separately
// attributable; never grant an arbitrary extra-query allowance to access tests.
const releaseReadinessStatements = new Set([
  "select to_regclass('public.app_settings') is not null as available",
  'select (select value from public.app_settings where key = $1) as release, (select value from public.app_settings where key = $2) as transition, (select value from public.app_settings where key = $3) as preliminary',
  'select (select value from public.app_settings where key = $1) as release, (select value from public.app_settings where key = $2) as transition, (select value from public.app_settings where key = $3) as preliminary, (select value from public.app_settings where key = $4) as document_identities',
])
pg.Client.prototype.query = function (...args) {
  counts.statements++
  const scope = rpcScope.getStore()
  const reportRoute = timeDocumentReports && timedReportRoutes.has(scope) ? scope : undefined
  const rpc = reportRoute ? undefined : scope
  if (rpc) counts.rpcStatements[rpc] = (counts.rpcStatements[rpc] ?? 0) + 1
  const sql = typeof args[0] === 'string' ? args[0] : args[0]?.text
  if (rpc && typeof sql === 'string' && sql.length < 500 && releaseReadinessStatements.has(sql.replace(/\s+/g, ' ').trim())) {
    counts.rpcReleaseReadinessStatements[rpc] = (counts.rpcReleaseReadinessStatements[rpc] ?? 0) + 1
  }
  const operation = /^\s*(\w+)/.exec(sql ?? '')?.[1]?.toUpperCase() ?? 'OTHER'
  const mixedRequest = mixedVariant ? mixedScope.getStore() : undefined
  if (mixedRequest) {
    if (operation === 'BEGIN') {
      const transaction = { beginSentAt:Date.now() }
      mixedRequest.transactions.push(transaction)
      mixedTransactions.set(this,transaction)
    } else {
      const transaction = mixedTransactions.get(this)
      if (transaction) {
        // A subsequent query has been issued after BEGIN succeeded. COMMIT
        // submission bounds the interval from below; file/HTTP time is excluded.
        transaction.activeFrom ??= Date.now()
        if (/\b(?:insert\s+into|update|delete\s+from)\s+(?:"?public"?\.)?"?weld_joints"?\b/i.test(sql)) {
          transaction.weldMutationAt ??= Date.now()
        }
        if (operation === 'COMMIT' || operation === 'ROLLBACK') {
          transaction.end=Date.now()
          transaction.outcome=operation
          mixedTransactions.delete(this)
        }
      }
    }
  }
  const statistic = timedStatisticsRpc && rpc===timedStatisticsRpc ? statisticsScope.getStore() : undefined
  const snapshotRead = statistic && sql?.includes('"derived_calculation_cache"') && (
    (operation === 'WITH' && sql.includes('"ensure_state"')) ||
    (operation === 'SELECT' && sql.includes('cache.payload') && sql.includes('cache.source_revision = state.source_revision'))
  )
  if (statistic) {
    statistic.sqlStatements++
    if (sql?.includes('"weld_joints"')) statistic.weldQueries++
    if (operation==='INSERT' && sql?.includes('"derived_calculation_cache"')) statistic.cacheWrites++
  }
  counts.operations[operation] = (counts.operations[operation] ?? 0) + 1
  const captureWideDate = wideDate && rpc && operation === 'SELECT'
    && sql.includes('"weld_joints".xmin::text as "row_version"') && sql.includes('union all')
    && (Array.isArray(args[1]) ? args[1] : args[0]?.values ?? []).includes('%E2E-DEEP-POPUP%')
  const facetRequest = jointFacetTrace ? facetScope.getStore() : undefined
  const scaleFacetRequest = scaleFacetTrace ? scaleFacetScope.getStore() : undefined
  let recordRead
  if (resources && (operation === 'SELECT' || reportRoute || snapshotRead)) {
    const table = /\bfrom\s+"(\w+)"/i.exec(sql ?? '')?.[1] ?? 'metadata'
    const kind = table === 'weld_joints' && /join\s+"line_programs"/i.test(sql) ? 'weld_joints_join_line_programs' : table
    const started = performance.now()
    if (scaleResource && statistic) statistic.lastReadStarted={table:kind,at:Date.now(),heap:process.memoryUsage().heapUsed}
    // Store durations, sizes and statement fingerprints. The cache snapshot
    // only records whether it contains a payload, never the payload itself.
    recordRead = reply => {
      if (snapshotRead && reply.rows?.length) {
        const row=reply.rows?.[0]
        const payload=Array.isArray(row) ? row[reply.fields.findIndex(field=>field.name==='payload')] : row?.payload
        statistic.cacheHits.push(typeof payload==='string')
      }
      const timedReads = reportRoute ? counts.documentReportReads : timedGridRpc && rpc === timedGridRpc ? counts.gridReads : undefined
      if (timedReads && (reportRoute || performance.now() - started > 20) && timedReads.length < 1000) {
        // A timestamp and the statement fingerprint let the browser correlate
        // slow SQL to the observed HTTP. No SQL text or values are recorded.
        timedReads.push({ startedAt: performance.timeOrigin + started, milliseconds: performance.now() - started,
          rows: reply.rowCount, table: kind, ...(reportRoute ? {route:reportRoute,operation}:{}), shape: createHash('sha256').update(sql).digest('hex').slice(0, 16) })
      }
      if (operation !== 'SELECT') return
      if (statistic) {
        const tables = statistic.rowsRead ??= {}
        tables[kind] = (tables[kind] ?? 0) + (reply.rowCount ?? 0)
      }
      if (scaleResource && statistic) statistic.lastReadFinished={table:kind,at:Date.now(),rows:reply.rowCount,columns:reply.fields?.length,heap:process.memoryUsage().heapUsed}
      const reading = resources.reads[kind] ??= { calls: 0, rows: 0, totalMilliseconds: 0, maxRows: 0, maxWideRows: 0, maxColumns: 0, maxMilliseconds: 0 }
      reading.calls++; reading.rows += reply.rowCount ?? 0
      reading.totalMilliseconds += performance.now() - started
      reading.maxRows = Math.max(reading.maxRows, reply.rowCount ?? 0)
      reading.maxColumns = Math.max(reading.maxColumns, reply.fields?.length ?? 0)
      if ((reply.fields?.length ?? 0) > 10) reading.maxWideRows = Math.max(reading.maxWideRows, reply.rowCount ?? 0)
      reading.maxMilliseconds = Math.max(reading.maxMilliseconds, Math.round(performance.now() - started))
      const milliseconds = performance.now() - started
      if (milliseconds >= 100) {
        resources.slowReads ??= []
        resources.slowReads.push({ table: kind, milliseconds, rows: reply.rowCount, columns: reply.fields?.map(field => field.name), uptimeSeconds: process.uptime() })
        if (resources.slowReads.length > 100) resources.slowReads.shift()
      }
    }
  }
  // Pool.query forwards a callback to Client.query even when its caller awaits
  // a promise. Transaction clients return promises directly. Observe both
  // contracts without changing the original return value or callback receiver.
  if (mixedRequest) {
    const started=performance.now(), recordResources=recordRead
    recordRead=reply=>{
      recordResources?.(reply)
      const duration=performance.now()-started
      if (mixedRequest.lockStatements && /pg_advisory_xact_lock|for (?:no key )?update/i.test(sql)) {
        mixedRequest.lockStatements.push({kind:sql.includes('pg_advisory_xact_lock') ? 'advisory' : 'row',
          ms:Math.round(duration), shape:createHash('sha256').update(sql).digest('hex').slice(0,16)})
      }
      if(duration>=50&&mixedRequest.slowStatements.length<64) {
        const tables=['weld_joints','generated_documents','generated_document_weld_joints','line_programs',
          'dispatcher_task_pages','dispatcher_row_tasks','app_settings'].filter(table=>sql?.includes(table))
        mixedRequest.slowStatements.push({operation,tables,ms:Math.round(duration),rows:reply.rowCount,
          shape:createHash('sha256').update(sql).digest('hex').slice(0,16)})
      }
    }
  }
  const callback = recordRead && typeof args.at(-1) === 'function' ? args.at(-1) : undefined
  const forwarded = callback ? [...args.slice(0, -1), function (...values) {
    if (!values[0]) recordRead(values[1])
    return callback.apply(this, values)
  }] : args
  const result = facetRequest ? traceFacetQuery(this, forwarded, sql, operation, facetRequest)
    : scaleFacetRequest ? traceFacetQuery(this, forwarded, sql, operation, scaleFacetRequest, scaleFacetTrace)
    : captureWideDate ? captureWideDateLeaf(this, forwarded, sql, rpc)
    : groupRepro && operation === 'SELECT' && sql.includes('"row_groupKey"') && sql.includes('"journal_root_state"')
    ? explainGroupRepro(this, forwarded, sql) : original.apply(this, forwarded)
  if (recordRead && !callback && typeof result?.then === 'function') result.then(recordRead, () => {})
  return result
}
const flush = () => {
  if (resources) {
    const memory = process.memoryUsage()
    if (scaleVariant && memory.rss > resources.rssPeakBytes) resources.rssPeakAtMs = Date.now()
    resources.rssPeakBytes = Math.max(resources.rssPeakBytes, memory.rss)
    resources.heapUsedPeakBytes = Math.max(resources.heapUsedPeakBytes, memory.heapUsed)
    if (resourceContainer) resources.cgroup = Object.fromEntries(['memory.peak', 'memory.events', 'cpu.stat', 'cpu.max', 'memory.max', 'memory.swap.max']
      .map(name => [name, readFileSync('/sys/fs/cgroup/' + name, 'utf8').trim()]))
    if (scaleResource) appendFileSync('/audit-counts/scale-memory.ndjson', JSON.stringify({
      at:Date.now(), rss:memory.rss, heapUsed:memory.heapUsed, cgroupCurrent:Number(readFileSync('/sys/fs/cgroup/memory.current','utf8')),
      cgroupPeak:Number(resources.cgroup['memory.peak']),
    })+'\n')
    resources.externalPeakBytes = Math.max(resources.externalPeakBytes ?? 0, memory.external)
    resources.samples.push({ uptimeSeconds: Math.round(process.uptime() * 10) / 10, rss: memory.rss, heapUsed: memory.heapUsed, external: memory.external })
    if (resources.samples.length > 120) resources.samples.shift()
  }
  writeFileSync(file + '.tmp', JSON.stringify({ ...counts, dispatcherCalculations, ...(resources ? { resources } : {}) }))
  renameSync(file + '.tmp', file)
  if (jointFacetTrace) flushFacetTrace()
  flushScaleFacetTrace()
}
flush()
// Tests discover this process-owned path through its environment-free marker.
console.log(`AUDIT_SQL_COUNTS=${file}`)
setInterval(flush, 500).unref()
process.on('exit', flush)
if (process.env.DISPATCHER_LARGE_LINE_PROBE === '1') {
  const { installDispatcherStagingProbe } = await import('./dispatcher-staging-probe.mjs')
  installDispatcherStagingProbe(pg, file)
}
if (process.env.AUDIT_HEAVY_CALCULATIONS === '1') {
  const { installHeavyCalculationProbe } = await import('./heavy-calculation-probe.mjs')
  installHeavyCalculationProbe(pg, file)
}
await import(pathToFileURL(join(root, 'index.mjs')).href)
