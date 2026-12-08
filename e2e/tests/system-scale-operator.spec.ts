import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { appendFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { audit, captureFinishedDownload, watchTarget, type Target } from '../system-scale-browser-probe'
import { deserializeRpcHttpResponse, deserializeRpcPayload, rpcName } from '../rpc'
import { documentGridRow, revealDocumentColumn } from '../document-grid'
import { coldStatisticsEvidence, isStatisticsFixFixture } from '../system-scale-cold-statistics'

test.skip(!/^scale-500k-(pilot|candidate|previous|reference|cold)$/.test(process.env.E2E_DATABASE_PROFILE ?? ''),
  'Explicit isolated system scale benchmark')
test.setTimeout(900_000)
test.use({ trace: 'off', video: 'off', actionTimeout: process.env.E2E_DATABASE_PROFILE === 'scale-500k-pilot' ? 15000 : 90000, navigationTimeout: 180000 })

const joint = 'F000000018001', line = 'AGS-L-00001'
const button = (root: Page | Locator, name: string | RegExp) => root.getByRole('button', { name, exact: typeof name === 'string' })
const gridRow = (page: Page) => page.locator('.journal-grid-frame[aria-busy="false"] .ag-row[row-id] [col-id="joint"] button').first()
const search = (page: Page) => page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' })
const visible = (target: Locator) => target.first().waitFor({ state: 'visible', timeout: process.env.E2E_DATABASE_PROFILE === 'scale-500k-pilot' ? 25000 : 240000 })
const repeats = Number(process.env.SCALE_OPERATOR_REPEATS || 2)
const supportButton=process.env.E2E_DATABASE_PROFILE==='scale-500k-pilot'
  ? '[data-program-grid=lines] .ag-row [col-id=line] button:is([aria-label*="AGS-HEAVY"],[aria-label$="AGS-L-00001"])'
  : '[data-program-grid=lines] .ag-row [col-id=line] button[aria-label="Расчёт линии AGS-L-00023"]'

async function expectRegistryWorkbook(file:string, title:string) {
  const book = XLSX.read(await readFile(file),{type:'buffer'})
  const rows = XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]],{header:1})
  const expectedDocs = [title]
  if (process.env.E2E_DATABASE_PROFILE !== 'scale-500k-pilot') {
    for (let suffix=0;suffix<10;suffix++) expectedDocs.push(title+suffix)
  }
  expect(rows).toHaveLength(expectedDocs.length+1)
  const titleColumn = rows[1].findIndex(value=>expectedDocs.includes(value))
  expect(titleColumn).toBeGreaterThanOrEqual(0)
  expect(rows.slice(1).map(row=>row[titleColumn]).sort()).toEqual(expectedDocs.sort())
}

async function statisticsReady(page: Page) {
  const ready = button(page,'Отчет PDF').and(page.locator(':enabled'))
  const error = page.getByRole('alert').filter({hasText:'Не удалось рассчитать статистику'})
  await visible(ready.or(error))
  await expect(error).toHaveCount(0)
  await expect(ready).toBeVisible()
}

function trackResourceStatistics(page:Page, info:TestInfo) {
  let sequence=0
  const requests=new WeakMap<object,number>()
  const record=(event:Record<string,unknown>)=>appendFileSync(info.outputPath('statistics-http.ndjson'),JSON.stringify({at:Date.now(),...event})+'\n')
  page.on('request',request=>{
    if(!request.url().includes('/_serverFn/') || !rpcName(request.url()).startsWith('getStatisticsServerResult'))return
    const raw=new URL(request.url()).searchParams.get('payload') ?? request.postData()
    if(!raw)return
    const {data}=deserializeRpcPayload(raw) as {data:{tab:string;from:string;to:string;unit:string;projectFilter:string[]}}
    const id=++sequence
    requests.set(request,id)
    record({event:'start',id,tab:data.tab,from:data.from,to:data.to,unit:data.unit,projects:data.projectFilter})
  })
  page.on('response',reply=>{const id=requests.get(reply.request());if(id)record({event:'headers',id,status:reply.status()})})
  page.on('requestfinished',request=>{const id=requests.get(request);if(id)record({event:'finish',id})})
  page.on('requestfailed',request=>{const id=requests.get(request);if(id)record({event:'fail',id})})
}

test('cold: first useful journal frame', async ({page}, info) => {
  test.skip(process.env.E2E_DATABASE_PROFILE !== 'scale-500k-cold','Requires a fresh untouched dispatcher on an independent clone')
  await audit(page, info, async measure => {
    await measure('open:/journal:0', async () => {
      await page.goto('/journal', {waitUntil:'commit'})
      await visible(gridRow(page))
    })
    await expect(page.getByText('Найдено: 500000',{exact:true})).toBeVisible()
  })
})

test('warm preparation: journal is ready before the comparison',async ({page},info)=>{
  test.skip(!['scale-500k-candidate','scale-500k-previous','scale-500k-reference'].includes(process.env.E2E_DATABASE_PROFILE ?? ''))
  const { withE2eDatabase } = await import('../database')
  const indexState = () => withE2eDatabase(async db => (await db.query(
    'select source_revision, computed_revision, full_rebuild from dispatcher_task_index_state where id=1',
  )).rows[0])
  const before = await indexState()
  await audit(page, info, async measure => {
    await measure(before.full_rebuild ? 'journal:first-full-rebuild' : 'journal:prepared-entry', async () => {
      await page.goto('/journal',{waitUntil:'commit'})
      await visible(gridRow(page))
      await expect(page.getByText('Найдено: 500000',{exact:true})).toBeVisible()
    })
  })
  const after = await indexState()
  expect(after.full_rebuild).toBe(false)
  expect(after.computed_revision).toBe(after.source_revision)
  await writeFile(info.outputPath('initial-dispatcher.json'), JSON.stringify({ before, after }))
})

test('large selection: complete totals and two restored operator selections in the candidate',async ({page},info)=>{
  const {withE2eDatabase}=await import('../database')
  const regular=process.env.E2E_DATABASE_PROFILE==='scale-500k-pilot' ? 20000 : 500000
  const [inventory]=await withE2eDatabase(async db=>(await db.query(`select count(*)::int total,
    count(*) filter(where line=$1 and joint ~ '^F91[0-9]{4}$')::int added from weld_joints`,[line])).rows)
  expect(inventory.total-inventory.added).toBe(regular)
  const total=inventory.total as number
  const sidebar=page.locator('aside nav')
  const chosen=(rows:number)=>button(page,'Скопировать Выбрано: '+rows)
  const selectAll=page.getByRole('checkbox',{name:'Выбрать все стыки по текущим фильтрам',exact:true})
  const found=(rows:number)=>page.getByText('Найдено: '+rows,{exact:true})
  const entry=()=>page.evaluate(()=>String(history.state?.__TSR_key))
  const navigateToEntry=async(direction:'back'|'forward',key:string)=>{
    for(let step=0;step<10 && await entry()!==key;step++) {
      const previous=await entry()
      if(direction==='back') await page.goBack()
      else await page.goForward()
      await page.waitForFunction(previous=>String(history.state?.__TSR_key)!==previous,previous)
    }
    expect(await entry()).toBe(key)
  }
  // A working selection also has a complete server-calculated summary.
  const summary=page.getByRole('button',{name:/^Скопировать Стыков: /})
  const report=(stage:string)=>appendFile(info.outputPath('large-selection.ndjson'),JSON.stringify({at:Date.now(),stage})+'\n')
  page.on('response',response=>{
    if (response.status()>=400) void report(response.status()+' '+new URL(response.url()).pathname)
  })
  await audit(page,info,async measure=>{
    await page.goto('/journal')
    await visible(found(total))
    await report('first selection started')
    await measure('large:journal-all',async()=>{
      await selectAll.click()
      await visible(chosen(total))
      await report('all IDs shown')
      await visible(summary)
    },{selector:`button[aria-label="Скопировать Выбрано: ${total}"]`})
    const physical=Number(await summary.innerText())
    // The fixture's eight linked R/W/Y records represent two active coil ends.
    expect(physical).toBe(total-8+2)
    const physicalTotal=(count:number)=>button(page,'Скопировать Стыков: '+count)
    await report('complete server totals visible: '+physical)
    if (process.env.SCALE_NAVIGATION!=='1') return
    await search(page).fill('F00000001')
    await visible(found(8000))
    await visible(chosen(total))
    const first=await entry()
    await button(sidebar,'ЛНК').click()
    await visible(page.locator('[data-lnk-grid]'))
    await button(sidebar,'Сварочный журнал').click()
    await visible(page.locator('[data-welding-journal-grid]'))
    await search(page).fill('')
    await visible(found(total))
    if (!await chosen(total).isVisible()) await selectAll.click()
    await visible(chosen(total))
    await visible(summary)
    await search(page).fill(joint)
    await visible(found(1))
    const one=page.getByRole('checkbox',{name:'Выбрать стык '+joint,exact:true})
    await expect(one).toBeChecked()
    await one.uncheck()
    await visible(chosen(total-1))
    // The excluded ordinary weld contributes exactly one physical joint.
    await visible(physicalTotal(physical-1))
    await report('second selection and totals visible: '+(physical-1))
    const second=await entry()
    expect(second).not.toBe(first)
    await button(sidebar,'ПСТО и ТВМТ').click()
    await visible(page.locator('[data-psto-grid] .ag-row [col-id=joint] button'))
    await navigateToEntry('back',second)
    await expect(search(page)).toHaveValue(joint)
    await visible(found(1))
    await visible(chosen(total-1))
    await visible(one)
    await expect(one).not.toBeChecked()
    await navigateToEntry('back',first)
    await visible(page.locator('[data-welding-journal-grid]'))
    await expect(search(page)).toHaveValue('F00000001')
    await visible(found(8000))
    await visible(chosen(total))
    await expect(selectAll).toBeChecked({timeout:60000})
    await visible(physicalTotal(physical))
    await navigateToEntry('forward',second)
    await expect(search(page)).toHaveValue(joint)
    await visible(chosen(total-1))
    await visible(one)
    await expect(one).not.toBeChecked()
    await visible(physicalTotal(physical-1))
    await report('both selections restored')
  })
})

test('direct statistics: default calendar period through a fresh document',async ({page},info)=>{
  const label='Сварено за период'
  const emptyMonth=/^0([,.]0+)?$/
  trackResourceStatistics(page,info)
  let evicted:{key:string; digest:string; bytes:number}|undefined
  if (process.env.AUDIT_SCALE_EVICT_CALENDAR==='1') {
    const {withE2eDatabase}=await import('../database')
    const {buildDerivedCalculationCacheKey}=await import('../../src/lib/derived-calculation-cache-key')
    const {STATISTICS_CACHE_NAMESPACE}=await import('../../src/lib/statistics-result-version')
    const profile=process.env.E2E_DATABASE_PROFILE
    expect(profile).toMatch(/^scale-500k-(candidate|previous|reference)$/)
    const today=await page.evaluate(()=>{
      const now=new Date()
      return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-')
    })
    const key=buildDerivedCalculationCacheKey(profile==='scale-500k-candidate' ? STATISTICS_CACHE_NAMESPACE : 'statistics:v38',{
      tab:'general',projectFilter:[],selectedSubtitles:[],from:today.slice(0,8)+'01',to:today,
      unit:'wdi',jointFilter:'all',controlDynamicsScale:'auto',weldingDynamicsScale:'auto',schemesVersion:undefined,
    })
    await withE2eDatabase(async db=>{
      await db.query('begin')
      try {
        const {rows}=await db.query('delete from derived_calculation_cache where cache_key=$1 returning source_revision,computed_at,md5(payload) digest,octet_length(payload) bytes',[key])
        expect(rows).toHaveLength(1)
        await writeFile(info.outputPath('evicted-calendar-only.json'),JSON.stringify({key,previous:rows[0]}))
        await db.query('commit')
        evicted={key,digest:rows[0].digest,bytes:rows[0].bytes}
      } catch(error) {await db.query('rollback');throw error}
    })
  }
  await audit(page,info,async measure=>{
    for(let n=0;n<repeats;n++) {
      await page.goto('/references?tab=technologyCards')
      await visible(page.getByRole('row').filter({hasText:'AGS ТК 108'}))
      await measure('default-month:statistics:'+n,async()=>{
        await page.goto('/statistics',{waitUntil:'commit'})
        await statisticsReady(page)
        await expect(page.getByText(label,{exact:true}).locator('xpath=following-sibling::*[1]')).toHaveText(emptyMonth)
      },{selector:'main:has(button[title="Предпросмотр и печать отчёта"]:not(:disabled)) .min-w-0 > .text-sm.text-slate-500',
        text:label,nextTextPattern:emptyMonth.source,nextDocument:true})
    }
  })
  if (evicted) {
    const {withE2eDatabase}=await import('../database')
    const {key,digest,bytes}=evicted
    const actual=await withE2eDatabase(async db=>(await db.query(`select md5(c.payload) digest,octet_length(c.payload) bytes,
      c.source_revision=s.source_revision as fresh from derived_calculation_cache c cross join derived_calculation_state s
      where c.cache_key=$1 and s.id=1`,[key])).rows)
    expect(actual).toEqual([{digest,bytes,fresh:true}])
  }
})

test('sections: useful first rows and warm re-entry', async ({ page }, info) => {
  await audit(page, info, async measure => {
    const routes: [string, () => Locator][] = [
      ...['journal', 'lnk', 'psto'].map(path => ['/' + path, () => gridRow(page)] as [string, () => Locator]),
      ['/documents', () => page.locator('[data-document-history-grid] .ag-row [col-id=title] button')],
      ['/line-program', () => page.locator('[data-program-grid=lines] .ag-row [col-id=line] button')],
      ['/line-schemes', () => page.getByRole('region', { name: 'Схемы линий' }).locator('.ag-row [col-id=line]')],
      ['/references', () => page.getByRole('row').filter({ hasText: /Q\d{3}/ })],
      ['/references?tab=specialists', () => page.getByRole('row').filter({ hasText: 'АГС Специалист' })],
      ['/references?tab=technologyCards', () => page.getByRole('row').filter({ hasText: 'AGS ТК 108' })],
      ['/statistics', () => button(page, 'Отчет PDF').and(page.locator(':enabled'))],
      ['/account?tab=profile', () => page.getByRole('heading', { name: 'Мой профиль', exact: true })],
      ['/account?tab=users', () => page.getByRole('columnheader', { name: /Статус аккаунта/ })],
      ['/account?tab=rules&section=connections', () => page.getByRole('treegrid').getByRole('row').nth(1)],
      ['/account?tab=rules&section=checks', () => page.getByRole('heading', { name: 'Как проверяется допуск клейма' })],
      ['/account?tab=guide', () => page.getByRole('heading', { name: 'Как работать в системе' })],
      ['/activity', () => page.getByRole('grid', { name: 'Журнал действий' }).getByRole('row').nth(1)],
      ['/settings', () => page.getByRole('heading', { name: 'Документы', exact: true })],
    ]
    const measured = process.env.AUDIT_SCALE_FOCUSED_ENTRIES === '1'
      ? routes.filter(([path])=>['/journal','/line-program','/account?tab=rules&section=connections'].includes(path)) : routes
    for (let n = 0; n < repeats; n++) for (const [path, target] of measured) {
      await measure('open:' + path + ':' + n, async () => { await page.goto(path, { waitUntil: 'commit' }); await visible(target()) })
    }
  })
})

for (const route of ['journal', 'lnk', 'psto']) test('report ' + route + ': server filter, picture, preview and complete export', async ({ page }, info) => {
  await audit(page, info, async (measure, probe) => {
    await page.goto('/' + route); await visible(gridRow(page))
    for (let n = 0; n < repeats; n++) {
      await measure('search:' + route + ':' + n, async () => { await search(page).fill(joint); await visible(button(page.locator('.journal-grid-frame'), joint)) }, {selector:'.journal-grid-frame[aria-busy=false] [col-id=joint] button',text:joint})
      const picture = page.getByRole('dialog', { name: 'Картина стыка ' + joint, exact: true })
      await measure('picture:' + route + ':' + n, async () => {
        await button(page.locator('.journal-grid-frame'), joint).click()
        await visible(picture.getByRole('tab', { name: /^Требует действия/ })); await visible(picture.getByText(line, { exact: false }))
      }, {selector:'[role=dialog] [role=tab]',text:'Требует действия',contains:true})
      const action = picture.getByRole('tab', { name: /^Требует действия/ })
      await measure('picture-actions:' + route + ':' + n, async () => { await action.click(); await expect(action).toHaveAttribute('aria-selected','true') }, {selector:'[role=dialog] [role=tab][aria-selected=true]',text:'Требует действия',contains:true})
      if (process.env.SCALE_NAVIGATION === '1' && n === 0) {
        const current = page.url()
        expect(new URL(current).searchParams.get('joint')).toMatch(/^\d+$/)
        await page.goBack(); await expect(picture.getByRole('tab', { name: 'Стык', exact: true })).toHaveAttribute('aria-selected','true')
        await page.goForward(); await expect(action).toHaveAttribute('aria-selected','true')
        const other = await page.context().newPage()
        try { await other.goto(current); await expect(other.getByRole('tab', { name: /^Требует действия/ })).toHaveAttribute('aria-selected','true') }
        finally { await other.close() }
      }
      await page.keyboard.press('Escape'); await expect(picture).toHaveCount(0)
      if (route === 'journal') {
        await button(page.locator('header'), 'Показать').click()
        const preview = page.getByRole('dialog', { name: 'Предпросмотр отчёта' })
        await measure('preview:' + n, async () => { await button(page, 'Текущая версия').click(); await visible(preview.frameLocator('iframe').locator('tbody tr').filter({ hasText: joint })) }, {selector:'tbody tr',text:joint,contains:true,frame:true})
        let file = ''
        await measure('excel-complete:' + n, async () => {
          file = await captureFinishedDownload(page, () => button(preview, 'Скачать Excel').click())
        })
        const book = XLSX.read(await readFile(file), { type: 'buffer' })
        const values = XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]], { header: 1 })
        const dataRows = values.filter(row => row.some(value => /^(?:F|ОП)\d{12}/.test(String(value))))
        expect(dataRows).toHaveLength(1)
        expect(dataRows[0]).toContain(joint)
        await button(preview, 'Закрыть предпросмотр').click()
        await expect(preview).toHaveCount(0)
      }
      const field=search(page)
      await expect(field).toHaveValue(joint)
      // An operator clicks the field after the preview closes. Record the
      // actual input event so a restored value cannot masquerade as slow SQL.
      await field.click()
      await expect(field).toBeFocused()
      await field.evaluate(element=>{
        performance.clearMarks('scale-cleared-search')
        element.addEventListener('input',event=>{
          performance.mark('scale-cleared-search',{detail:(event.target as HTMLInputElement).value})
        },{once:true,capture:true})
      })
      await field.press('ControlOrMeta+a')
      await field.press('Backspace')
      try {
        await expect(field).toHaveValue('')
        await expect(page.locator('.journal-grid-frame[aria-busy=false] .ag-row[row-id] [col-id=joint] button').filter({hasNotText:joint}).first()).toBeVisible({timeout:30000})
      } finally {
        const state=await field.evaluate(element=>({
          current:(element as HTMLInputElement).value,focused:document.activeElement===element,
          lastInput:(performance.getEntriesByName('scale-cleared-search').at(-1) as PerformanceMark|undefined)?.detail,
        }))
        await writeFile(info.outputPath('clear-search-'+n+'.json'),JSON.stringify(state))
      }
    }
    await probe.scroll(route + ':grid-wheel', page.locator('.journal-grid-frame'))
    await probe.resize(route + ':column-resize', page.locator('.journal-grid-frame'))
  })
})

test('line program: first full-control page and complete section summary',async({page},info)=>{
  test.skip(process.env.AUDIT_SCALE_LINE_TAB_TIMING!=='1','Requires a dedicated copy of the exact 500k template')
  const {withE2eDatabase}=await import('../database')
  const facts=await withE2eDatabase(async db=>(await db.query<{line:string;percent:number}>(
    'select line,weld_control_percent as percent from line_programs order by project_title,subtitle_code,line,id',
  )).rows)
  const full=facts.filter(row=>Number(row.percent)===100)
  expect([facts.length,full.length]).toEqual([4823,4821])
  const firstFive=full.slice(0,5).map(row=>row.line)
  const row=(line:string)=>`[data-program-grid=lines] .ag-row[row-index="0"] [col-id=line] button[aria-label="Расчёт линии ${line}"]`
  const countSelector='[data-section-metric=lines] [data-metric-value], span:has(+ nav[aria-label="Страницы линий"])'
  const countPattern=(count:number)=>`^(?:${count}|1–30 из ${count} линий)$`
  const requests:import('@playwright/test').Request[]=[]
  page.on('request',request=>{
    if(request.url().includes('/_serverFn/') && /^getLineProgram(?:Page|Section)_/.test(rpcName(request.url()))) requests.push(request)
  })
  await audit(page,info,async measure=>{
    await page.goto('/line-program',{waitUntil:'commit'})
    await expect(button(page,'Все линии')).toHaveAttribute('aria-pressed','true')
    await visible(page.locator(row(facts[0].line)))
    await page.locator(countSelector).filter({hasText:new RegExp(countPattern(facts.length))}).first().waitFor({state:'attached'})
    const target=row(full[0].line)
    await page.evaluate(({target,count})=>{
      document.addEventListener('pointerdown',()=>{
        const start=performance.now()
        let last=start,maxFrameMs=0
        const tick=()=>{
          const now=performance.now()
          maxFrameMs=Math.max(maxFrameMs,now-last)
          last=now
          const section=document.querySelector('[aria-label="Итоги раздела"]')
          const metrics=section?.querySelectorAll('[data-testid="program-count-metrics"] [data-section-metric]')
          const lines=section?.querySelector('[data-section-metric=lines] [data-metric-value]')
          const calculation=document.querySelector<HTMLButtonElement>('button[aria-label="Расчёт итогов раздела"]')
          const first=document.querySelector(target)
          if(lines?.textContent?.trim()===String(count) && metrics?.length===3 &&
            section?.querySelector('[data-testid="program-action-metrics"]') && calculation && !calculation.disabled &&
            first?.checkVisibility() && section.checkVisibility()) {
            performance.mark('scale-program-complete-section',{detail:{input:performance.timeOrigin+start,
              completeMs:now-start,maxFrameMs,values:[...metrics].map(metric=>metric.getAttribute('aria-label')),
              text:section.textContent}})
          } else if(now-start<240000) requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      },{capture:true,once:true})
    },{target,count:full.length})
    await measure('program:full-correct-first-row:0',async()=>{
      await button(page,'100%-ные линии').click()
      await expect(button(page,'100%-ные линии')).toHaveAttribute('aria-pressed','true')
      await page.locator(countSelector).filter({hasText:new RegExp(countPattern(full.length))}).first().waitFor({state:'attached'})
      await visible(page.locator(target))
    },{selector:target,contextText:{selector:countSelector,pattern:countPattern(full.length)}})
    await page.waitForFunction(()=>performance.getEntriesByName('scale-program-complete-section').length>0,undefined,{timeout:240000})
    const complete=await page.evaluate(()=>(performance.getEntriesByName('scale-program-complete-section')[0] as PerformanceMark).detail)
    const shown=await page.locator('[data-program-grid=lines] .ag-row[row-index] [col-id=line] button').evaluateAll(cells=>cells
      .map(cell=>({index:Number(cell.closest('.ag-row')?.getAttribute('row-index')),line:cell.getAttribute('aria-label')?.replace(/^Расчёт линии /,'')}))
      .sort((a,b)=>a.index-b.index).slice(0,5).map(row=>row.line))
    expect(shown).toEqual(firstFive)
    await page.waitForLoadState('networkidle',{timeout:240000})
    const http=await Promise.all(requests.map(async request=>{
      const {data}=deserializeRpcPayload(new URL(request.url()).searchParams.get('payload')!) as {data:{tab:string;page?:number;search:string}}
      const response=await request.response()
      expect(response?.ok()).toBe(true)
      return {rpc:rpcName(request.url()).split('_createServerFn')[0],data,timing:request.timing()}
    }))
    expect(http.filter(r=>r.data.tab==='full').map(r=>r.rpc).sort()).toEqual(['getLineProgramPage','getLineProgramSection'])
    await writeFile(info.outputPath('full-program-ready.json'),JSON.stringify({shown,total:full.length,complete,http},null,2))
  })
})

test('registries: line program, assignments and grouped joints', async ({ page }, info) => {
  await audit(page, info, async (measure, probe) => {
    await page.goto('/line-program')
    const lines = page.locator('[data-program-grid=lines]')
    await visible(lines.locator('.ag-row'))
    const focused=process.env.AUDIT_SCALE_NESTED_ONLY==='1'
    const {withE2eDatabase}=await import('../database')
    const facts=await withE2eDatabase(async db=>(await db.query<{line:string;percent:number}>(
      'select line,weld_control_percent as percent from line_programs order by project_title,subtitle_code,line,id',
    )).rows)
    const full=facts.filter(row=>Number(row.percent)===100)
    const contextSelector='[data-section-metric=lines] [data-metric-value], span:has(+ nav[aria-label="Страницы линий"])'
    const counts=(count:number)=>new RegExp(`^(?:${count}|1–30 из ${count} линий)$`)
    const rowSelector=(first:string)=>`[data-program-grid=lines] .ag-row[row-index="0"] [col-id=line] button[aria-label="Расчёт линии ${first}"]`
    expect(full.length).toBeGreaterThan(0)
    if(focused) {
      expect([facts.length,full.length]).toEqual([4823,4821])
      const entries=[]
      for(let n=0;n<repeats;n++) {
        await button(page,'Все линии').click()
        await expect(button(page,'Все линии')).toHaveAttribute('aria-pressed','true')
        await page.locator(contextSelector).filter({hasText:counts(facts.length)}).first().waitFor({state:'attached',timeout:180_000})
        await visible(page.locator(rowSelector(facts[0].line)))
        const target=rowSelector(full[0].line)
        const selection=counts(full.length)
        await measure('program:full-correct-first-row:'+n,async()=>{
          await button(page,'100%-ные линии').click()
          await expect(button(page,'100%-ные линии')).toHaveAttribute('aria-pressed','true')
          await page.locator(contextSelector).filter({hasText:selection}).first().waitFor({state:'attached',timeout:180_000})
          await visible(page.locator(target))
        },{selector:target,contextText:{selector:contextSelector,pattern:selection.source}})
        const shown=await lines.locator('.ag-row[row-index] [col-id=line] button[aria-label^="Расчёт линии"]').evaluateAll(cells=>cells
          .map(cell=>({index:Number(cell.closest('.ag-row')?.getAttribute('row-index')),line:cell.getAttribute('aria-label')?.replace(/^Расчёт линии /,'')}))
          .sort((a,b)=>a.index-b.index).slice(0,5).map(row=>row.line))
        expect(shown).toEqual(full.slice(0,5).map(row=>row.line))
        const countLabel=await page.locator(contextSelector).filter({hasText:selection}).first().textContent()
        entries.push({n,all:facts.length,full:full.length,countLabel,shown,url:new URL(page.url()).search})
      }
      const restoresTab=process.env.AUDIT_SCALE_WIDE_EDITION==='candidate'
      const arrival=restoresTab ? full : facts
      const firstOnArrival=rowSelector(arrival[0].line)
      const arrivalCount=counts(arrival.length)
      await measure('open:/line-program?tab=full:0',async()=>{
        await page.goto('/line-program?tab=full',{waitUntil:'commit'})
        await visible(page.locator(firstOnArrival))
        await page.locator(contextSelector).filter({hasText:arrivalCount}).first().waitFor({state:'attached',timeout:180_000})
      },{selector:firstOnArrival,contextText:{selector:contextSelector,pattern:arrivalCount.source},nextDocument:true})
      await expect(button(page,restoresTab ? '100%-ные линии':'Все линии')).toHaveAttribute('aria-pressed','true')
      if(!restoresTab) {
        await measure('program:legacy-full-after-direct-link:0',async()=>{
          await button(page,'100%-ные линии').click()
          await page.locator(contextSelector).filter({hasText:counts(full.length)}).first().waitFor({state:'attached',timeout:180_000})
          await visible(page.locator(rowSelector(full[0].line)))
        },{selector:rowSelector(full[0].line),contextText:{selector:contextSelector,pattern:counts(full.length).source}})
      }
      await expect(button(page,'100%-ные линии')).toHaveAttribute('aria-pressed','true')
      await writeFile(info.outputPath('full-line-entries.json'),JSON.stringify({entries,
        directLink:{restoresTab,arrivedLines:arrival.length,arrivedTab:restoresTab ? '100%-ные линии':'Все линии'}}))
      await button(page,'Все линии').click()
      await visible(page.locator(rowSelector(facts[0].line)))
    }
    for (let n = 0; n < (focused?0:repeats); n++) for (const tab of ['100%-ные линии','Процентные линии','Опоры','Все линии']) {
      const fullTab=tab==='100%-ные линии'
      const target=fullTab ? rowSelector(full[0].line) : tab==='Опоры' ? supportButton : tab==='Процентные линии'
        ? '[data-program-grid=lines] .ag-row button[aria-label="Расчёт линии AGS-L-00003"]' : undefined
      await measure('program:' + tab + ':' + n, async () => {
        await button(page,tab).click()
        const view = lines
        await visible(view.locator('.ag-row [col-id=line] button'))
        if (tab === 'Опоры') await visible(view.getByRole('columnheader',{name:/УЗК · зачтено/}))
        if (tab !== 'Опоры') await visible(view.getByRole('columnheader',{name:/РК\/УЗК · зачтено/}))
        if (target) await visible(page.locator(target))
        if (fullTab) await page.locator(contextSelector).filter({hasText:counts(full.length)}).first().waitFor({state:'attached'})
      },target ? {selector:target, ...(fullTab ? {contextText:{selector:contextSelector,pattern:counts(full.length).source}} : {})}:undefined)
    }
    const stamp=button(page,'Клеймо Q000')
    const calculation=button(page,'Расчёт линии AGS-HEAVY-4000-A')
    const rows='[data-program-grid=joints] .ag-row [col-id=joint]'
    const expectedJoints=new Set(Array.from({length:400},(_,i)=>10001+i)
      .filter(n=>(n-1)%100<80).map(n=>'F'+String(n).padStart(12,'0')))
    let firstJoints:string[]|undefined
    for(let n=0;n<repeats;n++) {
      if(n>0) {
        await stamp.click()
        await expect(stamp).toHaveAttribute('aria-expanded','false')
        await calculation.click()
        await expect(calculation).toHaveAttribute('aria-expanded','false')
        await page.goto('/line-program')
        await visible(lines.locator('.ag-row'))
      }
      await page.getByLabel('Поиск программы линий',{exact:true}).fill('AGS-HEAVY-4000-A')
      await measure('program:stamp-breakdown:'+n,async()=>{
        await calculation.click()
        await visible(stamp)
      },{selector:'[data-program-grid=stamps] .ag-row button[aria-label="Клеймо Q000"]'})
      for(const entry of ['fresh','reopen']) {
        if(entry==='reopen') {
          await stamp.click()
          await expect(stamp).toHaveAttribute('aria-expanded','false')
          await expect(page.locator(rows).filter({visible:true})).toHaveCount(0)
        }
        const detailRequests:import('@playwright/test').Request[]=[]
        const captureDetail=(request:import('@playwright/test').Request)=>{
          if(request.url().includes('/_serverFn/') && rpcName(request.url()).startsWith('getLineProgramJointPage_')) detailRequests.push(request)
        }
        page.on('request',captureDetail)
        await measure('program:nested-joints:'+entry+':'+n,async()=>{
          await stamp.click()
          await expect(stamp).toHaveAttribute('aria-expanded','true')
          await visible(page.locator(rows).filter({hasText:/F00000001/,visible:true}))
        },{selector:rows,text:'F00000001',contains:true})
        page.off('request',captureDetail)
        const transport=await Promise.all(detailRequests.map(async request=>{
          const response=await request.response()
          expect(response?.ok()).toBe(true)
          const actual=deserializeRpcPayload(new URL(request.url()).searchParams.get('payload')!) as {data:{id:number;transport:string;family?:string}}
          return {method:request.method(),shape:actual.data,sizes:await request.sizes(),contentType:response?.headers()['content-type']}
        }))
        expect(transport).toHaveLength(entry==='fresh'?1:0)
        const visibleJoints=await page.locator(rows).filter({visible:true}).evaluateAll(cells=>cells
          .map(cell=>({index:Number(cell.closest('.ag-row')?.getAttribute('row-index')),
            joint:cell.textContent?.match(/(?:F|ОП)\d{12}/)?.[0] ?? ''}))
          .sort((a,b)=>a.index-b.index).slice(0,5).map(row=>row.joint))
        expect(visibleJoints).toHaveLength(5)
        expect(new Set(visibleJoints).size).toBe(5)
        expect(visibleJoints.every(joint=>expectedJoints.has(joint))).toBe(true)
        firstJoints??=visibleJoints
        expect(visibleJoints).toEqual(firstJoints)
        await appendFile(info.outputPath('nested-joint-entries.ndjson'),JSON.stringify({
          line:'AGS-HEAVY-4000-A',stamp:'Q000',entry,n,visibleJoints,transport,
        })+'\n')
      }
    }
    await probe.scroll('program:joints-wheel', page.locator('[data-program-grid=joints]'))
    if(focused) {
      const {withE2eDatabase}=await import('../database')
      const proof=await withE2eDatabase(async db=>(await db.query(`with members as materialized (
        select j.id,j.stamp_1_k,md5(to_jsonb(j)::text) digest from weld_joints j
        where j.line='AGS-HEAVY-4000-A' and j.joint like 'F%'
      ) select count(*)::int welds,count(*) filter(where stamp_1_k='Q000')::int stamp,
        md5(string_agg(digest,',' order by id)) rows_digest,
        (select count(*)::int from generated_document_weld_joints l join members m on m.id=l.weld_joint_id) links,
        (select count(distinct l.document_id)::int from generated_document_weld_joints l join members m on m.id=l.weld_joint_id) documents,
        (select count(*)::int from generated_documents where journal_line is not null and row_count>0) published
        from members`)).rows[0])
      expect(proof).toMatchObject({welds:3200,stamp:320,links:70400,documents:28160,published:0})
      await writeFile(info.outputPath('nested-source.json'),JSON.stringify(proof))
      for (const [path,text] of [['/references?tab=specialists','АГС Специалист'],['/references?tab=technologyCards','AGS ТК 108']]) {
        await measure('open:'+path+':0',async()=>{
          await page.goto(path,{waitUntil:'commit'})
          await visible(page.getByRole('row').filter({hasText:text}))
        })
      }
    }
  })
})

test('workflow: requests, results, stages, PSTO program', async ({ page }, info) => {
  await audit(page, info, async measure => {
    for (const [path,menu,action] of [['lnk','Заявка','Все заявки ЛНК'],['lnk','Результат','Все результаты ЛНК'],['psto','Результат','История ПСТО и ТВМТ']]) {
      await page.goto('/' + path); await visible(gridRow(page))
      const dialog = page.getByRole('dialog')
      const registryRows = path === 'lnk' ? '[role=dialog] aside [data-index] button' : '[role=dialog] aside button'
      for (let n = 0; n < repeats; n++) {
        await button(page.locator('header'),menu).click()
        await measure('registry:' + action + ':' + n, async () => {
          await button(page,action).click()
          await visible(page.locator(registryRows).filter({hasText:'AGS-'}))
        },{selector:registryRows,text:'AGS-',contains:true})
        if (path === 'lnk') {
          for (const stage of ['НК до ТО','НК']) await measure(action + ':' + stage + ':' + n, async () => {
            await button(dialog.getByRole('group',{name:'Этап контроля ЛНК'}),stage).click()
            await visible(dialog.getByRole('heading',{name: stage === 'НК' ? action : action + ' до ТО',exact:true}))
            await visible(page.locator(registryRows).filter({hasText:stage === 'НК' ? /AGS-(VIK|RK|UZK|NK)-/ : /AGS-PRE-/}))
          },{selector:`[role=dialog]:has([aria-label="Этап контроля ЛНК"] button:nth-child(${stage==='НК'?2:1})[aria-pressed=true]) aside [data-index] button`,textPattern:stage==='НК'?'AGS-(VIK|RK|UZK|NK)-':'AGS-PRE-'})
        }
        await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0)
      }
    }
    await page.goto('/psto'); await visible(gridRow(page))
    await measure('psto:program', async () => { await button(page.locator('header'),'Программа ПСТО').click(); await visible(page.getByRole('grid',{name:'Линии программы ПСТО'}).locator('.ag-row')) })
    await measure('psto:exceptions', async () => { await button(page,'Исключения').click(); await visible(page.getByRole('grid',{name:'Исключения ПСТО'})) })
  })
})

test('isolated: supports first rows and completed totals', async ({page},info) => {
  await audit(page,info,async measure => {
    await page.goto('/line-program')
    const lines=page.locator('[data-program-grid=lines]')
    const total=page.getByLabel('Итоги раздела')
    const pilot=process.env.E2E_DATABASE_PROFILE==='scale-500k-pilot'
    const lineCount=pilot ? 23 : 4823
    const completed:number[]=[]
    await visible(lines.locator('.ag-row'))
    for(let n=0;n<repeats;n++) {
      await button(page,'Процентные линии').click()
      await visible(button(total,'Линий 2'))
      await expect(lines.getByRole('button',{name:'Расчёт линии AGS-L-00003',exact:true})).toBeVisible()
      await page.evaluate(count=>{
        performance.clearMarks('scale-supports-total')
        document.addEventListener('pointerdown',()=>{
          const started=performance.now()
          const selector=`[aria-label="Итоги раздела"] button[aria-label="Линий ${count}"]`
          const tick=()=>{
            if (document.querySelector(selector)?.getClientRects().length) {
              performance.mark('scale-supports-total',{detail:performance.now()-started})
            } else if(performance.now()-started<240000) requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        },{capture:true,once:true})
      },lineCount)
      await measure('program:support-ready:'+n,async()=>{
        await button(page,'Опоры').click()
        await visible(lines.getByRole('columnheader',{name:'УЗК · зачтено / нужно'}))
        await visible(page.locator(supportButton))
        await visible(button(total,'Линий '+lineCount))
      },{selector:supportButton})
      const end=await page.evaluate(()=>(performance.getEntriesByName('scale-supports-total').at(-1) as PerformanceMark|undefined)?.detail)
      expect(typeof end).toBe('number')
      completed.push(end)
    }
    await writeFile(info.outputPath('support-total-frames.json'),JSON.stringify(completed))
  })
})

test('documents: registries, composition, links, formation and file', async ({ page }, info) => {
  const { withE2eDatabase } = await import('../database')
  const customTypes = await withE2eDatabase(async db => (await db.query<{ type:string }>(
    `select t.type from (values ('custom1'),('custom2')) as t(type)
     where exists (select 1 from generated_documents d where d.type=t.type)`,
  )).rows.map(row=>row.type))
  await audit(page, info, async measure => {
    const observed = new Set<string>()
    page.on('request', request=>{
      const name = rpcName(request.url()).split('_createServerFn')[0]
      if (!['listSystemDocumentHistoryGrid','listSystemDocumentHistoryFilterOptions'].includes(name) || observed.has(name)) return
      const raw = new URL(request.url()).searchParams.get('payload') ?? request.postData()
      if (!raw) return
      const {data} = deserializeRpcPayload(raw) as {data:{type:string}}
      if (data.type !== 'lnkConclusion') return
      observed.add(name)
      appendFileSync(info.outputPath('conclusion-registry-inputs.ndjson'),JSON.stringify({name,data})+'\n')
    })
    await page.goto('/documents')
    const grid = page.locator('[data-document-history-grid]')
    const title = 'AGS-JSR2-9001'
    await visible(grid.locator('.ag-row [col-id=title] button'))
    const found = grid.locator('.document-grid-footer span').first()
    await expect(found).toHaveText(/^Найдено: [1-9]\d+$/)
    const unfiltered = await found.innerText()
    const matches=process.env.E2E_DATABASE_PROFILE==='scale-500k-pilot' ? 1 : 11
    const tabs = (await page.locator('[data-documents-navigation]').getByRole('button').allTextContents()).map(text => text.trim())
    expect(tabs).toEqual(expect.arrayContaining(['ЖСР','Чек-лист','ЗНИ','Заключения ЛНК','Заявка ПСТО','Заключение ТВМТ','Послойный ВИК']))
    const populatedViews: Record<string, string> = {
      'ЖСР':'generated:weldingJournal','Чек-лист':'generated:checklist','ЗНИ':'generated:zni',
      'Заявка ЛНК':'system:lnkRequest:lnk','Заключения ЛНК':'system:lnkConclusion:lnk',
      'Заявка ПСТО':'system:pstoRequest:null','Заключение ПСТО':'system:pstoConclusion:null',
      'Заявка ТВМТ':'system:lnkRequest:tvmt','Заключение ТВМТ':'system:lnkConclusion:tvmt',
    }
    for (const [type,label] of [['custom1','Пользовательский 1'],['custom2','Пользовательский 2']]) {
      if (customTypes.includes(type)) populatedViews[label] = 'generated:'+type
    }
    const focused=process.env.AUDIT_SCALE_FOCUSED_REGISTRY==='1'
    const sequence=focused ? ['Чек-лист','ЗНИ'] : [...tabs.filter(label => label !== 'ЖСР'),'ЖСР']
    for (let n = 0; n < repeats; n++) {
      for (const label of sequence) {
        const viewId = populatedViews[label]
        const target = viewId ? {selector:`[data-document-history-grid="${viewId}"] .ag-row [col-id=title] button`} : undefined
        await measure('docs:' + label + ':' + n, async () => {
          await button(page,label).click()
          if (target) await visible(page.locator(target.selector))
          else {
            await page.waitForLoadState('networkidle')
            await visible(grid.getByText('Найдено: 0',{exact:true}))
            await expect(grid.locator('.ag-row [col-id=title] button')).toHaveCount(0)
          }
        },target)
      }
      if(focused) continue
      await expect(found).toHaveText(unfiltered,{timeout:120000})
      await measure('docs:server-search:' + n, async () => {
        await grid.getByRole('textbox',{name:'Поиск документов'}).fill(title)
        await visible(button(grid,title))
        await expect(found).toHaveText('Найдено: '+matches,{timeout:120000})
      },{selector:'[data-document-history-grid] .document-grid-footer span:first-child',text:'Найдено: '+matches})
      const preview = page.getByRole('dialog',{name:'Предпросмотр отчёта'})
      await measure('docs:report:' + n, async () => { await button(grid,'Показать').click(); await visible(preview.frameLocator('iframe').getByText(title,{exact:true})) })
      let file = ''
      await measure('docs:excel-complete:' + n, async () => {
        file = await captureFinishedDownload(page, () => button(preview,'Скачать Excel').click())
      })
      await expectRegistryWorkbook(file,title)
      await button(preview,'Закрыть предпросмотр').click()
      await grid.getByRole('textbox',{name:'Поиск документов'}).fill('')
      await expect(found).toHaveText(unfiltered,{timeout:120000})
    }
    if(focused) return
    await button(page,'Чек-лист').click()
    await measure('docs:formation',async () => { await page.getByRole('tab',{name:'Формирование',exact:true}).click(); await visible(page.getByText('Формирование Чек-листа',{exact:true})) })
  })
})

test('isolated: filtered document registry workbook',async ({page},info) => {
  await audit(page,info,async measure => {
    const title='AGS-JSR2-9001'
    await page.goto('/documents')
    const grid=page.locator('[data-document-history-grid]')
    await visible(grid.locator('.ag-row [col-id=title] button'))
    await grid.getByRole('textbox',{name:'Поиск документов'}).fill(title)
    await visible(button(grid,title))
    await button(grid,'Показать').click()
    const preview=page.getByRole('dialog',{name:'Предпросмотр отчёта'})
    await visible(preview.frameLocator('iframe').getByText(title,{exact:true}))
    for(let n=0;n<repeats;n++) {
      let file=''
      await measure('docs:isolated-excel-complete:'+n,async()=>{
        file=await captureFinishedDownload(page,()=>button(preview,'Скачать Excel').click())
      })
      await expectRegistryWorkbook(file,title)
    }
  })
})

test('isolated: filtered document preview on a matched clone',async ({page},info)=>{
  await audit(page,info,async measure=>{
    await page.goto('/documents')
    const grid=page.locator('[data-document-history-grid]')
    const title='AGS-JSR2-9001'
    const matches=process.env.E2E_DATABASE_PROFILE==='scale-500k-pilot' ? 1 : 11
    await grid.getByRole('textbox',{name:'Поиск документов'}).fill(title)
    await visible(button(grid,title))
    await visible(grid.getByText('Найдено: '+matches,{exact:true}))
    const preview=page.getByRole('dialog',{name:'Предпросмотр отчёта'})
    for(let n=0;n<repeats;n++) {
      await expect(preview).toHaveCount(0)
      await measure('docs:isolated-preview:'+n,async()=>{
        await button(grid,'Показать').click()
        await visible(preview.frameLocator('iframe').getByText(title,{exact:true}))
      },{selector:'td',text:title,frame:true})
      await button(preview,'Закрыть предпросмотр').click()
    }
  })
})

test('forms: opening before-TO and repeat PSTO requests for eligible joints', async ({page},info) => {
  await audit(page,info,async measure => {
    for (const [route,number,title] of [['lnk','F000000018003','Заявка ЛНК до ТО'],['psto','F000000000015','Заявка ПСТО']]) {
      await page.goto('/'+route); await visible(gridRow(page))
      await search(page).fill(number)
      await visible(page.getByText('Найдено: 1',{exact:true}))
      const selectAll = page.locator('[data-weld-report-grid] .ag-header-cell').getByRole('checkbox')
      await selectAll.check(); await expect(selectAll).toBeChecked()
      const dialog = page.getByRole('dialog').filter({has:page.getByRole('heading',{name:title,exact:true})})
      for (let n=0;n<repeats;n++) {
        await measure('forms:'+route+':'+n,async()=>{
          await button(page.locator('header'),'Заявка').click()
          await button(page,'Новая заявка').click()
          await visible(button(dialog,'Выбрано: 1'))
        },{selector:'[role=dialog] button',text:'Выбрано: 1'})
        await button(dialog,'Выбрано: 1').click()
        await visible(dialog.getByRole('checkbox',{name:new RegExp(number)}))
        await button(dialog,'Отмена').click(); await expect(dialog).toHaveCount(0)
      }
    }
  })
})

test('settings, account permissions and activity detail', async ({ page }, info) => {
  await audit(page, info, async measure => {
    await page.goto('/settings')
    for (let n = 0; n < repeats; n++) for (const [label,heading] of [['Заявки и заключения','Заявки и заключения'],['Данные','Данные'],['Системные индексы','Системные индексы'],['Правила и проверки','Системные правила'],['Расчет дюймов','Расчет дюймов'],['Процессы контроля','Процессы контроля'],['Документы','Документы']]) {
      await measure('settings:' + label + ':' + n, async () => { await button(page.getByRole('main'),label).click(); await visible(page.getByRole('heading',{name:heading,exact:true})) },{selector:'h3',text:heading})
    }
    await page.goto('/account?tab=users')
    const permissions = page.getByRole('dialog',{name:/Права доступа:/})
    for (let n=0;n<repeats;n++) {
      await measure('account:permissions:'+n, async () => {
        await button(page,'Посмотреть права').first().click()
        await visible(permissions.getByRole('checkbox',{checked:true}))
      },{selector:'[role=dialog] form input[type=checkbox]:checked'})
      await button(permissions,'Закрыть').click()
      await expect(permissions).toHaveCount(0)
    }
    await page.goto('/activity')
    const activity = page.getByRole('grid',{name:'Журнал действий'})
    // Recent audit actions can push the dated fixture outside the first page.
    // Narrow the real history through its column filter before opening it.
    await activity.locator('.ag-header-cell[col-id=createdAt] .ag-header-cell-filter-button').click()
    const dates=page.getByRole('dialog',{name:'Фильтр: Дата и время · МСК'})
    await dates.getByLabel('С даты и времени').fill('2026-11-02T00:00')
    await dates.getByLabel('До даты и времени').fill('2026-11-02T23:59')
    await button(dates,'Применить').click()
    const event = activity.getByRole('row').filter({hasText:'Оператор АГС'}).first()
    await visible(event)
    const operationId = await event.getAttribute('row-id')
    const { withE2eDatabase } = await import('../database')
    const [change] = await withE2eDatabase(async db=>(await db.query(`select changes::jsonb->'weldingJournalNote'->>'after' note
      from audit_changes where operation_id=$1`,[operationId])).rows)
    expect(change?.note).toBeTruthy()
    // The full note can be long. Its opening text identifies the actual changed field in this operation.
    const note = (change.note as string).slice(0,40)
    const detail = page.getByRole('dialog')
    for (let n=0;n<repeats;n++) {
      await measure('activity:details:'+n, async () => {
        await button(event,'Подробности').click()
        await visible(detail.getByRole('columnheader',{name:'Стало'}))
        await visible(detail.getByRole('cell').filter({hasText:note}))
      },{selector:'[role=dialog] [role=cell]',text:note,contains:true})
      await button(detail,'Закрыть').click()
      await expect(detail).toHaveCount(0)
    }
  })
})

test('statistics: six complete reports, nested rows and PDF preview', async ({ page }, info) => {
  await audit(page, info, async measure => {
    const tabs:Record<string,string> = { 'ЛНК':'lnk','ПСТО':'psto','Опоры':'supports','Сварщики':'welders','Полинейная сводка':'lineSummary','Общая':'general' }
    const resource = process.env.AUDIT_SCALE_CONTAINER === '1'
    const isolated = resource ? process.env.AUDIT_SCALE_STAT_TAB : undefined
    const successful = new Set<string>()
    if (resource) trackResourceStatistics(page,info)
    if (resource) page.on('response', response => {
      if (!response.ok() || !response.url().includes('/_serverFn/') || !rpcName(response.url()).startsWith('getStatisticsServerResult')) return
      const raw = new URL(response.url()).searchParams.get('payload') ?? response.request().postData()
      if (!raw) return
      const { data } = deserializeRpcPayload(raw) as { data: { tab:string; from:string; to:string; projectFilter:string[]; selectedSubtitles:string[] } }
      // Line summary always uses every date and has no period selector.
      const allDates = data.tab === 'lineSummary' || (!data.from && !data.to)
      if (allDates && !data.projectFilter.length && !data.selectedSubtitles.length) successful.add(data.tab)
    })
    const ready: Record<string,Target> = {
      'ЛНК':{selector:'section p',text:'Виды неразрушающего контроля'},
      'ПСТО':{selector:'section p',text:'Контроль после последнего проведённого цикла ПСТО'},
      'Опоры':{selector:'[aria-label="Статистика опор по месяцам"] .ag-row'},
      'Сварщики':{selector:'[data-statistics-grid=welders] .ag-row [col-id=stamp] button'},
      'Полинейная сводка':{selector:'[data-statistics-grid=lines] .ag-row [col-id=line]'},
      'Общая':{selector:'main .min-w-0 > .text-sm.text-slate-500',text:'Сварено за период'},
    }
    if (isolated) {
      const label = Object.keys(tabs).find(tab => tabs[tab] === isolated)!
      const target = ready[label]
      const check = isStatisticsFixFixture() && (isolated==='general'||isolated==='lnk'||isolated==='psto'||isolated==='welders')
        ? await coldStatisticsEvidence(isolated,'evict-one') : undefined
      // Direct addresses avoid starting the general report. Clicking the tab
      // from its usual entry point reproduces the interaction on older releases.
      const clickTab = process.env.AUDIT_SCALE_TAB_CLICK === '1'
      await measure('statistics:'+(clickTab ? 'click:' : 'direct:')+isolated,async () => {
        if (clickTab) {
          await page.goto('/statistics',{waitUntil:'commit'})
          await button(page.getByRole('main'),label).click()
          if (isolated !== 'lineSummary') {
            await button(page,'Настройки отчета').click()
            const period = page.getByRole('combobox',{name:'Период отчета'})
            if (await period.inputValue() !== 'all') await period.selectOption('all')
          }
        } else await page.goto('/statistics?tab='+isolated+'&period=all',{waitUntil:'commit'})
        await statisticsReady(page)
        const content = page.locator(target.selector)
        await visible(target.text ? content.filter({hasText:target.text}) : content)
      })
      expect(successful.has(isolated),'A successful all-period response must match the direct route').toBe(true)
      await check?.(page,info)
      return
    }
    const general = isStatisticsFixFixture() ? await coldStatisticsEvidence('general','empty') : undefined
    await page.goto('/statistics')
    await button(page,'Настройки отчета').click()
    const period = page.getByRole('combobox',{name:'Период отчета'})
    const completed = 'main:has(button[title="Предпросмотр и печать отчёта"]:not(:disabled))'
    const generalTarget:Target={selector:completed+' .min-w-0 > .text-sm.text-slate-500',text:'Сварено за период',nextTextPattern:'[1-9]'}
    await measure('statistics:general-all-period',async () => {
      await period.selectOption('all')
      await statisticsReady(page)
      const welded=page.getByText('Сварено за период',{exact:true})
      await visible(welded)
      if (!resource) await expect(welded.locator('xpath=following-sibling::*[1]')).toContainText(/[1-9]/,{timeout:240000})
    },resource ? undefined : generalTarget)
    await general?.(page,info)
    // A same-parameter result can be visible while its actual refresh is still
    // running. Include the report action's freshness gate in the frame marker.
    for (let n = 0; n < repeats; n++) for (const tab of Object.keys(tabs)) {
      const coldLnk = n===0 && tab==='ЛНК' && isStatisticsFixFixture() ? await coldStatisticsEvidence('lnk','empty') : undefined
      const target = { ...ready[tab], selector: completed + ' ' + ready[tab].selector.replace(/^main /,'') }
      await measure('statistics:' + tab + ':' + n, async () => {
        await button(page.getByRole('main'),tab).click()
        if (tab !== 'Полинейная сводка' && await period.inputValue() !== 'all') await period.selectOption('all')
        await statisticsReady(page)
        if (['Опоры','Сварщики','Полинейная сводка'].includes(tab)) await visible(page.getByRole('main').getByRole('grid').first().locator('.ag-row'))
      },target)
      if (resource) expect(successful.has(tabs[tab]), 'A successful all-period response must match the visible tab').toBe(true)
      await coldLnk?.(page,info)
      if (!resource && n===0) {
        // Read outside the measured interval. The signatures can be compared
        // across release clones without downloading statistical payloads twice.
        const visibleValues=await page.getByRole('main').evaluate(main=>{
          const texts=(selector:string,limit:number)=>Array.from(main.querySelectorAll<HTMLElement>(selector))
            .filter(element=>element.getClientRects().length>0).slice(0,limit)
            .map(element=>element.innerText.replace(/\s+/g,' ').trim()).filter(Boolean)
          const cards=Array.from(main.querySelectorAll<HTMLElement>('.min-w-0 > .text-sm.text-slate-500 + .font-semibold'))
            .filter(value=>value.getClientRects().length>0)
            .map(value=>[value.previousElementSibling?.textContent?.trim(),value.innerText.trim()])
          return { cards,tableRows:texts('section tbody tr',40),gridCells:texts('.ag-row[row-id] [col-id]',24),
            figures:texts('section .tabular-nums,button > strong.tabular-nums',80) }
        })
        await writeFile(info.outputPath('visible-statistics-'+tabs[tab]+'.json'),JSON.stringify(visibleValues,null,2))
        expect(Object.values(visibleValues).some(values=>values.length>0),'Visible statistics must contain working values for '+tab).toBe(true)
      }
      if (n === 0 && tab === 'Сварщики') {
        const stamp = page.locator('[data-statistics-grid=welders] [col-id=stamp] button').first()
        await measure('statistics:welder-details',async () => { await stamp.click(); await visible(page.getByText('Динамика по дням',{exact:true})) })
      }
    }
    await measure('statistics:report-preview',async () => {
      await button(page,'Отчет PDF').click()
      await visible(page.getByRole('dialog',{name:'Предпросмотр отчёта'}).frameLocator('iframe').locator('table tbody tr'))
    })
  })
})

test('resource: project statistics with independent count', async ({page},info) => {
  test.skip(process.env.AUDIT_SCALE_CONTAINER !== '1', 'Dedicated one-operator resource check')
  const project = 'АГС второй проект'
  const { withE2eDatabase } = await import('../database')
  const expected = await withE2eDatabase(async db => {
    await db.query('begin read only')
    try {
      const { rows:[state] } = await db.query('select source_revision=computed_revision and not full_rebuild as ready from dispatcher_task_index_state where id=1')
      expect(state.ready).toBe(true)
      // This fixture line has only ordinary F joints and supports, each with
      // one current record. Count its factual welds and persisted rejections
      // independently of the statistics query, grouping code and formatters.
      const { rows:[row] } = await db.query(`select count(*)::int as records, count(distinct joint)::int as distinct_joints,
        count(*) filter(where joint like 'ОП%')::int as supports,
        count(*) filter(where joint like 'F%' and weld_date is not null)::int as welded_ordinary,
        count(*) filter(where joint like 'F%' and weld_date is not null and lower(trim(final_status))='не годен')::int as rejected
        from weld_joints where project_title=$1`,[project])
      expect(row).toMatchObject({records:100,distinct_joints:100,supports:20,welded_ordinary:80})
      return { ...row, metric:row.welded_ordinary-row.rejected }
    } finally { await db.query('rollback') }
  })
  await audit(page,info,async measure => {
    const params = new URLSearchParams({tab:'general',period:'all',unit:'joints',project})
    const scoped = page.waitForResponse(response => {
      if (!response.ok() || !response.url().includes('/_serverFn/') || !rpcName(response.url()).startsWith('getStatisticsServerResult')) return false
      const payload = response.request().postData()
      if (!payload) return false
      const { data } = deserializeRpcPayload(payload) as {data:{tab:string;from:string;to:string;unit:string;projectFilter:string[]}}
      return data.tab==='general' && data.unit==='joints' && !data.from && !data.to && data.projectFilter.length===1 && data.projectFilter[0]===project
    })
    await measure('statistics:project-all-period',async () => {
      await page.goto('/statistics?'+params,{waitUntil:'commit'})
      await scoped
      await statisticsReady(page)
      await expect(page.getByText('Сварено за период',{exact:true}).locator('..').locator('.text-xl')).toHaveText(String(expected.metric))
    })
    await writeFile(info.outputPath('project-statistics.json'), JSON.stringify({project,expected,visible:expected.metric}))
  })
})

test('resource: journal search during full statistics', async ({page,context},info) => {
  test.skip(process.env.AUDIT_SCALE_CONTAINER !== '1', 'Dedicated two-tab resource check')
  const {withE2eDatabase} = await import('../database')
  await page.goto('/journal')
  await visible(gridRow(page))
  await expect(page.getByText('Найдено: 500000',{exact:true})).toBeVisible()
  const report = await context.newPage()
  let finishedAt: number | undefined
  const isWide = (url:string) => url.includes('/_serverFn/') && rpcName(url).startsWith('getStatisticsServerResult')
  report.on('response',response => { if(isWide(response.url())) finishedAt=Date.now() })
  try {
    const request = report.waitForRequest(request=>isWide(request.url()))
    await report.goto('/statistics?tab=general&period=all&unit=joints&scale=month',{waitUntil:'commit'})
    const payload = (await request).postData()
    expect(payload).toBeTruthy()
    const {data} = deserializeRpcPayload(payload!) as {data:{tab:string;from:string;to:string;unit:string;projectFilter:string[];selectedSubtitles:string[];weldingDynamicsScale:string}}
    expect(data).toMatchObject({tab:'general',from:'',to:'',unit:'joints',projectFilter:[],selectedSubtitles:[],weldingDynamicsScale:'month'})
    // Wait for actual source reads in the application's transaction. A
    // cached response without database aggregation cannot pass this check.
    await withE2eDatabase(async db => {
      await expect.poll(async () => (await db.query(`select exists(select 1 from pg_stat_activity
        where datname=current_database() and pid<>pg_backend_pid()
        and xact_start is not null and query ilike '%weld_joints%') as reading`)).rows[0].reading,
      {timeout:15000,intervals:[80,150,250]}).toBe(true)
    })
    const readStartedAt = Date.now()
    expect(finishedAt).toBeUndefined()
    await audit(page,info,async measure => {
      await measure('resource:journal-search-during-statistics',async () => {
        await search(page).fill(joint)
        await visible(button(page.locator('.journal-grid-frame'),joint))
        await visible(page.getByText('Найдено: 1',{exact:true}))
      },{selector:'.journal-grid-frame[aria-busy=false] [col-id=joint] button',text:joint})
    })
    const readFinishedAt=Date.now()
    await statisticsReady(report)
    expect(finishedAt).toBeDefined()
    expect(readFinishedAt).toBeLessThan(finishedAt!)
    await writeFile(info.outputPath('overlap.json'),JSON.stringify({readStartedAt,readFinishedAt,reportHeadersAt:finishedAt,joint},null,2))
  } finally { await report.close() }
})

test('resource: quick welder period change',async({page},info)=>{
  test.skip(!isStatisticsFixFixture(),'Owned full-size statistics comparison')
  trackResourceStatistics(page,info)
  await page.goto('/statistics?tab=supports&period=all')
  await statisticsReady(page)
  await button(page,'Настройки отчета').click()
  const period=page.getByRole('combobox',{name:'Период отчета'})
  const month=await page.evaluate(()=>{
    const d=new Date(), year=String(d.getFullYear()),month=String(d.getMonth()+1).padStart(2,'0')
    return {from:year+'-'+month+'-01',to:year+'-'+month+'-'+String(d.getDate()).padStart(2,'0')}
  })
  await coldStatisticsEvidence('welders','evict-one',month)
  const complete=await coldStatisticsEvidence('welders','evict-one')
  await audit(page,info,async measure=>{
    await measure('statistics:welders-month-then-all',async()=>{
      await button(page.getByRole('main'),'Сварщики').click()
      await expect(period).toHaveValue('currentMonth')
      await period.selectOption('all')
      await statisticsReady(page)
      await visible(page.locator('[data-statistics-grid=welders] .ag-row [col-id=stamp] button'))
    })
    await complete(page,info)
  })
})

test('resource: switch from a running general report to LNK',async({page},info)=>{
  test.skip(!isStatisticsFixFixture(),'Owned full-size statistics comparison')
  trackResourceStatistics(page,info)
  await coldStatisticsEvidence('general','evict-one')
  const checkLnk=await coldStatisticsEvidence('lnk','evict-one')
  const {auditSqlDetails}=await import('../audit-sql')
  const heatRows=async()=>(await auditSqlDetails())?.resources?.reads.pre_heat_treatment_controls?.rows ?? 0
  const before=await heatRows()
  const previousCount=(await auditSqlDetails())?.statisticsRequests?.length ?? 0
  const first=page.waitForRequest(request=>request.url().includes('/_serverFn/') && rpcName(request.url()).startsWith('getStatisticsServerResult'))
  await page.goto('/statistics?tab=general&period=all&unit=wdi',{waitUntil:'commit'})
  const general=await first
  const {data}=deserializeRpcPayload(general.postData()!) as {data:{tab:string;from:string;to:string;unit:string}}
  expect(data).toMatchObject({tab:'general',from:'',to:'',unit:'wdi'})
  // The first report has its full project scope and has already fetched
  // a batch of detailed before-heat controls when the operator switches.
  await expect.poll(async()=>await heatRows()-before,{timeout:60000,intervals:[150,250]}).toBeGreaterThan(0)
  expect(general.timing().responseStart).toBeLessThan(0)
  const switchedAt=Date.now()
  await audit(page,info,async measure=>{
    await measure('statistics:general-in-flight-to-lnk',async()=>{
      await button(page.getByRole('main'),'ЛНК').click()
      await statisticsReady(page)
      await visible(page.getByText('Виды неразрушающего контроля',{exact:true}))
    })
    const lnkReadyAt=Date.now()
    const superseded=await general.response()
    if(superseded) await superseded.finished().catch(()=>undefined)
    await checkLnk(page,info)
    expect(new URL(page.url()).searchParams.get('tab')).toBe('lnk')
    expect((await page.request.get('/health/live')).status()).toBe(200)
    const queries=async()=>(await auditSqlDetails())?.statisticsRequests?.slice(previousCount) ?? []
    // Attributed SQL is essential here because both tabs read the same tables.
    // Summing source rows for the process would include the superseded report.
    await expect.poll(async()=> (await queries())[1]?.rowsRead?.pre_heat_treatment_controls ?? 0).toBe(1000000)
    const [oldReport,newReport]=await queries()
    expect(newReport.cacheHits).toEqual([false])
    expect(newReport.cacheWrites).toBe(1)
    expect(oldReport.startedAt).toBeLessThan(newReport.startedAt)
    await writeFile(info.outputPath('report-switch.json'),JSON.stringify({switchedAt,lnkReadyAt,
      supersededStatus:superseded?.status() ?? null,supersededFailure:general.failure()?.errorText ?? null,
      oldReport,newReport,live:true},null,2))
  })
})

test('references: stamp, specialist and technology card search', async ({ page }, info) => {
  await audit(page,info,async measure => {
    await page.goto('/references')
    await visible(page.getByRole('row').filter({hasText:'Q000'}))
    const row = page.getByRole('row').filter({hasText:'Q000'}).first()
    await measure('stamp:expand',async () => { await row.click(); await visible(page.getByRole('heading',{name:'AGS сварщик 0000'})) })
    await row.click()
    await page.getByRole('tab',{name:'Специалисты'}).click()
    await measure('specialists:search',async () => {
      await page.getByRole('searchbox',{name:'Поиск специалистов в справочнике'}).fill('АГС Специалист')
      await visible(page.getByRole('row').filter({hasText:'АГС Специалист'}))
    })
    await page.getByRole('tab',{name:'Технологические карты'}).click()
    await measure('techcards:search',async () => {
      await page.getByRole('searchbox',{name:'Поиск технологических карт'}).fill('AGS ТК 108')
      await visible(page.getByRole('row').filter({hasText:'AGS ТК 108'}))
    })
    await measure('techcards:assignment',async () => {
      await button(page,'Проверить и назначить ТК').click()
      await visible(page.getByRole('heading',{name:'Проверить и назначить ТК',exact:true}))
      await visible(button(page.getByRole('dialog'),'Начать проверку'))
    },{selector:'[role=dialog] button',text:'Начать проверку'})
    const dialog = page.getByRole('dialog',{name:'Проверка и назначение ТК'})
    const inputCount = process.env.E2E_DATABASE_PROFILE === 'scale-500k-pilot' ? 20000 : 500000
    await measure('techcards:full-preview',async () => {
      await button(dialog,'Начать проверку').click()
      await visible(dialog.locator('tbody tr').filter({hasText:/F\d{12}|ОП\d{12}/}))
      await expect(dialog.getByText(new RegExp(`Порция 1 из ${inputCount/500} · страница 1`))).toBeVisible()
    },{selector:'[role=dialog] tbody tr td',text:'F000000000001',contains:true})
  })
})

test('references: switch between populated registries and the suspended-stamp filter',async ({page},info) => {
  await audit(page,info,async measure => {
    await page.goto('/references?tab=specialists')
    await visible(page.getByRole('row').filter({hasText:'АГС Специалист'}))
    const stats=page.getByLabel('Сводка по состоянию клейм')
    const empty='По выбранным фильтрам клейма не найдены.'
    for(let n=0;n<repeats;n++){
      await measure('stamp:from-tab:'+n,async()=>{
        await page.getByRole('tab',{name:'Клейма',exact:true}).click()
        await visible(page.getByRole('row').filter({hasText:'Q000'}))
        await expect(button(stats,/^Все клейма\s*2000$/)).toBeVisible()
      },{selector:'[aria-label^="Таблица клейм"] tr,[aria-label^="Таблица клейм"] [role=row]',text:'Q000',contains:true})
      await measure('stamp:suspended-zero:'+n,async()=>{
        await button(stats,/^Приостановлены\s*0$/).click()
        await visible(page.getByText(empty,{exact:true}))
        await expect(page.getByRole('row').filter({hasText:'Q000'})).toHaveCount(0)
      },{selector:'[aria-label^="Таблица клейм"] td,[aria-label^="Таблица клейм"] p,[aria-label^="Таблица клейм"] span',text:empty})
      await button(stats,/^Все клейма/).click()
      await visible(page.getByRole('row').filter({hasText:'Q000'}))
      await measure('techcards:from-tab:'+n,async()=>{
        await page.getByRole('tab',{name:'Технологические карты',exact:true}).click()
        await visible(page.getByRole('row').filter({hasText:'AGS ТК 108'}))
      },{selector:'tr,[role=row]',text:'AGS ТК 108',contains:true})
    }
  })
})

test('schemes: PDF, marker search and data tabs', async ({ page }, info) => {
  await audit(page,info,async (measure,probe) => {
    await page.goto('/line-schemes')
    const registry = page.getByRole('region',{name:'Схемы линий'})
    await registry.locator('.ag-header-cell[col-id=line] .ag-header-cell-filter-button').click()
    const filter = page.getByRole('dialog',{name:'Фильтр: Линия'})
    await filter.getByRole('textbox',{name:'Найти значение фильтра'}).fill(line)
    await expect(filter.getByRole('checkbox')).toHaveCount(1)
    await filter.getByRole('checkbox').check()
    await button(filter,'Закрыть фильтр').click()
    const link = button(registry,/AGS-500k/)
    const drawing = page.getByRole('dialog',{name:'Схема линии ' + line})
    for (let n = 0; n < repeats; n++) {
      const rendered = 'canvas[data-pdf-rendered="preview"]'
      await measure('scheme:open-pdf:' + n,async () => {
        await link.click()
        await visible(drawing.locator(rendered))
        await expect(drawing.locator('[data-scheme-point]')).toHaveCount(60)
      }, {selector:`[role=dialog]:has(${rendered}) [data-scheme-point]`})
      const pointsTab = drawing.getByRole('tab', { name: /^Стыки/ })
      if (await pointsTab.getAttribute('aria-selected') !== 'true') await pointsTab.click()
      await measure('scheme:find-marker:' + n,async () => {
        await button(drawing,'Открыть поиск стыков схемы').click()
        await drawing.getByLabel('Поиск стыков схемы',{exact:true}).fill(joint)
        await visible(button(drawing,new RegExp('^' + joint + '( |$)')))
        await expect(drawing.locator('.line-scheme-joint-select')).toHaveCount(1)
      })
      const needle = drawing.getByLabel('Поиск стыков схемы',{exact:true})
      await needle.press('End')
      await needle.press('Shift+ArrowLeft')
      const nextJoint = 'F000000018002'
      await measure('scheme:one-character:'+n,async()=>{
        await needle.press('2')
        await expect(needle).toHaveValue(nextJoint)
        await visible(button(drawing,new RegExp('^'+nextJoint+'( |$)')))
        await expect(drawing.locator('.line-scheme-joint-select')).toHaveCount(1)
      },{selector:'.line-scheme-joint-select',text:nextJoint,contains:true})
      await needle.fill(joint)
      await visible(button(drawing,new RegExp('^'+joint+'( |$)')))
      const marker = drawing.getByRole('button',{name:'Стык '+joint,exact:true})
      await marker.focus()
      await marker.press('Shift+F10')
      const picture = page.getByRole('dialog',{name:'Картина стыка '+joint,exact:true})
      await measure('scheme:marker-picture:'+n,async()=>{
        await button(page.getByTestId('context-action-menu'),'Открыть картину стыка').click()
        await visible(picture.getByRole('tab',{name:'Стык',exact:true}))
        await visible(picture.getByText(line,{exact:false}))
      },{selector:'[role=dialog] h2,[role=dialog] h3',text:'Картина стыка '+joint})
      if(process.env.SCALE_NAVIGATION==='1') {
        await page.goBack()
        await expect(picture).toHaveCount(0)
        await expect(drawing.getByLabel('Поиск стыков схемы',{exact:true})).toHaveValue(joint)
        await expect(drawing.locator('[data-scheme-point]')).toHaveCount(60)
      } else await button(picture,'Закрыть картину').click()
      const panels: [string,number,Target][] = [
        ['Размеры',1000,{selector:'[aria-label="Список размеров"] button[aria-label^="Размер "]'}],
        ['Обозначения',20,{selector:'[aria-label="Список обозначений"] button[aria-label^="Обозначение Опора "]'}],
        ['Текст',0,{selector:'[aria-label="Список примечаний"] p',text:'Добавьте текстовое примечание',contains:true}],
      ]
      for (const [tab,count,content] of panels) {
        await measure('scheme:' + tab + ':' + n,async () => {
          const target = drawing.getByRole('tab',{name:new RegExp('^'+tab)})
          await target.click()
          await expect(target).toHaveAttribute('aria-selected','true')
          await expect(target.locator('.line-scheme-tab-count')).toHaveText(String(count))
          const row = drawing.locator(content.selector)
          await visible(content.text ? row.filter({hasText:content.text}) : row)
        },content)
        if (tab==='Размеры' && n===0) {
          await probe.scroll('scheme:dimension-list-wheel',drawing.getByLabel('Список размеров',{exact:true}))
          await visible(drawing.locator(content.selector))
        }
      }
      if (process.env.SCALE_NAVIGATION === '1' && n === 0) {
        await page.goBack()
        await expect(drawing.getByRole('tab',{name:/^Обозначения/})).toHaveAttribute('aria-selected','true')
        await page.goForward()
        await expect(drawing.getByRole('tab',{name:/^Текст/})).toHaveAttribute('aria-selected','true')
      }
      await button(drawing,'Закрыть схему').click(); await expect(drawing).toHaveCount(0)
      await expect(registry.getByText('Линий: 1',{exact:true})).toBeVisible()
      await expect(registry.getByRole('gridcell',{name:line,exact:true})).toBeVisible()
    }
  })
})

test('journal: draft preservation and saving an ordinary change', async ({ page }, info) => {
  await audit(page,info,async measure => {
    await page.goto('/journal'); await visible(gridRow(page))
    await search(page).fill(joint)
    const record = button(page.locator('.journal-grid-frame'),joint)
    const picture = page.getByRole('dialog',{name:'Картина стыка ' + joint})
    const editor = page.getByRole('dialog',{name:'Редактирование стыка'})
    for (let n = 0; n < repeats; n++) {
      await record.click(); await button(picture,'Редактировать').click()
      const field = editor.getByRole('textbox',{name:/изометри/i}).first()
      const original = await field.inputValue()
      const next = original.startsWith('AGS-AUDIT-') ? 'AGS-ISO-000000018001' : 'AGS-AUDIT-000000018001'
      await field.fill(next)
      if (process.env.SCALE_NAVIGATION === '1' && n === 0) {
        const url = page.url()
        await page.evaluate(() => history.back())
        await page.getByRole('button', { name: 'Остаться', exact: true }).click()
        await expect(page).toHaveURL(url); await expect(field).toHaveValue(next)
      }
      await measure('journal:save-visible:' + n,async () => {
        await button(editor,'Сохранить').click()
        await expect(editor).toHaveCount(0,{timeout:120000})
        if (await picture.isVisible()) await page.keyboard.press('Escape')
        await visible(page.locator('.journal-grid-frame .ag-row [col-id=isometry]').filter({hasText:next}))
      })
    }
  })
})

test('dispatcher: task list and opening details', async ({ page }, info) => {
  await audit(page,info,async measure => {
    await page.goto('/journal'); await visible(gridRow(page))
    const panel = page.getByLabel('Диспетчер задач',{exact:true})
    const modal = page.getByRole('dialog',{name:'Диспетчер задач'})
    for (let n = 0; n < repeats; n++) {
      await measure('dispatcher:open:' + n,async () => {
        await button(panel,'Открыть диспетчер').click()
        await visible(modal.getByRole('textbox',{name:'Поиск задач диспетчера'}))
        await visible(modal.locator('[data-dispatcher-workspace-task-row]'))
      })
      await page.keyboard.press('Escape'); await expect(modal).toHaveCount(0)
    }
  })
})

test('table: global prefix, selection, grouping, deep scroll and sorting', async ({ page }, info) => {
  await audit(page,info,async (measure,probe) => {
    await page.goto('/journal'); await visible(gridRow(page))
    const grid = page.locator('[data-welding-journal-grid]')
    await measure('journal:prefix-8000',async () => {
      await search(page).fill('F00000001')
      await visible(grid.getByText('Найдено: 8000',{exact:true}))
    },{selector:'.journal-loaded-count',text:'Найдено: 8000'})
    const select = grid.getByRole('checkbox',{name:'Выбрать все стыки по текущим фильтрам',exact:true})
    await measure('journal:select-8000',async () => {
      await select.click()
      await visible(grid.getByText('Выбрано: 8000',{exact:true}))
    })
    await probe.scroll('journal:filtered-wheel',grid)
    const atPosition = await grid.evaluate(element => new Promise<{name:string; waitedMs:number; blankFrames:number}>((resolve,reject) => {
      const started = performance.now()
      let blankFrames = 0
      window.scrollTo({top:1300,behavior:'instant'})
      const find = () => {
        const target = Array.from(element.querySelectorAll<HTMLElement>('.ag-row [col-id=joint] button')).find(button => {
          const rect = button.getBoundingClientRect(), x = rect.x+rect.width/2, y = rect.y+rect.height/2
          return y>200 && y<innerHeight-100 && button.contains(document.elementFromPoint(x,y))
        })
        const waitedMs = performance.now()-started
        if (scrollY===1300 && target) return resolve({name:target.innerText,waitedMs,blankFrames})
        if (waitedMs>30000) return reject(new Error(`No clickable joint at the requested position after 30 s (scrollY=${scrollY})`))
        blankFrames++
        requestAnimationFrame(find)
      }
      requestAnimationFrame(find)
    }))
    await writeFile(info.outputPath('scroll-row-ready.json'),JSON.stringify(atPosition,null,2))
    const name = atPosition.name
    const active = button(grid,name)
    await active.evaluate(el => el.addEventListener('pointerdown',()=>{ Object.assign(window,{scrollAtOpen:scrollY}) },{once:true,capture:true}))
    await active.click()
    const position = await page.evaluate(() => (window as unknown as {scrollAtOpen:number}).scrollAtOpen)
    expect(position).toBe(1300)
    const scrollState = () => page.evaluate(() => ({
      top:scrollY, key:history.state?.__TSR_key,
      snapshots:Object.keys(sessionStorage).filter(key=>key.includes('welding-report-navigation:v1:') && !key.endsWith('entries')).flatMap(key=>{
        try {
          const saved=JSON.parse(sessionStorage.getItem(key) || 'null')
          return [{key:key.slice(-14),top:saved?.scrollPosition?.top,selectionLength:saved?.selectedRowIds?.length}]
        } catch { return [] }
      })
    }))
    const onOpen = await scrollState()
    const picture = page.getByRole('dialog',{name:'Картина стыка ' + name})
    await visible(picture.getByRole('tab',{name:'Стык',exact:true}))
    if (process.env.SCALE_NAVIGATION === '1') {
      await measure('journal:back-selection-scroll',async () => {
        await page.goBack(); await expect(picture).toHaveCount(0)
        await expect(search(page)).toHaveValue('F00000001')
        await visible(grid.getByText('Выбрано: 8000',{exact:true}))
        await writeFile(info.outputPath('returned-position.json'),JSON.stringify({position,onOpen,onReturn:await scrollState()},null,2))
        await expect.poll(() => page.evaluate(y => Math.abs(scrollY-y),position)).toBeLessThan(4)
      })
      await page.goForward(); await visible(picture.getByRole('tab',{name:'Стык',exact:true}))
      await page.goBack(); await expect(picture).toHaveCount(0)
    } else await page.keyboard.press('Escape')
    await expect(select).toBeChecked()
    await select.uncheck()
    await expect(grid.getByText('Выбрано: 8000',{exact:true})).toHaveCount(0)
    await grid.locator('.ag-header-cell[col-id=joint]').click({button:'right'})
    await measure('journal:descending-8000',async () => {
      await page.getByRole('menuitem',{name:'По убыванию',exact:true}).click()
      await visible(grid.getByRole('button',{name:'F000000019980',exact:true}))
    },{selector:'[data-welding-journal-grid] .ag-row:not(.ag-opacity-zero) [col-id=joint] button',text:'F000000019980'})
    await grid.locator('.ag-header-cell[col-id=line]').click({button:'right'})
    await measure('journal:group-lines',async () => {
      await page.getByRole('menuitem',{name:/^Сгруппировать по/}).click()
      await visible(grid.locator('.ag-row-group'))
    },{selector:'[data-welding-journal-grid] .ag-row-group button[aria-expanded=false]'})
    const group = grid.locator('.ag-row-group button[aria-expanded=false]').first()
    const leaf = '.ag-row:not(.ag-row-group):not(.ag-opacity-zero) [col-id=joint] button'
    await expect(grid.locator(leaf)).toHaveCount(0)
    await measure('journal:expand-group',async () => {
      await group.click()
      await visible(grid.locator(leaf))
    },{selector:'[data-welding-journal-grid] '+leaf})
  })
})

test('document: source members, relationships, saved workbook and new checklist', async ({ page }, info) => {
  await audit(page,info,async measure => {
    await page.goto('/documents')
    const grid = page.locator('[data-document-history-grid]')
    const find = grid.getByRole('textbox',{name:'Поиск документов'})
    const title = 'AGS-JSR2-9001'
    await find.fill(title); const titleButton = button(grid,title)
    await visible(titleButton)
    const doc = page.getByRole('dialog',{name:'Предпросмотр документа'})
    await measure('docs:single-preview',async () => {
      await titleButton.click()
      await visible(doc.frameLocator('iframe').getByText(joint,{exact:true}))
    })
    await page.keyboard.press('Escape')
    await button(page,'Заявка ЛНК').click()
    const system = button(grid,'AGS-NK-9001')
    let selectedRow: Locator
    await measure('docs:find-exact-request',async () => {
      await find.fill('AGS-NK-9001')
      await visible(grid.locator('.ag-row [col-id=title] button').filter({hasText:'AGS-NK-9001'}))
      selectedRow = (await documentGridRow(page,'AGS-NK-9001')).center
      await visible(system)
    },{selector:'[data-document-history-grid] .ag-row [col-id=title] button',text:'AGS-NK-9001'})
    await revealDocumentColumn(page,'jointComposition')
    if (process.env.SCALE_NAVIGATION === '1') {
      const composition = page.getByRole('dialog',{name:'Состав документа'})
      await measure('docs:composition-2',async () => {
        await selectedRow!.getByTitle('Состав документа').click()
        await expect(composition.getByText('AGS-NK-9001',{exact:true})).toBeVisible()
        await visible(composition.getByText(new RegExp(joint)))
      })
      await button(composition,'Картина стыка').first().click()
      await visible(page.getByRole('dialog',{name:/Картина стыка/}))
      await page.goBack(); await expect(composition.getByRole('listitem')).toHaveCount(2)
      await button(composition,'Закрыть').click()
    } else await visible(grid.locator('.ag-row [col-id=jointComposition]').first())
    await revealDocumentColumn(page,'title')
    await system.locator('xpath=ancestor::*[@role="row"][1]').click({button:'right'})
    const links = page.getByRole('dialog',{name:'Связи документов'})
    await measure('docs:linked-conclusions',async () => {
      await button(page.getByTestId('context-action-menu'),'Связи документов').click()
      await visible(links.getByText(/AGS-VIK-9001|AGS-RK-9001/))
    })
    await page.keyboard.press('Escape')
    await button(page,'Чек-лист').click(); await page.getByRole('tab',{name:'Формирование'}).click()

    // Each run replaces the original five single-joint checklists on one previously unused date.
    const { withE2eDatabase } = await import('../database')
    const [free] = await withE2eDatabase(async db => (await db.query(`select j.joint,j.weld_date::text as day from weld_joints j
      where j.line=$1 and j.joint in ('F000000018003','F000000018004','F000000018005','F000000018006')
      and not exists(select 1 from generated_document_weld_joints r join generated_documents d on d.id=r.document_id where d.type='checklist' and d.title=('AGS-AUDIT-'||j.joint) and r.weld_joint_id=j.id)
      order by j.id limit 1`,[line])).rows)
    expect(free).toBeTruthy()
    const scope = page.locator('details').filter({has:page.locator('summary').filter({hasText:'Линии'})})
    await scope.locator('summary').click()
    await scope.getByPlaceholder('Поиск').fill(line)
    await scope.locator('label').filter({hasText:line}).getByRole('checkbox').check()
    await scope.locator('summary').click()
    await page.getByLabel('по',{exact:true}).fill(free.day)
    await page.getByLabel('Период с',{exact:true}).fill(free.day)
    const expected = await withE2eDatabase(async db => (await db.query('select joint from weld_joints where line=$1 and weld_date=$2 order by joint',[line,free.day])).rows.map(r=>r.joint as string))
    expect(expected).toHaveLength(5)
    await visible(page.getByText(/показаны первые 3 из 5/))
    const formed = 'AGS-AUDIT-' + free.joint
    await page.getByLabel('Название документа').fill(formed)
    await measure('docs:generate',async () => {
      await button(page,'Сформировать').click()
      await visible(page.getByText('Чек-лист «' + formed + '» сформирован и добавлен в историю.',{exact:true}))
    })
    await page.getByRole('tab',{name:'История'}).click()
    await measure('docs:generated-history-search',async()=>{
      await find.fill(formed)
      await expect(grid.getByText('Найдено: 1', { exact: true })).toBeVisible({timeout:120000})
      await visible(button(grid,formed))
    },{selector:'[data-document-history-grid] .ag-row [col-id=title] button',text:formed})
    const savedDocument = await documentGridRow(page, formed)
    const members = await withE2eDatabase(async db => (await db.query(
      `select j.joint from generated_documents d
       join generated_document_weld_joints m on m.document_id=d.id
       join weld_joints j on j.id=m.weld_joint_id
       where d.type='checklist' and d.title=$1 order by j.joint`, [formed],
    )).rows.map(row => row.joint as string))
    expect(members).toEqual(expected)
    let file = ''
    await measure('docs:generated-download',async () => {
      file = await captureFinishedDownload(page, () => savedDocument.actions.getByTitle('Скачать Excel',{exact:true}).click())
    })
    const sheet = XLSX.read(await readFile(file),{type:'buffer'}).Sheets['Бланк']
    const saved = XLSX.utils.sheet_to_json<string[]>(sheet,{header:1}).slice(1).filter(row=>row[0])
    expect(saved.map(row=>row[0]).sort()).toEqual(expected.sort())
    expect(saved.every(row=>row[1]===line)).toBe(true)
  })
})

test('navigation: sidebar transitions to useful data and persistent inputs',async ({ page },info) => {
  await audit(page,info,async measure => {
    await page.goto('/journal'); await visible(gridRow(page))
    const routes: [string,string,Target][] = [
      ['ЛНК','/lnk',{selector:'[data-lnk-grid] .journal-grid-frame[aria-busy=false] .ag-row [col-id=joint] button'}],
      ['ПСТО и ТВМТ','/psto',{selector:'[data-psto-grid] .journal-grid-frame[aria-busy=false] .ag-row [col-id=joint] button'}],
      ['Программа линий','/line-program',{selector:'[data-program-grid=lines] .ag-row [col-id=line] button'}],
      ['Схемы линий','/line-schemes',{selector:'[aria-label="Схемы линий"] .ag-row [col-id=line]'}],
      ['Справочники','/references',{selector:'tr,[role=row]',text:'Q000',contains:true}],
      ['Документы','/documents',{selector:'[data-document-history-grid] .ag-row [col-id=title] button'}],
      ['Статистика','/statistics',{selector:'button:not(:disabled)',text:'Отчет PDF'}],
      ['Сварочный журнал','/journal',{selector:'[data-welding-journal-grid] .journal-grid-frame[aria-busy=false] .ag-row [col-id=joint] button'}],
    ]
    for (let n = 0; n < repeats; n++) for (const [label,path,target] of routes) {
      await measure('sidebar:' + path + ':' + n,async () => {
        await button(page.locator('aside nav'),label).click()
        await expect(page).toHaveURL(url => url.pathname===path)
        let row = page.locator(target.selector)
        if (target.text) row = row.filter({hasText:target.text})
        await visible(row)
      },target)
    }
    await measure('account:loaded-email',async () => {
      await page.goto('/account?tab=profile',{waitUntil:'commit'})
      await expect(page.getByLabel('Почта',{exact:true})).toHaveValue('owner@e2e.test')
    },{selector:'main input[readonly]',value:'owner@e2e.test',nextDocument:true})
    await measure('users:loaded-owner',async () => {
      await page.goto('/account?tab=users',{waitUntil:'commit'})
      await visible(page.locator('.ag-row,[role=row],tr').filter({hasText:'owner@e2e.test'}))
    },{selector:'main .ag-row,main [role=row],main tr',text:'owner@e2e.test',contains:true,nextDocument:true})
    await measure('settings:loaded-template',async () => {
      await page.goto('/settings',{waitUntil:'commit'}); await visible(page.getByText('AGS-500k.xlsx',{exact:true}))
    },{selector:'main .truncate,main span,main p,main td,main a',text:'AGS-500k.xlsx',nextDocument:true})
  })
})

test('drilldowns: assignments, line totals and TVMT matched report',async ({ page },info) => {
  trackResourceStatistics(page,info)
  await audit(page,info,async measure => {
    const program = page.getByTestId('line-program')
    await page.goto('/line-program'); await visible(page.locator('[data-program-grid=lines] .ag-row'))
    await button(program,'100%-ные линии').click()
    await page.getByLabel('Поиск программы линий',{exact:true}).fill(line)
    const summary = program.getByLabel('Итоги раздела')
    await visible(button(summary,'Линий 1'))
    const missing = button(summary,/^К назначению [1-9]/)
    await measure('program:missing',async () => {
      await missing.click()
      await expect(program.getByTestId('line-program-filter')).toContainText('Есть НК к назначению')
      await visible(button(program,'Расчёт линии ' + line))
    })
    if (process.env.SCALE_NAVIGATION === '1') {
      const copy = await page.context().newPage()
      try { await copy.goto(page.url()); await visible(button(copy,'Расчёт линии ' + line)); await expect(copy.getByTestId('line-program-filter')).toContainText('Есть НК к назначению') }
      finally { await copy.close() }
    }
    await measure('program:assignment',async () => {
      await button(program,'Открыть назначения линии ' + line).click()
      await visible(page.locator('[data-program-grid=assignments] .ag-row'))
    })
    await button(page,'Вернуться к просмотру').click()
    await measure('program:section-total',async () => {
      await button(page,'Расчёт итогов раздела').click()
      await visible(page.getByRole('dialog',{name:'Расчёт · итоги раздела'}).getByTestId('section-calculation-total'))
    })
    await page.goto('/statistics'); await button(page,'Настройки отчета').click()
    await button(page.getByRole('main'),'ПСТО').click()
    await page.getByRole('combobox',{name:'Период отчета'}).selectOption('all')
    const project='АГС второй проект'
    const picker=page.getByRole('dialog',{name:'Проект',exact:true})
    const second=picker.getByRole('checkbox',{name:project,exact:true})
    await measure('statistics:project-choices',async()=>{
      await button(page,'Проект Все проекты').click()
      await visible(second)
      await expect(second).toBeEnabled()
    },{selector:'[role=dialog] label:has(input[type=checkbox])',text:project,contains:true})
    await second.check()
    await picker.getByRole('searchbox').press('Escape')
    await expect(button(page,'Проект '+project)).toBeVisible()
    await statisticsReady(page)
    const target = page.locator('section').filter({has:page.getByText('Контроль после последнего проведённого цикла ПСТО',{exact:true})}).last()
    const good = button(target,/^Годен\s*\d/).first()
    const count = Number((await good.innerText()).replace(/[^0-9]/g,''))
    expect(count).toBeGreaterThan(0)
    await measure('statistics:tvmt-good-drilldown',async () => {
      await good.click()
      await expect(page).toHaveURL(url=>url.pathname==='/psto')
      await visible(page.getByText('Найдено: ' + count,{exact:true})); await visible(gridRow(page))
    },{selector:'[data-psto-grid] .journal-loaded-count',text:'Найдено: ' + count})
    if (process.env.SCALE_NAVIGATION === '1') {
      await page.goBack()
      await expect(page.getByTestId('statistics-linked-metric')).toContainText('ТВМТ · Годен · стыков: ' + count)
    }
  })
})

test('measured: saved value frame and last downloaded byte',async ({page},info) => {
  await audit(page,info,async measure => {
    await page.goto('/journal'); await visible(gridRow(page))
    await search(page).fill(joint)
    for (let n=0;n<repeats;n++) {
      await button(page.locator('.journal-grid-frame'),joint).click()
      const picture=page.getByRole('dialog',{name:'Картина стыка '+joint})
      await button(picture,'Редактировать').click()
      const editor=page.getByRole('dialog',{name:'Редактирование стыка'})
      const field=editor.getByRole('textbox',{name:/изометри/i}).first()
      const next=await field.inputValue()==='AGS-ISO-000000018001'?'AGS-CHANGE-18001':'AGS-ISO-000000018001'
      await field.fill(next)
      await measure('edit:visible-native:'+n,async()=>{
        await button(editor,'Сохранить').click()
        await expect(editor).toHaveCount(0,{timeout:120000})
        if (await picture.isVisible()) await page.keyboard.press('Escape')
        await visible(page.locator('.journal-grid-frame .ag-row [col-id=isometry]').filter({hasText:next}))
      },{selector:'body:not(:has([role=dialog])) .journal-grid-frame .ag-row [col-id=isometry]',text:next})
      await button(page.locator('header'),'Показать').click()
      await button(page,'Текущая версия').click()
      const preview=page.getByRole('dialog',{name:'Предпросмотр отчёта'})
      await visible(preview.frameLocator('iframe').getByText(joint,{exact:true}))
      let file=''
      await measure('excel:download-complete:'+n,async()=>{
        file=await captureFinishedDownload(page, () => button(preview,'Скачать Excel').click())
      })
      const bytes=await readFile(file)
      const book=XLSX.read(bytes,{type:'buffer'})
      const rows=XLSX.utils.sheet_to_json<string[]>(book.Sheets[book.SheetNames[0]],{header:1})
      const dataRows = rows.filter(row=>row.some(value=>/^(?:F|ОП)\d{12}/.test(String(value))))
      expect(dataRows).toHaveLength(1)
      expect(dataRows[0]).toContain(joint)
      await button(preview,'Закрыть предпросмотр').click()
    }
  })
})

test('fresh totals: saved PVK assignment updates the line, statistics and linked joints', async ({page},info) => {
  const secondProject = 'АГС второй проект', smallLine = 'AGS-L-00003'
  const {withE2eDatabase} = await import('../database')
  const {selectStatisticsProjects} = await import('../statistics-filters')
  const [source] = await withE2eDatabase(async db => (await db.query(`select joint,id from weld_joints
    where project_title=$1 and line=$2 and joint like 'F%' and has_pvk is null order by id limit 1`,[secondProject,smallLine])).rows)
  expect(source?.id).toBeTruthy()
  await audit(page,info,async measure => {
    const pvkCount = page.getByRole('row').filter({has:page.getByRole('cell',{name:'ПВК',exact:true})}).locator('[title^="требуется"]')
    const openStatistics = async () => {
      await page.goto('/statistics')
      await button(page,'Настройки отчета').click()
      await selectStatisticsProjects(page,secondProject)
      await button(page.getByRole('main'),'ЛНК').click()
      await page.getByRole('combobox',{name:'Период отчета'}).selectOption('all')
      await statisticsReady(page)
      await visible(pvkCount)
    }
    await openStatistics()
    const before = Number(await pvkCount.innerText())
    await page.goto('/line-program'); await visible(page.locator('[data-program-grid=lines] .ag-row'))
    await button(page,'Процентные линии').click()
    await page.getByLabel('Поиск программы линий',{exact:true}).fill(smallLine)
    const summary = page.getByLabel('Итоги раздела'), missing = summary.locator('[data-section-metric=missing] [data-metric-value]')
    await visible(button(summary,'Линий 1'))
    const debt = Number(await missing.innerText())
    await button(page,'Открыть назначения линии ' + smallLine).click()
    const editor = page.getByRole('dialog',{name:'Назначения · ' + smallLine})
    await editor.getByLabel('Стыки в окне назначений').selectOption('')
    await editor.getByRole('combobox',{name:source.joint+' · ПВК',exact:true}).selectOption('да')
    await button(editor,'Проверить изменения').click()
    await measure('program:save-one-assignment',async()=>{
      await button(editor,'Сохранить назначения').click()
      await visible(editor.getByText('Назначения сохранены · стыков: 1',{exact:true}))
    })
    await button(editor,'Вернуться к просмотру').click()
    await expect(missing).toHaveText(String(debt-1),{timeout:120000})
    const [saved] = await withE2eDatabase(async db => (await db.query('select has_pvk from weld_joints where id=$1',[source.id])).rows)
    expect(saved.has_pvk).toBe('да')
    await openStatistics()
    const after = Number(await pvkCount.innerText())
    expect(after).toBe(before+1)
    await pvkCount.click()
    await visible(button(page.locator('.journal-grid-frame'),source.joint))
    await writeFile(info.outputPath('changed-totals.json'),JSON.stringify({source:source.joint,line:smallLine,debtBefore:debt,debtAfter:debt-1,pvkRequiredBefore:before,pvkRequiredAfter:after},null,2))
  })
})

test('isolated: journal search from input, RPC and first visible frame',async({page},info)=>{
  await audit(page,info,async measure=>{
    const {deserializeRpcPayload} = await import('../rpc')
    const rows: object[]=[]
    let interval: import('@playwright/test').Request[]=[]
    page.on('request',r=>{if(r.url().includes('/_serverFn/'))interval.push(r)})
    await page.goto('/journal');await visible(gridRow(page))
    for(let n=0;n<repeats;n++){
      // Returning to the unfiltered result first makes each input observable.
      if(n) {
        await search(page).fill('')
        await visible(page.getByText('Найдено: '+(process.env.E2E_DATABASE_PROFILE==='scale-500k-pilot'?'20000':'500000'),{exact:true}))
      }
      await page.waitForLoadState('networkidle')
      const query=n%2===0?joint:'F000000018002'
      interval=[]
      await measure('search:isolated:'+n,async()=>{
        await search(page).fill(query)
        await visible(button(page.locator('.journal-grid-frame'),query))
        await visible(page.getByText('Найдено: 1',{exact:true}))
      },{selector:'.journal-grid-frame[aria-busy=false] [col-id=joint] button',text:query})
      const times=await page.evaluate(()=>({input:performance.timeOrigin+performance.getEntriesByName('scale-input')[0].startTime,
        inputToFrameMs:(performance.getEntriesByName('scale-target-frame').at(-1) as PerformanceMark).detail as number}))
      const observed=[]
      for(const r of interval){
        const name=rpcName(r.url()).split('_createServerFn')[0]
        const t=r.timing()
        const payload=new URL(r.url()).searchParams.get('payload')??r.postData()
        let input:Record<string,unknown>|undefined
        if(name==='readJournalGrid'&&payload) {
          input=(deserializeRpcPayload(payload) as {data:Record<string,unknown>}).data
          expect(input.columnFilters).toMatchObject({search:query})
        }
        const fromInput=t.startTime-times.input, ended=fromInput+t.responseEnd
        observed.push({name,fromInputMs:fromInput,waitingForResponseMs:t.responseStart-t.requestStart,
          httpMs:t.responseEnd,afterResponseToFrameMs:times.inputToFrameMs-ended,request:input})
      }
      expect(observed.filter(r=>r.name==='readJournalGrid')).toHaveLength(1)
      rows.push({n,query,...times,observed})
      await writeFile(info.outputPath('search-phases.json'),JSON.stringify(rows,null,2))
    }
  })
})

test('document period recovery: operator changes the start date and narrows the range',async ({page},info)=>{
  test.skip(process.env.E2E_DATABASE_PROFILE!=='scale-500k-pilot','Bounded pilot comparison of an ordinary broad date change')
  const responses: {dates:unknown;status:number;finished?:string}[]=[]
  const capture=async(action:()=>Promise<void>)=>{
    const pending=page.waitForResponse(r=>rpcName(r.url()).startsWith('getDocumentGenerationData_'))
    await action()
    const r=await pending
    const {deserializeRpcPayload}=await import('../rpc')
    const dates=(deserializeRpcPayload(new URL(r.url()).searchParams.get('payload')??r.request().postData()!) as {data:object}).data
    const error=await r.finished()
    responses.push({dates,status:r.status(),finished:error?.message})
    await page.waitForLoadState('networkidle')
  }
  await page.goto('/documents'); await visible(page.locator('[data-document-history-grid] .ag-row'))
  await capture(()=>page.getByRole('tab',{name:'Формирование'}).click())
  const periodEnd = page.getByLabel('по',{exact:true})
  if (await periodEnd.inputValue() !== '2026-11-30') await capture(()=>periodEnd.fill('2026-11-30'))
  const snapshot=async()=>({text:(await page.locator('main').innerText()).split('\n').filter(t=>/стык|показаны первые|ошибк|не удалось|пусто|выбер|период/i.test(t)).slice(-26),
    generateEnabled:await button(page,/^Сформировать(?: \(\d+\))?$/).isEnabled(),alerts:await page.getByRole('alert').allTextContents()})
  await capture(()=>page.getByLabel('Период с',{exact:true}).fill('2026-08-04'))
  const broad=await snapshot()
  const lineOptions=page.locator('details').filter({has:page.locator('summary').filter({hasText:'Линии'})})
  await lineOptions.locator('summary').click()
  await lineOptions.getByPlaceholder('Поиск').fill(line)
  await expect(lineOptions.locator('label').filter({hasText:line}).getByRole('checkbox')).toHaveCount(1)
  await lineOptions.locator('summary').click()
  expect(responses.at(-1)?.status).toBe(200)
  expect(broad.text).toContain('Лист «Бланк»: показаны первые 3 из 17000')
  expect(broad.generateEnabled).toBe(true)
  await capture(()=>page.getByLabel('по',{exact:true}).fill('2026-08-04'))
  await visible(page.getByText(/показаны первые 3 из 1000/))
  const recovered=await snapshot()
  await writeFile(info.outputPath('period-recovery.json'),JSON.stringify({responses,broad,recovered},null,2))
})

test('complete journal workbook: all 18000 filtered welds retain the selected fields and sort order',async({page},info)=>{
  test.setTimeout(1_800_000)
  const {createHash}=await import('node:crypto')
  const {withE2eDatabase}=await import('../database')
  const {WELD_FIELDS}=await import('../../src/lib/weld-fields')
  // The journal keeps line, joint, WDI, weld date and final status visible.
  const fields=['line','joint','subtitleCode','isometry','wdi','weldDate','finalStatus']
  const expectedHeaders=['Линия','Стык','Шифр','Изометрия','WDI','Дата сварки','Итоговый статус']
  const hidden=WELD_FIELDS.filter(field=>!fields.includes(field.key)).map(field=>field.key)
  await page.addInitScript(hidden=>{
    if(location.origin==='null') return
    const name='welding-report-view:v1:weldingJournal'
    const prefs=JSON.stringify({activePreset:'custom',hiddenFieldKeys:hidden,customHiddenFieldKeys:hidden,
      collapsedSections:[],savedViews:[],closureColumnsVersion:2})
    for(const key of [name,...Object.keys(localStorage).filter(key=>key.endsWith(':'+name))]) localStorage.setItem(key,prefs)
  },hidden)
  const expected=await withE2eDatabase(async db=>(await db.query(`select subtitle_code as "Шифр",line as "Линия",joint as "Стык",isometry as "Изометрия",
    wdi::double precision as "WDI",to_char(weld_date,'DD.MM.YYYY') as "Дата сварки",final_status as "Итоговый статус"
    from weld_joints where subtitle_code=$1 order by isometry collate "C" asc, id asc`,['AGS-HEAVY'])).rows)
  expect(expected).toHaveLength(18000)
  const digest=(rows:(string|number)[][])=>createHash('sha256').update(JSON.stringify(rows)).digest('hex')
  await audit(page,info,async measure=>{
    await page.goto('/journal')
    await visible(gridRow(page))
    await search(page).fill('AGS-HEAVY')
    await visible(page.getByText('Найдено: '+expected.length,{exact:true}))
    const grid=page.locator('[data-welding-journal-grid]')
    for(const label of expectedHeaders) await visible(grid.getByRole('columnheader',{name:label,exact:true}))
    await grid.locator('.ag-header-cell[col-id=isometry]').click({button:'right'})
    await page.getByRole('menuitem',{name:'По возрастанию',exact:true}).click()
    await expect(grid.locator('.ag-row[row-index="0"] [col-id=isometry]')).toHaveText(expected[0]['Изометрия'],{timeout:120_000})
    const preview=page.getByRole('dialog',{name:'Предпросмотр отчёта'})
    const table=preview.frameLocator('iframe').locator('table')
    // The full-size workbook is verified once per fresh release clone.
    const workbookCount=process.env.E2E_DATABASE_PROFILE==='scale-500k-cold' ? 1 : repeats
    for(let n=0;n<workbookCount;n++) {
      await button(page.locator('header'),'Показать').click()
      await measure('journal-18000:preview:'+n,async()=>{
        await button(page,'Текущая версия').click()
        await table.getByText(expected[0]['Изометрия'],{exact:true}).first().waitFor({state:'visible',timeout:600_000})
        await visible(preview.getByText(/Предпросмотр ограничен первыми 2000 строками/))
      },{selector:'td',text:expected[0]['Изометрия'],frame:true})
      await expect(table.locator('tbody tr')).toHaveCount(100)
      const headers=await table.locator('thead th').allTextContents()
      expect(headers).toEqual(expectedHeaders)
      const expectedRows=expected.map(row=>headers.map(header=>row[header]??''))
      const displayed=await table.locator('tbody tr').evaluateAll(rows=>rows.map(row=>
        [...row.querySelectorAll('td')].map(cell=>cell.textContent?.trim() ?? '')))
      expect(displayed).toEqual(expectedRows.slice(0,100).map(row=>row.map(String)))
      let file=''
      await measure('journal-18000:download:'+n,async()=>{
        file=await captureFinishedDownload(page,()=>button(preview,'Скачать Excel').click(),600_000)
      })
      const bytes=await readFile(file)
      const book=XLSX.read(bytes,{type:'buffer'})
      expect(book.SheetNames).toHaveLength(1)
      const data=XLSX.utils.sheet_to_json<(string|number)[]>(book.Sheets[book.SheetNames[0]],{header:1,blankrows:false,defval:''})
      expect(data.shift()).toEqual(headers)
      expect(data).toHaveLength(expected.length)
      expect(digest(data)).toBe(digest(expectedRows))
      await writeFile(info.outputPath('full-workbook-'+n+'.xlsx'),bytes)
      await writeFile(info.outputPath('full-workbook-'+n+'.json'),JSON.stringify({
        rows:data.length,headers,first:data[0],last:data.at(-1),orderedValuesSha256:digest(data),
        fileSha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,
      }))
      await button(preview,'Закрыть предпросмотр').click()
    }
  })
})

test('published line journals: refresh 500000 welds, open one line and download its complete workbook', async ({page},info) => {
  // Publishing replaces the legacy registry in the UI. Run after matched release comparisons.
  test.skip(process.env.AUDIT_SCALE_PUBLISH_LINE_JOURNALS !== '1')
  const { withE2eDatabase } = await import('../database')
  const source = await withE2eDatabase(async db => {
    const { rows: [counts] } = await db.query(`select count(distinct (project_title,subtitle_code,line))::int lines,
      count(*)::int welds,count(*) filter(where line=$1 and joint ~ '^F91[0-9]{4}$')::int added
      from weld_joints where weld_date is not null and length(trim(line)) > 0`,[line])
    const { rows: members } = await db.query(`select j.joint,j.project_title,j.subtitle_code from weld_joints j
      join weld_joints anchor on anchor.joint=$1 and anchor.project_title=j.project_title and anchor.subtitle_code=j.subtitle_code
      and anchor.line=j.line where j.weld_date is not null and j.line=$2 order by j.joint`,[joint,line])
    return {totals:{lines:counts.lines,welds:counts.welds},added:counts.added as number,members}
  })
  expect(source.totals.welds-source.added).toBe(500000)
  expect(source.members).toHaveLength(100+source.added)
  const expected = source.members.map(row=>row.joint as string).sort()
  await audit(page,info,async measure=>{
    await page.goto('/documents')
    const grid = page.locator('[data-document-history-grid]')
    const refresh = button(page,'Обновить')
    const clock = page.locator('.line-welding-journal-refresh time')
    await visible(grid.locator('.ag-row [col-id=title] button'))
    for (let n=0;n<repeats;n++) {
      const previous = await clock.count() ? await clock.getAttribute('datetime') : null
      const selector = 'main:has(.line-welding-journal-refresh time'+(previous ? `:not([datetime="${previous}"])` : '')+') .document-grid-footer span:first-child'
      await measure('line-journals:refresh:'+n,async()=>{
        const [result] = await Promise.all([
          page.waitForResponse(response=>rpcName(response.url()).startsWith('listRemoteGeneratedDocumentHistoryGrid_'),{timeout:240_000}),
          refresh.click(),
        ])
        expect(result.ok()).toBe(true)
        await expect(refresh).toBeEnabled({timeout:240_000})
        await expect(clock).toHaveAttribute('datetime',/\S/,{timeout:240_000})
        if (previous) await expect(clock).not.toHaveAttribute('datetime',previous,{timeout:240_000})
        await expect(grid.getByText('Найдено: '+source.totals.lines,{exact:true})).toBeVisible({timeout:240_000})
      },{selector,text:'Найдено: '+source.totals.lines})
    }
    const published = await withE2eDatabase(async db=>{
      const {rows:[total]} = await db.query(`select count(*)::int lines,sum(row_count)::int welds
        from generated_documents where journal_project is not null and row_count>0`)
      expect(total).toEqual(source.totals)
      const {rows} = await db.query(`select title,row_count from generated_documents
        where journal_project=$1 and journal_subtitle=$2 and journal_line=$3`,[source.members[0].project_title,source.members[0].subtitle_code,line])
      expect(rows).toHaveLength(1)
      expect(rows[0].row_count).toBe(expected.length)
      return rows[0].title as string
    })
    await grid.getByRole('textbox',{name:'Поиск документов'}).fill(published)
    const row = await documentGridRow(page,published)
    const preview = page.getByRole('dialog',{name:'Предпросмотр документа'})
    await measure('line-journals:preview',async()=>{
      await button(grid,published).click()
      await visible(preview.frameLocator('iframe').getByText(joint,{exact:true}))
    },{selector:'td',text:joint,frame:true})
    await page.keyboard.press('Escape')
    let file = ''
    await measure('line-journals:download',async()=>{
      file = await captureFinishedDownload(page,()=>row.actions.getByTitle('Скачать Excel',{exact:true}).click())
    })
    const sheet = XLSX.read(await readFile(file),{type:'buffer'}).Sheets['Бланк']
    const rows = XLSX.utils.sheet_to_json<string[]>(sheet,{header:1,blankrows:false}).slice(1)
    expect(rows.map(row=>row[0]).sort()).toEqual(expected)
    expect(rows.every(row=>row[1]===line)).toBe(true)
    await writeFile(info.outputPath('published.json'),JSON.stringify({totals:source.totals,line,published,workbookRows:rows.length}))
  })
})

test('fixed statistics grid frames: repeat the welders and line summary tabs for 1500 ms per input',async({page},info)=>{
  const cdp=await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const cpuProfile=process.env.AUDIT_SCALE_STATISTICS_CPU==='1'
  if(cpuProfile) {
    await cdp.send('Profiler.enable')
    await cdp.send('Profiler.setSamplingInterval',{interval:500})
  }
  const counters=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(metric=>[metric.name,metric.value]))
  const fresh='main:has(button[title="Предпросмотр и печать отчёта"]:not(:disabled)) '
  const tabs=[
    {label:'Сварщики',selector:'[data-statistics-grid=welders] .ag-row[row-index="0"] [col-id=stamp]',expected:'Q900',
      target:{selector:fresh+'.min-w-0 > .text-sm.text-slate-500',text:'Сварщиков в срезе',nextTextPattern:'^1\\s?612$'}},
    {label:'Полинейная сводка',selector:'[data-statistics-grid=lines] .ag-row[row-index="0"] [col-id=line]',expected:'AGS-L-00003',
      target:{selector:fresh+'[data-statistics-grid=lines] .ag-row[row-index="0"] [col-id=line]',text:'AGS-L-00003'}},
  ]
  try {
    await page.goto('/statistics')
    await button(page,'Настройки отчета').click()
    await button(page.getByRole('main'),tabs[0].label).click()
    const period=page.getByRole('combobox',{name:'Период отчета'})
    if(await period.inputValue()!=='all') await period.selectOption('all')
    await statisticsReady(page)
    await visible(page.locator(tabs[0].selector).filter({hasText:tabs[0].expected}))
    await button(page.getByRole('main'),tabs[1].label).click()
    await statisticsReady(page)
    await visible(page.locator(tabs[1].selector).filter({hasText:tabs[1].expected}))
    await page.waitForLoadState('networkidle')
    for(let n=0;n<repeats;n++) for(const tab of tabs) {
      const control=button(page.getByRole('main'),tab.label)
      await control.click({trial:true})
      await page.evaluate(watchTarget,{target:tab.target})
      const recording=await page.evaluateHandle(selector=>{
        const entries:PerformanceEntry[]=[]
        const observer=new PerformanceObserver(list=>entries.push(...list.getEntries()))
        for(const type of ['longtask','long-animation-frame']) if(PerformanceObserver.supportedEntryTypes.includes(type)) observer.observe({type})
        const complete=new Promise<{start:number;end:number;gaps:number[];scrollBefore:number;scrollAfter:number;rowTop:number|null;rowText:string}>(resolve=>{
          document.addEventListener('pointerdown',()=>{
            const start=performance.now(),end=start+1500,scrollBefore=scrollY
            let last=start
            const gaps:number[]=[]
            const tick=()=>{
              const now=performance.now(),boundary=Math.min(now,end)
              gaps.push(boundary-last)
              last=boundary
              if(now<end) requestAnimationFrame(tick)
              else {
                const row=document.querySelector<HTMLElement>(selector)
                resolve({start,end,gaps,scrollBefore,scrollAfter:scrollY,rowTop:row?.getBoundingClientRect().top??null,
                  rowText:row?.textContent?.trim()??''})
              }
            }
            requestAnimationFrame(tick)
          },{capture:true,once:true})
        })
        return {complete,entries,observer}
      },tab.selector)
      const before=await counters()
      if(cpuProfile && n>0) await cdp.send('Profiler.start')
      await control.click({force:true})
      const result=await recording.evaluate(record=>record.complete)
      const after=await counters()
      if(cpuProfile && n>0) {
        const {profile}=await cdp.send('Profiler.stop')
        await writeFile(info.outputPath('switch-'+(tab===tabs[0]?'welders':'lines')+'-'+n+'.cpuprofile'),JSON.stringify(profile))
      }
      const events=await recording.evaluate(async(record,{start,end})=>{
        await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
        record.entries.push(...record.observer.takeRecords())
        record.observer.disconnect()
        return record.entries.filter(e=>e.startTime<end && e.startTime+e.duration>start).map(e=>{
          const entry=e.toJSON()
          return {type:e.entryType,from:e.startTime-start,duration:e.duration,
            inWindow:Math.min(end,e.startTime+e.duration)-Math.max(start,e.startTime),
            styleAndLayoutMs:entry.styleAndLayoutStart ? Math.max(0,e.startTime+e.duration-entry.styleAndLayoutStart):null,
            scripts:entry.scripts?.map((s:{duration:number;invokerType:string})=>({ms:s.duration,source:s.invokerType}))}
        })
      },{start:result.start,end:result.end})
      await recording.dispose()
      await page.waitForFunction(()=>performance.getEntriesByName('scale-target-frame').length>0,undefined,{timeout:90_000})
      const readyMs=await page.evaluate(()=>(performance.getEntriesByName('scale-target-frame')[0] as PerformanceMark).detail as number)
      await expect(page.locator(tab.selector)).toContainText(tab.expected)
      const ordered=result.gaps.slice().sort((a,b)=>a-b)
      const cpu=Object.fromEntries(['TaskDuration','ScriptDuration','LayoutDuration','RecalcStyleDuration'].map(key=>[key,(after[key]-before[key])*1000]))
      const summary={round:n,tab:tab.label,...result,readyMs,events,cpu,cpuIntervalMs:(after.Timestamp-before.Timestamp)*1000,
        p95Frame:ordered[Math.ceil(ordered.length*0.95)-1],maxFrame:ordered.at(-1),framesOver50:ordered.filter(ms=>ms>50).length}
      await appendFile(info.outputPath('fixed-statistics-frames.ndjson'),JSON.stringify(summary)+'\n')
      expect(result.end-result.start).toBe(1500)
      if(result.rowText) expect(result.rowText).toContain(tab.expected)
      expect(result.scrollAfter).toBe(result.scrollBefore)
    }
    await audit(page,info,async(_measure,probe)=>{
      for(const tab of tabs) {
        await button(page.getByRole('main'),tab.label).click()
        await statisticsReady(page)
        const row=page.locator(tab.selector)
        await expect(row).toContainText(tab.expected)
        await row.scrollIntoViewIfNeeded()
        await expect(row).toBeInViewport()
        await probe.scroll('statistics:table-wheel:'+tab.label,page.locator(tab.selector.split(' ')[0]))
      }
    })
  } finally { await cdp.detach() }
})

test('statistics timelines: latest day and manual inspection in the populated project',async({page},info)=>{
  test.skip(process.env.E2E_DATABASE_PROFILE!=='scale-500k-candidate')
  await page.setViewportSize({width:900,height:800})
  const { withE2eDatabase } = await import('../database')
  const [scope] = await withE2eDatabase(async db=>(await db.query(`select project_title,subtitle_code from weld_joints where joint=$1`,['F000000000001'])).rows)
  const params = new URLSearchParams({project:scope.project_title,subtitle:scope.subtitle_code,
    period:'custom',from:'2026-08-01',to:'2026-09-20',scale:'day'})
  const reports: { tab:string; region:string; width:number; range:number; left:number; rightmost:string; text?:string }[] = []
  await audit(page,info,async (_measure,probe)=>{
    for (const [tab,label] of [['general','Динамика сварки'],['lnk','Динамика заявок и заключений ЛНК'],
      ['psto','Динамика заявок и заключений ПСТО'],['welders','Динамика сварщика']]) {
      await page.goto(`/statistics?${params}&tab=${tab}`)
      await statisticsReady(page)
      let region = label
      if (tab==='welders') {
        const stamp = page.getByRole('button',{name:/^Подробности сварщика Q(?:900|00\d)$/}).first()
        await visible(stamp)
        const code = (await stamp.getAttribute('aria-label'))!.replace('Подробности сварщика ','')
        region = 'Динамика сварщика '+code+' по дням'
        await stamp.click()
      }
      const chart = page.getByRole('region',{name:region,exact:true})
      await visible(chart)
      await chart.scrollIntoViewIfNeeded()
      await expect.poll(()=>chart.evaluate(el=>Math.abs(el.scrollWidth-el.clientWidth-el.scrollLeft))).toBeLessThanOrEqual(1)
      const state = await chart.evaluate(el=>({width:el.clientWidth,range:el.scrollWidth-el.clientWidth,left:el.scrollLeft,
        rightmost:el.lastElementChild?.lastElementChild?.textContent?.trim() ?? '',text:el.textContent?.trim().slice(-110)}))
      expect(state.width).toBeGreaterThan(0)
      expect(state.text).toBeTruthy()
      reports.push({tab,region,...state})
      if (state.range>1) await probe.scroll('timeline:wheel:'+tab,chart,true)
      if (tab==='general') {
        await expect(chart.getByRole('button').last()).toContainText('20.09')
        // Choose an earlier day and inspect its contents without losing the reading position.
        await chart.evaluate(el=>{el.scrollLeft=0})
        const day = chart.getByRole('button').first()
        await day.click()
        await expect(day).toHaveAttribute('aria-pressed','true')
        expect(await chart.evaluate(el=>el.scrollLeft)).toBe(0)
      } else if (tab==='welders') {
        await expect(chart.getByRole('button').last()).toContainText('20.08')
      }
    }
    expect(reports.find(r=>r.tab==='general')!.range).toBeGreaterThan(100)
    expect(reports.find(r=>r.tab==='welders')!.range).toBeGreaterThan(100)
    await writeFile(info.outputPath('timeline-position.json'),JSON.stringify(reports,null,2))
  })
})

test('wide statistics cards: open full matching joints and return to the same metric',async({page},info)=>{
  const profile=process.env.E2E_DATABASE_PROFILE ?? ''
  const edition=process.env.AUDIT_SCALE_WIDE_EDITION ?? ''
  test.skip(!['candidate','previous','reference'].includes(edition) || !['scale-500k-'+edition,'scale-500k-cold'].includes(profile))
  const {createHash}=await import('node:crypto')
  const {withE2eDatabase}=await import('../database')
  const {expected,chain}=await withE2eDatabase(async db=>{
    const chain=(await db.query(`select id,joint,rk_result from weld_joints
      where line='AGS-L-00002' order by id limit 8`)).rows
    // The original was cut out. Each of the two new coil ends has one successful repair.
    const suffixes=['','R1','R1W1','R1W2','Y1','Y1R1','Y2','Y2R1']
    expect(chain.map(row=>row.joint)).toEqual(suffixes.map(suffix=>chain[0].joint+suffix))
    expect(chain.map(row=>row.rk_result)).toEqual(['ремонт','вырез','вырез','вырез','ремонт','годен','ремонт','годен'])
    const superseded=chain.filter((_,index)=>index!==5 && index!==7).map(row=>row.id as number)
    const expected=(await db.query(`select scope, count(*)::int count,
    md5(string_agg(id::text,',' order by id)) digest, min(id) first,max(id) last
    from (select j.id, 'lines' scope from weld_joints j where j.weld_date is not null and j.id<>all($1::int[])
      union all select j.id,'welders' from weld_joints j where j.weld_date is not null and j.joint like 'F%'
        and coalesce(nullif(trim(j.stamp_1_k_fact),''),nullif(trim(j.stamp_1_z_fact),'')) is not null) ids group by scope`,[superseded])).rows
    for (const row of expected) {
      const filter=row.scope==='lines' ? 'id<>all($1::int[])'
        : "joint like 'F%' and coalesce(nullif(trim(stamp_1_k_fact),''),nullif(trim(stamp_1_z_fact),'')) is not null"
      const first=await db.query(`select id,joint from weld_joints where weld_date is not null and ${filter}
        order by created_at desc nulls last,weld_date desc nulls last,line,joint limit 10`,row.scope==='lines' ? [superseded] : [])
      row.firstRows=first.rows
    }
    return {expected,chain}
  })
  await writeFile(info.outputPath('wide-chain.json'),JSON.stringify(chain))
  const tabs=[
    {label:'Сварщики',action:'Открыть стыки сварщиков в журнале',key:'welders-all',scope:'welders'},
    {label:'Полинейная сводка',action:'Открыть выполненные стыки',key:'lines-welded',scope:'lines'},
  ]
  await audit(page,info,async measure=>{
    const failedScopes:string[]=[]
    for(const tab of tabs) {
      const expectedScope=expected.find(row=>row.scope===tab.scope)!
      expect(expectedScope.count).toBeGreaterThanOrEqual(tab.scope==='lines'?499994:400000)
      for(let n=0;n<repeats;n++) {
        await page.goto('/statistics')
        await button(page,'Настройки отчета').click()
        await button(page.getByRole('main'),tab.label).click()
        if(tab.scope==='welders') {
          const period=page.getByRole('combobox',{name:'Период отчета'})
          if(await period.inputValue()!=='all') await period.selectOption('all')
        }
        await statisticsReady(page)
        const action=page.getByTitle(tab.action,{exact:true})
        const card=await action.innerText()
        await appendFile(info.outputPath('wide-statistics-entry.ndjson'),JSON.stringify({tab:tab.key,n,at:Date.now(),card,...expectedScope})+'\n')
        const requests:import('@playwright/test').Request[]=[]
        const capture=(r:import('@playwright/test').Request)=>{
          if(r.url().includes('/_serverFn/') && /^readJournalGrid(?:Blocks)?_/.test(rpcName(r.url()))) requests.push(r)
        }
        const retry=button(page,'Повторить загрузку строк')
        const failMessage='Не удалось обновить строки'
        let errorShown=false
        page.on('request',capture)
        try {
          await measure('wide-statistics:'+tab.scope+':open:'+n,async()=>{
            await action.click()
            await expect(page).toHaveURL(url=>url.pathname==='/journal',{timeout:120_000})
            await visible(gridRow(page).or(retry))
            if(await retry.isVisible()) {
              await expect(page.getByText(failMessage,{exact:false}).first()).toBeVisible()
              errorShown=true
              throw new Error(failMessage)
            }
            await expect(page.locator('[data-welding-journal-grid] .journal-loaded-count')).toHaveText('Найдено: '+expectedScope.count,{timeout:90_000})
          },{selector:'[data-welding-journal-grid]:has(.journal-grid-frame[aria-busy=false] .ag-row[row-id]) .journal-loaded-count',text:'Найдено: '+expectedScope.count})
        } catch(error) {
          if(!errorShown || edition==='candidate' || !(error instanceof Error) || error.message!==failMessage) throw error
        } finally {page.off('request',capture)}
        const checkedRequest=(requests:import('@playwright/test').Request[])=>{
          for(const request of requests) {
            const body=request.postData()
            if(!body)continue
            const {data}=deserializeRpcPayload(body) as {data:{columnFilters?:Record<string,string>;report?:string}}
            const serialized=data.columnFilters?.__rowIdList
            if(data.report!=='weldingJournal'||!serialized) continue
            const {rowIds}=JSON.parse(serialized) as {rowIds:number[]}
            const digest=createHash('md5').update(rowIds.join(',')).digest('hex')
            expect(rowIds.length).toBe(expectedScope.count)
            expect(digest).toBe(expectedScope.digest)
            expect([rowIds[0],rowIds.at(-1)]).toEqual([expectedScope.first,expectedScope.last])
            return request
          }
          throw new Error('No journal request carrying the independently checked complete selection')
        }
        const firstRequest=checkedRequest(requests)
        if(errorShown) {
          const outcome=async(request:import('@playwright/test').Request,attempt:string)=>{
            const response=await request.response()
            const finished=response?await response.finished():null
            const raw=response?await response.body():null
            const decoded=raw&&response?await deserializeRpcHttpResponse(new Response(Uint8Array.from(raw),{headers:response.headers()})):null
            const error=decoded instanceof Error?decoded:(decoded as {error?:Error;result?:{error?:Error}}|null)?.error ??
              (decoded as {result?:{error?:Error}}|null)?.result?.error
            const message=String(error?.message ?? error ?? '').replace(/\b\d+(?:,\s*\d+){3,}/g,'[IDs]').slice(0,320)
            await appendFile(info.outputPath('wide-statistics-errors.ndjson'),JSON.stringify({
              tab:tab.key,attempt,at:Date.now(),ui:await retry.isVisible()?failMessage:'строки получены',
              count:expectedScope.count,digest:expectedScope.digest,requestBytes:request.postDataBuffer()?.length,
              status:response?.status(),bodyBytes:raw?.length,transport:request.failure()?.errorText ?? finished?.message,
              rpcKeys:decoded&&typeof decoded==='object'?Object.keys(decoded):[],errorName:error?.name,message,
            })+'\n')
          }
          await outcome(firstRequest,'open')
          const [again]=await Promise.all([page.waitForRequest(r=>r.url().includes('/_serverFn/') &&
            /^readJournalGrid(?:Blocks)?_/.test(rpcName(r.url()))),retry.click()])
          checkedRequest([again])
          await (await again.response())?.finished()
          await visible(gridRow(page).or(retry))
          await outcome(again,'retry')
          failedScopes.push(tab.key)
          if(await retry.isVisible()) break
        }
        const firstCells=page.locator('.journal-grid-frame[aria-busy=false] .ag-row[row-id] [col-id=joint] button')
        await expect(firstCells.nth(9)).toBeVisible()
        const firstRows=await firstCells.evaluateAll(buttons=>buttons.map(button=>{
          const row=button.closest('.ag-row')!
          return {index:Number(row.getAttribute('row-index')),id:Number(row.getAttribute('row-id')),joint:button.textContent?.trim()}
        }).sort((a,b)=>a.index-b.index).slice(0,10).map(({id,joint})=>({id,joint})))
        expect(firstRows).toEqual(expectedScope.firstRows)
        const visibleFirstJoint=firstRows[0].joint
        if(edition==='candidate') {
          await measure('wide-statistics:'+tab.scope+':back:'+n,async()=>{
            await page.goBack()
            await expect(page).toHaveURL(url=>url.pathname==='/statistics'&&url.searchParams.get('metric')===tab.key,{timeout:120_000})
            await visible(page.getByTestId('statistics-linked-metric').filter({hasText:'стыков: '+expectedScope.count}))
            await expect(action).toHaveText(card,{useInnerText:true})
          },{selector:'[data-testid=statistics-linked-metric]',text:'стыков: '+expectedScope.count,contains:true,historyTraversal:true})
        }
        await appendFile(info.outputPath('wide-statistics-cards.ndjson'),JSON.stringify({tab:tab.key,n,card,visibleFirstJoint,...expectedScope})+'\n')
      }
    }
    expect(failedScopes,'Journal failed to render after the actual statistics-card click').toEqual([])
  })
})
