import { expect, type Page, type Request, type TestInfo } from '@playwright/test'
import { createHash } from 'node:crypto'
import { appendFile, writeFile } from 'node:fs/promises'
import { createSmoothnessProbe } from './smoothness-probe'
import { deserializeRpcPayload, rpcName } from './rpc'

// Native input and the first animation frame with the required DOM state are
// collected in Chrome. Assertions and the Playwright driver can poll later.
export type Target = { selector: string; text?: string; contains?: boolean; textPattern?: string; nextTextPattern?:string; value?: string; frame?: boolean; nextDocument?: boolean }
type ReportFields = { report?:string; kind?:string; fieldKeys?:string[]; columnFilters?:Record<string,string> }
type DownloadHttp = { path:string; bodyHash?:string; requestShape?:{report?:string; kind?:string; columns:number; filterKeys:string[]}; requestStartedAt:number|null; sendToHeadersMs:number|null; sendToLastByteMs:number|null }
type RequestPhase = { name:string; inputHash?:string; statistic?:{tab:string; from:string; to:string; allDates:boolean; projects:number}; startedAt:number; fromInputMs:number; toHeadersMs:number|null; endFromInputMs:number|null }
type PaintResult = { name: string; inputToFrameMs: number | null; nativeFrame: boolean; downloadCompleteMs?: number; downloadHttp?: DownloadHttp[]; requestPhases?: RequestPhase[]; observedFrames?: number; emptyParentFrames?: number; hiddenParentFrames?:number }

export async function captureFinishedDownload(page: Page, click: () => Promise<void>) {
  const requests:Request[] = []
  const trackExport = (request:Request) => {
    if (['/api/report-excel','/api/document-history-report'].includes(new URL(request.url()).pathname)) requests.push(request)
  }
  page.on('request',trackExport)
  try {
    const [download] = await Promise.all([page.waitForEvent('download'), click()])
    const file = await download.path()
    const receivedAt = Date.now()
    expect(await download.failure()).toBeNull()
    expect(file).toBeTruthy()
    const http = requests.map(request => {
      const timing = request.timing()
      const body = request.postDataBuffer()
      const path=new URL(request.url()).pathname
      const fields:ReportFields|undefined=path==='/api/report-excel' && body ? JSON.parse(body.toString('utf8')) : undefined
      return {path, bodyHash:body ? createHash('sha256').update(body).digest('hex') : undefined,
        requestShape:fields ? {report:fields.report,kind:fields.kind,columns:fields.fieldKeys?.length ?? 0,filterKeys:Object.keys(fields.columnFilters ?? {}).sort()} : undefined,
        requestStartedAt:timing.startTime>0 && timing.requestStart>=0 ? timing.startTime+timing.requestStart : null,
        sendToHeadersMs:timing.requestStart>=0 && timing.responseStart>=0 ? timing.responseStart-timing.requestStart : null,
        sendToLastByteMs:timing.requestStart>=0 && timing.responseEnd>=0 ? timing.responseEnd-timing.requestStart : null}
    })
    await page.evaluate(({end,http}) => {
      const input = performance.getEntriesByName('scale-input')[0]
      if (!input) throw new Error('Missing native download click')
      performance.mark('scale-download-complete', {detail:end-performance.timeOrigin-input.startTime})
      performance.mark('scale-download-http',{detail:http})
    }, {end:receivedAt,http})
    return file!
  } finally { page.off('request',trackExport) }
}
function watchTarget(config: { target?: Target; opening?: boolean }) {
  if (window.top !== window || location.origin === 'null') return
  const route = location.pathname
  const params = new URLSearchParams(location.search)
  let target = config.target
  if (config.opening) {
    if (['/journal','/lnk','/psto'].includes(route)) target = {selector:'.journal-grid-frame[aria-busy=false] .ag-row[row-id] [col-id=joint] button'}
    if (route === '/documents') target = {selector:'[data-document-history-grid] .ag-row [col-id=title] button'}
    if (route === '/line-program') target = {selector:'[data-program-grid=lines] .ag-row [col-id=line] button'}
    if (route === '/line-schemes') target = {selector:'[aria-label="Схемы линий"] .ag-row [col-id=line]'}
    if (route === '/activity') target = {selector:'[role=grid][aria-label="Журнал действий"] .ag-row[row-id]'}
    if (route === '/statistics') target = {selector:'button:not(:disabled)',text:'Отчет PDF'}
    if (route === '/settings') target = {selector:'h3',text:'Документы'}
    if (route === '/references') target = {selector:'tr, [role=row]',text:params.get('tab') === 'specialists' ? 'АГС Специалист' : params.get('tab') === 'technologyCards' ? 'AGS ТК 108' : 'Q000',contains:true}
    if (route === '/account') {
      if (params.get('tab') === 'profile') target = {selector:'h1,h2,h3',text:'Мой профиль'}
      if (params.get('tab') === 'users') target = {selector:'[role=columnheader]',text:'Статус аккаунта',contains:true}
      if (params.get('tab') === 'rules' && params.get('section') === 'connections') target = {selector:'[role=treegrid] .ag-row[row-id]'}
      if (params.get('section') === 'checks') target = {selector:'h1,h2,h3,h4',text:'Как проверяется допуск клейма'}
      if (params.get('tab') === 'guide') target = {selector:'h1,h2,h3',text:'Как работать в системе'}
    }
    // A direct visit can request a specific working value instead of the default page marker.
    const next = sessionStorage.getItem('scale-audit-next-document-target')
    if (next) {
      sessionStorage.removeItem('scale-audit-next-document-target')
      target = JSON.parse(next) as Target
    }
  }
  if (!target) return
  const required = target
  const pattern = required.textPattern === undefined ? null : new RegExp(required.textPattern)
  const nextPattern = required.nextTextPattern === undefined ? null : new RegExp(required.nextTextPattern)
  const result = config.opening ? 'scale-opening-frame' : 'scale-target-frame'
  const watches = window as unknown as {scaleTargetWatch?: AbortController}
  watches.scaleTargetWatch?.abort()
  const watch = new AbortController()
  watches.scaleTargetWatch = watch
  performance.clearMarks(result)
  const start = () => {
    const origin = config.opening ? 0 : performance.now()
    const tick = () => {
      if (watch.signal.aborted) return
      const root = required.frame ? document.querySelector<HTMLIFrameElement>('[role=dialog] iframe')?.contentDocument : document
      const visible = root && Array.from(root.querySelectorAll(required.selector)).some(element => {
        const value = element.textContent?.trim() ?? ''
        return element.getClientRects().length > 0 && (!pattern || pattern.test(value)) &&
          (!nextPattern || nextPattern.test(element.nextElementSibling?.textContent ?? '')) &&
          (required.value === undefined || (element as HTMLInputElement).value === required.value) && (required.text === undefined ||
          (required.contains ? value.includes(required.text) : value === required.text))
      })
      if (visible) performance.mark(result, {detail:performance.now()-origin})
      else if (performance.now()-origin < 300000) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }
  if (config.opening) start()
  else {
    const controller = new AbortController()
    watch.signal.addEventListener('abort',()=>controller.abort(),{once:true})
    const trigger = () => { controller.abort(); start() }
    for (const type of ['pointerdown','input','keydown']) document.addEventListener(type,trigger,{capture:true,signal:controller.signal})
  }
}
export async function audit(page: Page, info: TestInfo, run: (measure: ReturnType<typeof createMeasurement>, probe: Awaited<ReturnType<typeof createSmoothnessProbe>>) => Promise<void>) {
  await page.addInitScript(watchTarget,{opening:true})
  const probe = await createSmoothnessProbe(page, info)
  const points: PaintResult[] = []
  const failureResponses: string[] = []
  page.on('response', response => {
    if (response.status() >= 400) failureResponses.push(response.status() + ' ' + new URL(response.url()).pathname)
  })
  const measure = createMeasurement(page, probe, points)
  const resource = process.env.AUDIT_SCALE_CONTAINER === '1'
  const record = (event:string, name:string) => appendFile(info.outputPath('resource-actions.ndjson'),
    JSON.stringify({ at:Date.now(), event, name })+'\n')
  if (resource) await record('test-start',info.title)
  const action:typeof measure = resource ? async (name, perform, target) => {
    // Host-side timestamps survive a cgroup kill. I/O is outside frame timing.
    await record('start',name)
    try { await measure(name,perform,target) } finally { await record('end',name) }
  } : measure
  try { await run(action, probe); expect(failureResponses).toEqual([]) }
  finally {
    if (resource) await record('test-end',info.title)
    await writeFile(info.outputPath('native-timings.json'), JSON.stringify({ points, failureResponses }, null, 2))
    await probe.finish()
  }
}
function createMeasurement(page: Page, probe: Awaited<ReturnType<typeof createSmoothnessProbe>>, points: PaintResult[]) {
  const history:{request:Request; observedAt:number}[]=[]
  page.on('request',request=>{
    const path=new URL(request.url()).pathname
    if (path.startsWith('/_serverFn/') || path.startsWith('/api/')) {
      if (history.length===64) history.shift()
      history.push({request,observedAt:Date.now()})
    }
  })
  return async (name: string, action: () => Promise<unknown>, target?: Target) => {
    await probe.measure(name, async () => {
      await page.evaluate(() => {
        performance.clearMarks('scale-input')
        performance.clearMarks('scale-download-complete')
        performance.clearMarks('scale-download-http')
        const state = window as unknown as {scaleInputListeners?: AbortController}
        state.scaleInputListeners?.abort()
        const listeners = new AbortController()
        state.scaleInputListeners = listeners
        const capture = () => { listeners.abort(); performance.mark('scale-input') }
        for (const type of ['pointerdown', 'input', 'keydown']) document.addEventListener(type, capture, {capture:true,signal:listeners.signal})
      })
      const checkParent = name.startsWith('picture:') || name.startsWith('picture-actions:') || name === 'journal:back-selection-scroll'
      if (checkParent) await page.evaluate(() => {
        const monitor = {active:true,frames:0,empty:0,hidden:0}
        Object.assign(window,{scaleParent:monitor})
        const frame = () => {
          if (!monitor.active) return
          monitor.frames++
          const row=document.querySelector('.journal-grid-frame .ag-row[row-id]:not(.ag-opacity-zero) [col-id=joint] button')
          if (!row) monitor.empty++
          else if (!row.checkVisibility({opacityProperty:true,visibilityProperty:true})) monitor.hidden++
          requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      })
      if (target?.nextDocument) {
        await page.evaluate(target => sessionStorage.setItem('scale-audit-next-document-target',JSON.stringify(target)),target)
      } else if (target) await page.evaluate(watchTarget,{target})
      const oldOrigin = await page.evaluate(() => performance.timeOrigin)
      await action()
      const elapsed = await page.evaluate(oldOrigin => new Promise<number | null>(resolve => requestAnimationFrame(() => {
        const input = performance.getEntriesByName('scale-input')[0]?.startTime
        resolve(input !== undefined ? performance.now() - input : performance.timeOrigin !== oldOrigin ? performance.now() : null)
      })), oldOrigin)
      const native = await page.evaluate(({target,oldOrigin}) => {
        const watches = window as unknown as {scaleTargetWatch?: AbortController}
        watches.scaleTargetWatch?.abort()
        const changed = oldOrigin !== performance.timeOrigin
        if (!target && !changed) return undefined
        return (performance.getEntriesByName(changed ? 'scale-opening-frame' : 'scale-target-frame').at(-1) as PerformanceMark | undefined)?.detail as number | undefined
      }, {target,oldOrigin})
      const parent = checkParent ? await page.evaluate(() => {
        const monitor = (window as unknown as {scaleParent:{active:boolean;frames:number;empty:number;hidden:number}}).scaleParent
        monitor.active = false
        return {observedFrames:monitor.frames,emptyParentFrames:monitor.empty,hiddenParentFrames:monitor.hidden}
      }) : {}
      const downloadCompleteMs = /download|excel-complete/.test(name) ? await page.evaluate(() =>
        (performance.getEntriesByName('scale-download-complete').at(-1) as PerformanceMark | undefined)?.detail as number | undefined) : undefined
      const downloadHttp = downloadCompleteMs === undefined ? undefined : await page.evaluate(() =>
        (performance.getEntriesByName('scale-download-http').at(-1) as PerformanceMark | undefined)?.detail as DownloadHttp[] | undefined)
      let requestPhases:RequestPhase[]|undefined
      if (/^(statistics|default-month:statistics|open:\/statistics|sidebar:\/statistics|search:journal|registry:Все результаты ЛНК|program:(Опоры|support-ready)|docs:(server-search|find-exact-request|report|isolated-preview)|journal:(prefix-8000|expand-group))(?::|$)/.test(name)) {
        const input=await page.evaluate(direct=>{
          const event=performance.getEntriesByName('scale-input')[0]
          return event ? performance.timeOrigin+event.startTime : direct ? performance.timeOrigin : null
        },name.startsWith('open:/statistics') || name.startsWith('default-month:statistics'))
        if (input) requestPhases=history.flatMap(({request,observedAt})=>{
          const timing=request.timing(), start=(timing.startTime>0 ? timing.startTime : observedAt)-input
          const end=timing.responseEnd<0 ? null : start+timing.responseEnd
          if (start < -120000 || (end!==null && end < 0)) return []
          const url=new URL(request.url()), path=url.pathname
          const payload=url.searchParams.get('payload') ?? request.postData()
          const name=path.startsWith('/_serverFn/') ? rpcName(request.url()).split('_createServerFn')[0] : path
          const scope=name==='getStatisticsServerResult' && payload ? (deserializeRpcPayload(payload) as {data:{
            tab:string; from:string; to:string; projectFilter:string[]
          }}).data : undefined
          return [{name,statistic:scope ? {tab:scope.tab,from:scope.from,to:scope.to,allDates:scope.tab==='lineSummary' || (!scope.from && !scope.to),projects:scope.projectFilter?.length ?? 0} : undefined,
            startedAt:timing.startTime>0 ? timing.startTime : observedAt,
            inputHash:payload ? createHash('sha256').update(payload).digest('hex') : undefined,
            fromInputMs:start,toHeadersMs:timing.requestStart>=0 && timing.responseStart>=0 ? timing.responseStart-timing.requestStart : null,endFromInputMs:end}]
        })
      }
      points.push({ name, inputToFrameMs: native ?? elapsed, nativeFrame: native !== undefined, downloadCompleteMs, downloadHttp, requestPhases, ...parent })
    })
  }
}
