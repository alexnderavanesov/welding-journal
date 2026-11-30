/** Run with --import tsx and TSX_TSCONFIG_PATH pointing to CODE/tsconfig.json.
 * Arguments: capture|compare FIXTURE_DIR CODE GOLDEN_DIR [case index]. Use the saved
 * before-change source for capture and the candidate source for comparison. */
import assert from 'node:assert/strict'
import { mkdir,readFile,realpath,stat,writeFile } from 'node:fs/promises'
import { join,basename,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { isDeepStrictEqual } from 'node:util'
import { gzipSync,gunzipSync } from 'node:zlib'

// Only these fields are sums of WDI values or rates calculated from them.
// In particular request counts, rejection counts, line composition, indexes
// and every drilldown array always require exact equality, including order.
const weightFields = new Set(('backlogTotal backlogWaitingWeld backlogWaitingRepair totalRows welded good rejected duplicateGood duplicateRejected waitingWeld waitingRequest waitingControl waitingRepair completedRepairs lnkRequests lnkClosed lnkTotalClosed pstoRequests pstoClosed pstoTotalClosed').split(' '))
const methodWeights = new Set(('requests closed totalClosed closedWithoutRequest pending waitingRequest waitingControl good rejected goodFromClosedRequests rejectedFromClosedRequests').split(' '))
const rateFields = new Set(('weldedShare qualityPercent lnkClosurePercent pstoClosurePercent closurePercent').split(' '))
const wdiDisplay = [1,2,3].map(maximumFractionDigits=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits}))
function comparePrecision(expected,actual,path,unit,state) {
  if (isDeepStrictEqual(expected,actual)) return
  if (typeof expected === 'number' && typeof actual === 'number' && unit === 'wdi') {
    const parts=path.replace(/\[\d+\]/g,'[]').split('.')
    const field=parts.at(-1)
    const isMethod=parts.length===3 && parts[0]==='summary' && ['methods[]','tvmtMethod','pstoMethod'].includes(parts[1])
    const isSummary=parts.length===2 && parts[0]==='summary'
    const isDynamics=parts.length===3 && parts[0]==='summary' && parts[1]==='controlDynamics[]'
    const weight=(isSummary && weightFields.has(field)) || (isMethod && methodWeights.has(field)) ||
      (isDynamics && ['lnkRequests','lnkClosed','pstoRequests','pstoClosed'].includes(field)) || path==='unofficialValue'
    const rate=(isSummary || isMethod) && rateFields.has(field)
    if(weight || rate) {
      const delta=Math.abs(actual-expected)
      if (Number.isFinite(delta) && delta<0.0005 && wdiDisplay.every(formatter=>formatter.format(expected)===formatter.format(actual)) &&
          (!rate || Math.round(expected)===Math.round(actual))) {
        state.floatDifferences++
        if(delta>state.maxDelta) Object.assign(state,{maxDelta:delta,maxAt:path,before:expected,after:actual})
        return
      }
    }
  }
  if (Array.isArray(expected) && Array.isArray(actual) && expected.length===actual.length) {
    for(let i=0;i<expected.length;i++) comparePrecision(expected[i],actual[i],path+'['+i+']',unit,state)
    return
  }
  if (expected && actual && typeof expected==='object' && typeof actual==='object' && !Array.isArray(expected) && !Array.isArray(actual) &&
      isDeepStrictEqual(Object.keys(expected).sort(),Object.keys(actual).sort())) {
    for(const key of Object.keys(expected)) comparePrecision(expected[key],actual[key],path?path+'.'+key:key,unit,state)
    return
  }
  if(state.violations.length<6)state.violations.push(firstDifference(expected,actual,path))
}

function firstDifference(expected, actual, path) {
  if (isDeepStrictEqual(expected, actual)) return undefined
  if (Array.isArray(expected) && Array.isArray(actual)) {
    for (let i = 0; i < Math.min(expected.length, actual.length); i++) {
      const difference = firstDifference(expected[i], actual[i], path + '[' + i + ']')
      if (difference) return difference
    }
    if (expected.length !== actual.length) return {path:path+'.length', expected:expected.length, actual:actual.length}
  } else if (expected && actual && typeof expected === 'object' && typeof actual === 'object') {
    for (const key of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const difference = firstDifference(expected[key], actual[key], path+'.'+key)
      if (difference) return difference
    }
  }
  function describe(value) {
    if (Array.isArray(value)) return {length:value.length, first:value[0]?.id ?? value[0]?.code}
    if (value && typeof value === 'object') return {keys:Object.keys(value).slice(0,6), id:value.id}
    return value === undefined ? '<missing>' : value
  }
  return {path, expected:describe(expected), actual:describe(actual)}
}

const [action,fixturePath,sourcePath,snapshotPath,oneCase]=process.argv.slice(2)
assert(['capture','compare'].includes(action))
if(oneCase!==undefined)assert(/^(?:[0-9]|1[0-9]|2[0-3])$/.test(oneCase))
const fixture=await realpath(fixturePath), code=await realpath(sourcePath), directory=resolve(snapshotPath)
assert.equal((await stat(fixture)).mode & 0o077,0)
const owned=JSON.parse(await readFile(join(fixture,'owner.json'),'utf8'))
const edgeFixture=['welding_tracker_stat_edge_e2e','welding_tracker_stat_edge_large_e2e'].includes(owned.name)
assert(edgeFixture || ['welding_tracker_stat_small_e2e','welding_tracker_stat_medium_e2e','welding_tracker_500k_cold_e2e'].includes(owned.name))
assert(owned.name!=='welding_tracker_500k_cold_e2e' ||
  ['cold-candidate-statistics-fix','cold-candidate-statistics-final'].includes(basename(fixture)))
assert(Number.isSafeInteger(owned.oid)&&owned.oid>0)
const config=JSON.parse(await readFile(join(fixture,'env.json'),'utf8')), url=new URL(config.DATABASE_URL)
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'5432');assert.equal(url.pathname,'/'+owned.name)
assert.equal(await realpath(process.env.TSX_TSCONFIG_PATH),join(code,'tsconfig.json'))
Object.assign(process.env,{DATABASE_URL:url.href,DATABASE_POOL_MAX:'1',WELDING_ENV_LOADED:'1',PGOPTIONS:'-c default_transaction_read_only=on'})
const {sql}=createRequire(import.meta.url)('drizzle-orm')
const {requireDb,closeDatabase}=await import(pathToFileURL(join(code,'src/db/index.ts')).href)
try {
  const db=requireDb()
  assert.deepEqual((await db.execute(sql.raw("select current_database() as name,oid,current_setting('transaction_read_only') ro from pg_database where datname=current_database()"))).rows[0],{...owned,ro:'on'})
  const {computeStatisticsServerResult}=await import(pathToFileURL(join(code,'src/server/statistics.ts')).href)
  if(action==='capture')await mkdir(directory,{mode:0o700})
  const all={projectFilter:[],selectedSubtitles:[],from:'',to:'',jointFilter:'all',controlDynamicsScale:'auto',weldingDynamicsScale:'auto'}
  const requests=['general','lnk','psto','supports','welders','lineSummary'].map(tab=>({...all,tab,unit:tab==='general'?'wdi':'joints'}))
  const options=(await db.execute(sql.raw("select subtitle_code from weld_joints where project_title='АГС второй проект' order by id limit 1"))).rows[0]
  assert(options?.subtitle_code)
  for(const tab of ['general','lnk','psto']) {
    requests.push({...all,tab,unit:'joints',jointFilter:'f',from:'2026-08-01',to:'2026-08-10',controlDynamicsScale:'day',weldingDynamicsScale:'day'})
    requests.push({...all,tab,unit:'wdi',projectFilter:['АГС второй проект'],selectedSubtitles:[options.subtitle_code],controlDynamicsScale:'month',weldingDynamicsScale:'month'})
    requests.push({...all,tab,unit:'joints',jointFilter:'s',projectFilter:['missing-project'],from:'2026-10-15',to:'2026-10-23'})
  }
  if(edgeFixture) for(const tab of ['general','lnk','psto']){
    requests.push({...all,tab,unit:'joints',projectFilter:['E2E AG Grid scale 2026-11-07']})
  }
  const largeEdge=owned.name==='welding_tracker_stat_edge_large_e2e'
  if(largeEdge){
    const {rows:[scope]}=await db.execute(sql.raw(`select count(*)::int as ordinary_between
      from weld_joints where lower(trim(project_title))='e2e ag grid scale 2026-11-07'
      and left(upper(trim(coalesce(connection_type,''))),1) not in ('Т','T') and weld_date>'2000-01-01'`))
    assert(scope.ordinary_between>32768,'The two namesake records must be separated by more than the direct-read limit')
    console.log(JSON.stringify({ordinaryDatedBetweenNamesakes:scope.ordinary_between}))
  }
  if(largeEdge || (owned.name==='welding_tracker_500k_cold_e2e' && oneCase==='18')) {
    requests[18]={...all,tab:'welders',unit:'wdi'}
  }
  if(largeEdge){
    for(const tab of ['general','lnk','psto'])requests.push({...all,tab,unit:'wdi',projectFilter:['E2E AG Grid scale 2026-11-07']})
    for(const unit of ['wdi','joints'])requests.push({...all,tab:'welders',unit,from:'2026-08-01',to:'2026-08-10',jointFilter:'f'})
  }
  if(oneCase!==undefined)assert(requests[Number(oneCase)])
  for(const [index,request] of requests.entries()){
    if(oneCase!==undefined && index!==Number(oneCase))continue
    const file=join(directory,String(index).padStart(2,'0')+'-'+request.tab+'.json.gz')
    const at=performance.now()
    // Compare the full serializable result, including the order of every
    // ID/group and optional value; object key enumeration order is immaterial.
    const actual=JSON.parse(JSON.stringify(await computeStatisticsServerResult(request)))
    if(edgeFixture && (index>=15 && index<=17 || index>=19 && index<=21)){
      const {edge}=JSON.parse(await readFile(join(fixture,'manifest.json'),'utf8'))
      const states=actual.generalStateRowIds
      // A rejected duplicate on the older unofficial occurrence of the same
      // joint is source evidence even when the ordinary RK was good.
      assert(states.backlogWaitingRepair.includes(edge.waiting),'Same logical line must share the rejected history')
      assert(states.backlogWaitingWeld.includes(edge.other),'Another line with the same number must not inherit it')
      // General production excludes supports, whereas both control tabs retain them.
      assert(states[request.tab==='general'?'backlogWaitingWeld':'backlogWaitingRepair'].includes(edge.cross),'Control and production scopes differ')
    }
    if(action==='capture')await writeFile(file,gzipSync(JSON.stringify({owned,request,result:actual})),{flag:'wx',mode:0o600})
    else {
      const expected=JSON.parse(gunzipSync(await readFile(file)).toString('utf8'))
      assert.deepEqual(expected.owned,owned);assert.deepEqual(expected.request,request)
      const differences=[...new Set([...Object.keys(expected.result),...Object.keys(actual)])].filter(k=>!isDeepStrictEqual(actual[k],expected.result[k]))
      if (differences.length) {
        const samples=differences.map(key=>firstDifference(expected.result[key],actual[key],key))
        console.log(JSON.stringify({index,rawDifference:samples}))
        if(process.env.SCALE_STAT_COMPARE_PRECISION!=='1')throw new Error('Different statistics at '+file)
        const diagnostics={floatDifferences:0,maxDelta:0,violations:[]}
        for(const key of differences)comparePrecision(expected.result[key],actual[key],key,request.unit,diagnostics)
        console.log(JSON.stringify({index,...diagnostics}))
        assert.deepEqual(diagnostics.violations,[], 'Different statistics beyond WDI/rate precision at '+file)
      }
    }
    console.log(JSON.stringify({action,tab:request.tab,index,ms:Math.round(performance.now()-at)}))
  }
}finally{await closeDatabase()}
