import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { appendFile, readFile, writeFile } from 'node:fs/promises'
import { appendFileSync } from 'node:fs'
import * as XLSX from 'xlsx'
import { audit, captureFinishedDownload, type Target } from '../system-scale-browser-probe'
import { deserializeRpcPayload, rpcName } from '../rpc'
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
    const {data}=deserializeRpcPayload(raw) as {data:{tab:string;from:string;to:string;unit:string}}
    const id=++sequence
    requests.set(request,id)
    record({event:'start',id,tab:data.tab,from:data.from,to:data.to,unit:data.unit})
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

test('warm preparation: journal is ready before the comparison',async ({page})=>{
  test.skip(!['scale-500k-candidate','scale-500k-previous','scale-500k-reference'].includes(process.env.E2E_DATABASE_PROFILE ?? ''))
  await page.goto('/journal',{waitUntil:'commit'})
  await visible(gridRow(page))
  await expect(page.getByText('Найдено: 500000',{exact:true})).toBeVisible()
})

test('large selection: complete totals and two restored operator selections in the candidate',async ({page},info)=>{
  const total=process.env.E2E_DATABASE_PROFILE==='scale-500k-pilot' ? 20000 : 500000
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
    await expect(one).not.toBeChecked()
    await visible(physicalTotal(physical-1))
    await report('both selections restored')
  })
})

test('direct statistics: default calendar period through a fresh document',async ({page},info)=>{
  const label='Сварено за период'
  const emptyMonth=/^0([,.]0+)?$/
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
    for (let n = 0; n < repeats; n++) for (const [path, target] of routes) {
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

test('registries: line program, assignments and grouped joints', async ({ page }, info) => {
  await audit(page, info, async (measure, probe) => {
    await page.goto('/line-program')
    const lines = page.locator('[data-program-grid=lines]')
    await visible(lines.locator('.ag-row'))
    for (let n = 0; n < repeats; n++) for (const tab of ['100%-ные линии','Процентные линии','Опоры','Все линии']) {
      const target=tab==='Опоры' ? supportButton : tab==='Процентные линии'
        ? '[data-program-grid=lines] .ag-row button[aria-label="Расчёт линии AGS-L-00003"]' : undefined
      await measure('program:' + tab + ':' + n, async () => {
        await button(page,tab).click()
        const view = lines
        await visible(view.locator('.ag-row [col-id=line] button'))
        if (tab === 'Опоры') await visible(view.getByRole('columnheader',{name:/УЗК · зачтено/}))
        if (tab !== 'Опоры') await visible(view.getByRole('columnheader',{name:/РК\/УЗК · зачтено/}))
        if (target) await visible(page.locator(target))
      },target ? {selector:target}:undefined)
    }
    await page.getByLabel('Поиск программы линий', { exact: true }).fill('AGS-HEAVY-4000-A')
    await measure('program:stamp-breakdown', async () => { await button(page,'Расчёт линии AGS-HEAVY-4000-A').click(); await visible(page.locator('[data-program-grid=stamps] .ag-row')) })
    await measure('program:nested-joints', async () => { await button(page, 'Клеймо Q000').click(); await visible(page.locator('[data-program-grid=joints] .ag-row')) })
    await probe.scroll('program:joints-wheel', page.locator('[data-program-grid=joints]'))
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
  await audit(page, info, async measure => {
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
    for (let n = 0; n < repeats; n++) {
      for (const label of [...tabs.filter(label => label !== 'ЖСР'),'ЖСР']) {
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
    await measure('account:permissions', async () => { await button(page,'Посмотреть права').first().click(); await visible(page.getByRole('dialog')) })
    await page.goto('/activity')
    await measure('activity:details', async () => { await button(page.getByRole('grid',{name:'Журнал действий'}),'Подробности').first().click(); await visible(page.getByRole('dialog')) })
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
  await audit(page,info,async measure => {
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
      for (const tab of ['Размеры','Обозначения','Текст']) {
        await measure('scheme:' + tab + ':' + n,async () => { const target = drawing.getByRole('tab',{name:new RegExp('^'+tab)}); await target.click(); await expect(target).toHaveAttribute('aria-selected','true') })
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
        const url = page.url(), prompt = page.waitForEvent('dialog').then(d => d.dismiss())
        await page.evaluate(() => history.back()); await prompt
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

    // One new document per complete run. Each release clone starts with the same four distinct free joints.
    const { withE2eDatabase } = await import('../database')
    const [free] = await withE2eDatabase(async db => (await db.query(`select j.joint,j.weld_date::text as day from weld_joints j
      where j.line=$1 and j.joint in ('F000000018003','F000000018004','F000000018005','F000000018006')
      and not exists(select 1 from generated_document_weld_joints r join generated_documents d on d.id=r.document_id where d.type='checklist' and r.weld_joint_id=j.id)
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
    await find.fill(formed)
    await expect(grid.getByText('Найдено: 1', { exact: true })).toBeVisible()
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
    const { selectStatisticsProjects } = await import('../statistics-filters')
    await selectStatisticsProjects(page,'АГС второй проект')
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
