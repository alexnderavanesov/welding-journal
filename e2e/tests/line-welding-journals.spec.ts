import { expect, test, type Page } from '@playwright/test'
import * as XLSX from 'xlsx'
import { readFile } from 'node:fs/promises'
import { createDocumentTemplateFileStore, resolveDocumentTemplateStorageDirectory } from '../../src/server/document-template-files'
import { withE2eDatabase } from '../database'
import { withLineProgramFixture } from '../line-program-fixtures'
import { withLineJournalRegistry } from '../line-journal-fixture'
import { rpcName } from '../rpc'
import { documentGridRow, revealDocumentColumn } from '../document-grid'

const project = 'E2E line journal publication'
const register = '/documents?type=weldingJournal'
const ruleLabels = [/Учет только актуальных стыков/, /Учет официальных стыков/, /Учет только годных стыков/]
const fileKey = 'line-journal-fixture/journal.xlsx'
const store = createDocumentTemplateFileStore(resolveDocumentTemplateStorageDirectory())
const lineName = { version: 1, sheetName: 'Бланк', repeatRow: 2, bindings: [{ cell: 'A2', mode: 'row', field: 'joint' }], nameConfig: { parts: [{ type: 'field', field: 'line' }] } }

async function seedTemplate() {
  expect(process.env.DOCUMENT_TEMPLATE_STORAGE_PATH).toContain('welding-e2e-templates-')
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Стык'], ['']]), 'Бланк')
  const bytes = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })
  await store.set(fileKey, bytes)
  await withE2eDatabase(db => db.query(`insert into document_templates
    (id,blob_key,file_name,file_type,file_size,metadata,constructor_config)
    values ('weldingJournal',$2,'line.xlsx','xlsx',$3,'{}',$1)`, [JSON.stringify(lineName), fileKey, bytes.byteLength]))
}

async function changeRules(options: Record<string, boolean>) {
  await withE2eDatabase(db => db.query(`update document_templates set options=$1, updated_at=clock_timestamp()
    where id='weldingJournal' and blob_key='line-journal-fixture/journal.xlsx'`, [JSON.stringify({ weldingJournal: options })]))
}

async function refresh(page: Page) {
  const button = page.getByRole('button', { name: 'Обновить', exact: true })
  const completed = page.waitForResponse(response => rpcName(response.url()).startsWith('refreshLineWeldingJournals_'))
  await button.click()
  expect((await completed).ok()).toBe(true)
  await expect(button).toBeEnabled()
  await expect(page.locator('.line-welding-journal-refresh [role="alert"]')).toHaveCount(0)
}

async function measureFrames(page: Page) {
  await page.evaluate(() => {
    const monitor = { last: performance.now(), max: 0, handle: 0 }
    const frame = (time: number) => {
      monitor.max = Math.max(time-monitor.last,monitor.max)
      monitor.last = time
      monitor.handle = requestAnimationFrame(frame)
    }
    monitor.handle = requestAnimationFrame(frame)
    Object.assign(window, { journalFrameMonitor:monitor })
  })
  return () => page.evaluate(async () => {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const monitor = (window as unknown as {journalFrameMonitor:{max:number;handle:number}}).journalFrameMonitor
    cancelAnimationFrame(monitor.handle)
    return monitor.max
  })
}

function publishedRows() {
  return withE2eDatabase(async db => (await db.query(`select id,document_number,journal_line,row_count,xmin::text as version
    from generated_documents where journal_project=$1 order by journal_line`, [project])).rows)
}

test.afterEach(async ({}, info) => {
  if (info.status === 'skipped') return
  await store.delete(fileKey)
  await withE2eDatabase(async db => {
    await db.query("delete from document_templates where blob_key='line-journal-fixture/journal.xlsx'")
    await db.query('delete from generated_document_weld_joints m using generated_documents d where d.title=$1 and m.document_id=d.id', [project])
    await db.query('delete from generated_documents where journal_project=$1 or title=$1', [project])
    await db.query('delete from weld_joints where project_title=$1', [project])
  })
})

test('archive discards unavailable journals and keeps checked journals outside the search', async ({ page }) => withLineJournalRegistry(async () => {
  await seedTemplate()
  await withLineProgramFixture(async db => {
    await db.query(`insert into weld_joints (project_title,subtitle_code,line,joint,weld_date)
      values ($1,'A','PIPE-A','F1','2026-10-01'),($1,'A','PIPE-B','F2','2026-10-01')`, [project])
    await db.query(`insert into generated_documents(type,title,file_name,mime_type,row_count)
      values ('weldingJournal',$1,'old.xlsx','application/octet-stream',1)`, [project])
  })
  await page.goto(register)
  const archive = (count: number) => page.getByRole('button', { name: `Архив (${count})`, exact: true })
  await (await documentGridRow(page, project)).checkbox.check()
  await expect(archive(1)).toBeEnabled()
  await refresh(page)
  await expect(archive(0)).toBeDisabled()
  await (await documentGridRow(page, 'PIPE-A')).checkbox.check()
  await (await documentGridRow(page, 'PIPE-B')).checkbox.check()
  await expect(archive(2)).toBeEnabled()
  const search = page.getByRole('textbox', { name: 'Поиск документов' })
  await search.fill('PIPE-B')
  await expect(page.getByRole('button', {name:'PIPE-A',exact:true})).toHaveCount(0)
  await expect(archive(2)).toBeEnabled()
  // Another operator publishes the removal of B while this tab still remembers A and B.
  const peer = await page.context().newPage()
  await peer.goto(register)
  await withLineProgramFixture(db => db.query("update weld_joints set weld_date=null where project_title=$1 and line='PIPE-B'", [project]))
  await refresh(peer)
  await peer.close()
  await page.reload()
  await expect(archive(1)).toBeEnabled()
  await expect(page.getByRole('button', {name:'PIPE-A',exact:true})).toHaveCount(0)
  const pending = page.waitForEvent('download')
  await archive(1).click()
  const file = await pending
  expect(await file.failure()).toBeNull()
  const zip = XLSX.CFB.read(await readFile((await file.path())!), {type:'buffer'})
  const paths: string[] = zip.FullPaths
  expect(paths.filter(path => path.endsWith('.xlsx'))).toEqual(['Root Entry/PIPE-A.xlsx'])
  await search.fill('')
  const remaining = await documentGridRow(page, 'PIPE-A')
  await expect(remaining.checkbox).toBeChecked()
  await remaining.checkbox.uncheck()
  await expect(archive(0)).toBeDisabled()
  await page.reload()
  await expect((await documentGridRow(page, 'PIPE-A')).checkbox).not.toBeChecked()
  await expect(archive(0)).toBeDisabled()
}))

test('only the line journal distinguishes registry verification from row changes', async ({ page }) => {
  await page.goto(register)
  for (const [view, label] of [['ЖСР', 'Строка изменена'], ['Чек-лист', 'Обновлен'], ['ЗНИ', 'Обновлен'], ['ЖСР', 'Строка изменена']]) {
    await page.getByRole('button', { name: view, exact: true }).click()
    const header = await revealDocumentColumn(page, 'updatedAt')
    await expect(header).toContainText(label)
    await expect(page.getByText('Реестр проверен · МСК', { exact: true })).toHaveCount(view === 'ЖСР' ? 1 : 0)
  }
})

test('checking the registry advances its timestamp and only the changed line gets a new row timestamp', async ({ page }) => withLineJournalRegistry(async () => {
  await seedTemplate()
  await withLineProgramFixture(db => db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,weld_date)
    select $1,'JSR',line,'F1',date '2026-10-01' from unnest(array['PIPE-A','PIPE-B']) as line`, [project]))
  await page.goto(register)
  await refresh(page)
  // Use a previous day's publication to make the visible minute unambiguous in both browsers.
  await withE2eDatabase(db => db.query("update generated_documents set updated_at='2026-01-11T00:01:08Z' where journal_project=$1", [project]))
  await page.reload()
  const first = await documentGridRow(page, 'PIPE-A')
  const second = await documentGridRow(page, 'PIPE-B')
  await revealDocumentColumn(page, 'updatedAt')
  const firstStamp = first.center.locator('[col-id="updatedAt"]')
  const secondStamp = second.center.locator('[col-id="updatedAt"]')
  const oldStamp = '11.01.2026, 03:01'
  await expect(firstStamp).toHaveText(oldStamp)
  await expect(secondStamp).toHaveText(oldStamp)
  const checkedAt = page.locator('.line-welding-journal-refresh time')
  const previous = await checkedAt.getAttribute('datetime')
  expect(previous).toBeTruthy()
  await withLineProgramFixture(db => db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,weld_date)
    values($1,'JSR','PIPE-A','F2',date '2026-10-02')`, [project]))
  await refresh(page)
  await expect(checkedAt).not.toHaveAttribute('datetime', previous!)
  await expect(first.center.locator('[col-id="rowCount"]')).toHaveText('2')
  await expect(firstStamp).not.toHaveText(oldStamp)
  await expect(firstStamp).toHaveText(/\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}/)
  await expect(secondStamp).toHaveText(oldStamp)
}))

test('last update precedes a stationary refresh button at desktop and mobile widths', async ({ page }) => withLineJournalRegistry(async () => {
  const button = page.getByRole('button', {name:'Обновить',exact:true})
  const status = page.locator('.line-welding-journal-refresh [role="status"]')
  const positions = () => page.locator('[data-document-grid-toolbar]').evaluate(toolbar => {
    const button = toolbar.querySelector('.line-welding-journal-refresh button')!.getBoundingClientRect()
    const label = toolbar.querySelector('.line-welding-journal-updated')!.getBoundingClientRect()
    const input = toolbar.querySelector('input[aria-label="Поиск документов"]')!.getBoundingClientRect()
    return { x:button.x, width:button.width, sideBySide:label.right <= button.left,
      correctOrder:label.right <= button.left || label.bottom <= button.top,
      searchFollows:input.top >= button.bottom || input.left >= button.right }
  })
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:840})
    await withE2eDatabase(db => db.query("delete from app_settings where key='maintenance:line-welding-journals:updated-at'"))
    await page.goto(register)
    await expect(status).toContainText('Ещё не обновлялось')
    await page.evaluate(() => document.fonts.ready.then(() => undefined))
    if (width === 390) await expect(page.locator('[data-documents-navigation]')).toHaveCSS('position', 'relative')
    await expect.poll(positions).toMatchObject({ correctOrder:true, searchFollows:true, ...(width > 390 ? {sideBySide:true} : {}) })
    const initial = await positions()
    await refresh(page)
    await expect(status).toContainText('Реестр проверен · МСК')
    await expect(status.locator('time')).toHaveText(/\d{2}:\d{2}:\d{2}/)
    const published = (await button.boundingBox())!
    expect(published.x).toBeCloseTo(initial.x, 0)
    expect(published.width).toEqual(initial.width)
    await test.info().attach('refresh-toolbar-' + width, {
      body: await page.locator('[data-document-grid-toolbar]').screenshot(), contentType: 'image/png',
    })
    expect(await status.evaluate(element => {
      const bounds = element.closest('[data-document-grid-toolbar]')!.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(element.querySelector('time')!)
      return [...range.getClientRects()].every(rect => rect.left >= bounds.left && rect.right <= bounds.right)
    })).toBe(true)
    await withE2eDatabase(db => db.query("update app_settings set value='2026-01-11T00:01:08.000Z' where key='maintenance:line-welding-journals:updated-at'"))
    await page.reload()
    await expect(status.locator('time')).toContainText('11.01.2026')
    expect((await button.boundingBox())!.x).toBeCloseTo(initial.x, 0)
  }
}))

test('each saved rule hides and restores the same numbered line, including a rejected duplicate', async ({ page }) => withLineJournalRegistry(async () => {
  await seedTemplate()
  await withLineProgramFixture(async db => {
    await db.query(`insert into weld_joints (project_title,subtitle_code,line,joint,weld_date,revision_actuality,officiality,has_vik,vik_result,final_status)
      select $1,'JSR',line,'F1',date '2026-10-15',actual,official,'да',result,status
      from (values ('A','не актуален','официальный','годен','годен'),
        ('B','актуален','неофициальный','годен','годен'),('C','актуален','официальный',null,'ожидает заявку'),
        ('D','актуален','официальный','годен','годен'),('E','актуален','официальный','годен','годен')) t(line,actual,official,result,status)`, [project])
    await db.query(`insert into duplicate_controls(weld_joint_id,method,result)
      select id,'РК','ремонт' from weld_joints where project_title=$1 and line='D'`, [project])
    await db.query(`insert into weld_joints(project_title,line,joint,weld_date)
      values ($1,' ','NO-LINE','2026-10-15'),($1,'NO-DATE','F2',null),($1,$2,'BLANK','2026-10-15')`, [project, '\t\u00a0'])
  })
  await page.goto(register)
  const firstPeer = await page.context().newPage()
  await firstPeer.goto(register)
  await Promise.all([refresh(page), refresh(firstPeer)])
  await firstPeer.close()
  const original = await publishedRows()
  expect(original.map(row => row.journal_line)).toEqual(['A','B','C','D','E'])
  const hidden = [['A'], ['B'], ['C','D']]
  const settings = await page.context().newPage()
  const saveRule = async (label: RegExp, enabled: boolean) => {
    await settings.goto('/settings?tab=templates&group=general&template=weldingJournal')
    await settings.getByRole('checkbox', { name: label }).setChecked(enabled)
    await settings.getByRole('button', { name: 'Сохранить параметры документа' }).click()
    await expect(settings.getByText('Параметры документа сохранены.')).toBeVisible()
  }
  for (const [index, label] of ruleLabels.entries()) {
    await saveRule(label, true)
    expect((await publishedRows()).every(row => row.row_count === 1)).toBe(true)
    await refresh(page)
    const published = await publishedRows()
    expect(published.filter(row => row.row_count === 0).map(row => row.journal_line)).toEqual(hidden[index])
    for (const row of published) {
      const shown = page.locator('[data-document-history-grid]').getByRole('button', { name: row.journal_line, exact: true })
      await expect(shown).toHaveCount(row.row_count)
    }
    await saveRule(label, false)
    await refresh(page)
    const restored = await publishedRows()
    expect(restored.map(({ version, ...row }) => row)).toEqual(original.map(({ version, ...row }) => row))
  }
  await settings.close()
  const before = await publishedRows()
  const secondWindow = await page.context().newPage()
  await secondWindow.goto(register)
  await Promise.all([refresh(page), refresh(secondWindow)])
  expect(await publishedRows()).toEqual(before)
  await secondWindow.close()
}))

test('identical line names keep separate numbers and members across projects and subtitles', async ({ page }) => withLineJournalRegistry(async () => {
  await seedTemplate()
  const other = project + ' adjacent'
  try {
    await withLineProgramFixture(db => db.query(`insert into weld_joints (project_title,subtitle_code,line,joint,weld_date)
      values ($1,'A','PIPE','F1','2026-10-01'),($1,'a',' pipe ','F2','2026-10-01'),
      ($1,'B','PIPE','F3','2026-10-01'),($2,'A','PIPE','F4','2026-10-01')`, [project, other]))
    await page.goto(register)
    await refresh(page)
    const readDocuments = () => withE2eDatabase(async db => (await db.query(`select id, document_number, journal_project, journal_subtitle
      from generated_documents where journal_project=any($1::text[]) order by journal_project,journal_subtitle`, [[project, other]])).rows)
    const documents = await readDocuments()
    expect(documents).toHaveLength(3)
    expect(new Set(documents.map(doc => doc.document_number)).size).toBe(3)
    const { loadRemoteGeneratedDocumentRows } = await import('../../src/server/generated-documents')
    const members = []
    for (const doc of documents) {
      const rows = await loadRemoteGeneratedDocumentRows(doc.id)
      members.push(rows.map(row => row.joint).sort())
    }
    expect(members).toEqual([['F1', 'F2'], ['F3'], ['F4']])
    await refresh(page)
    expect(await readDocuments()).toEqual(documents)
  } finally {
    await withLineProgramFixture(db => db.query('delete from weld_joints where project_title=$1', [other]))
  }
}))

test('scheduled refresh reuses saved numbers and applies changed name fields from the current repeat', async ({ page }) => withLineJournalRegistry(async () => {
  await seedTemplate()
  const dates = ['2026-10-01', '2026-10-02']
  await withLineProgramFixture(async db => {
    await db.query(`insert into weld_joints (project_title,subtitle_code,line,joint,weld_date,isometry,psto_required,psto_request)
      select $1,'JSR','SCHEDULE',joint,weld_date,iso,'да','PRIMARY' from
      unnest(array['F1','F2'], $2::date[],array['ISO2','ISO10']) as seed(joint,weld_date,iso)`,[project,dates])
    await db.query(`insert into psto_repeat_cycles(weld_joint_id,sequence,psto_request,psto_request_date)
      select id,2,'REPEAT','2026-10-05' from weld_joints where project_title=$1`,[project])
  })
  await page.goto(register)
  await refresh(page)
  const [original] = await publishedRows()
  const fields = ['isometry','pstoRequest','__periodFrom','__periodTo','__documentNumber']
  const parts = fields.flatMap((field,i) => [...(i ? [{type:'text',text:' / '}] : []), {type:'field',field}])
  await withE2eDatabase(db => db.query(`update document_templates set constructor_config=$1 where id='weldingJournal'`,
    [JSON.stringify({...lineName,nameConfig:{parts}})]))
  const { sql } = await import('drizzle-orm')
  const { requireDb } = await import('../../src/db')
  const { E2E_DATABASE_NAME } = await import('../database')
  const actual = await requireDb().execute(sql`select current_database() as name`)
  expect(actual.rows[0].name).toBe(E2E_DATABASE_NAME)
  const { refreshScheduledLineWeldingJournals } = await import('../../src/server/line-welding-journals')
  await refreshScheduledLineWeldingJournals()
  await page.reload()
  const title = 'ISO2, ISO10 REPEAT 01.10.26 02.10.26 ' + original.document_number
  await expect(page.getByRole('button',{name:title,exact:true})).toBeVisible()
  expect((await publishedRows())[0]).toMatchObject({id:original.id,document_number:original.document_number})
  // After resetting the cursor, a new line must skip both active and dormant numbered documents.
  await withE2eDatabase(db=>db.query("update app_settings set value='1' where key='generated-document-next-number:weldingJournal'"))
  await withLineProgramFixture(db=>db.query(`update weld_joints set line='NEW-NUMBER' where project_title=$1`,[project]))
  await refresh(page)
  const [fresh,hidden] = await publishedRows()
  expect(hidden).toMatchObject({id:original.id,row_count:0,document_number:original.document_number})
  expect(fresh.document_number).not.toBe(hidden.document_number)
}))

test('operator refresh, search and opening one line at 200000 welds with document links', async ({ page }) => withLineJournalRegistry(async () => {
  test.skip(process.env.E2E_DOCUMENT_GENERATION_SCALE !== '1', 'Dedicated local load fixture')
  test.setTimeout(300_000)
  await seedTemplate()
  await withLineProgramFixture(async db => {
    await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,officiality,revision_actuality,has_vik,vik_result,final_status,wdi,isometry)
      select $1,'AREA-'||(n%10),'PIPE-'||lpad((n%2000)::text,4,'0'),'F'||((n-1)/2000+1),date '2026-10-01'+(n/2000)%30,
        case when n%33=0 then 'неофициальный' else 'официальный' end,case when n%41=0 then 'не актуален' else 'актуален' end,
        'да',case when n%11<>0 then 'годен' end,case when n%11<>0 then 'годен' else 'ожидает заявку' end,2,'ISO-'||(n%2000)
      from generate_series(1,200000) n`, [project])
    await db.query(`with docs as (
      insert into generated_documents(type,title,file_name,mime_type,document_number,row_count)
      select 'system:lnkConclusionVik',$1,'lnk.xlsx','application/octet-stream',n,5 from generate_series(0,39999) n
      returning id,document_number
    ) insert into generated_document_weld_joints(document_id,weld_joint_id)
      select d.id,j.id from (select id,(row_number() over(order by id)-1)/5 as batch from weld_joints where project_title=$1) j
      join docs d on d.document_number=j.batch`, [project])
    for (const table of ['weld_joints','generated_documents','generated_document_weld_joints']) await db.query('analyze '+table)
  })
  await page.goto(register)
  const search = page.getByRole('textbox', { name: 'Поиск документов' })
  await search.fill('PIPE-0001')
  const stopMeasuringFrames = await measureFrames(page)
  let start = performance.now()
  await refresh(page)
  const line = page.getByRole('button', { name: 'PIPE-0001', exact: true })
  await expect(line).toBeVisible()
  const firstMs = performance.now() - start
  const repeated: number[] = []
  const actions: string[] = []
  page.on('request', request => { const name = rpcName(request.url()); if (name) actions.push(name) })
  const checkRegistry = async () => {
    const firstRequest = actions.length
    const checkedAt = page.locator('.line-welding-journal-refresh time')
    const previous = await checkedAt.getAttribute('datetime')
    expect(previous).toBeTruthy()
    const [read] = await Promise.all([
      page.waitForResponse(response => rpcName(response.url()).startsWith('listRemoteGeneratedDocumentHistoryGrid_')),
      refresh(page),
    ])
    expect(read.ok()).toBe(true)
    await expect(checkedAt).not.toHaveAttribute('datetime', previous!)
    expect(actions.slice(firstRequest).map(name => name.split('_')[0])).toEqual(['refreshLineWeldingJournals', 'listRemoteGeneratedDocumentHistoryGrid'])
  }
  const lineCount = page.locator('[data-document-history-grid] .ag-row [col-id="rowCount"]')
  await expect(lineCount).toHaveText('100')
  for (let i=0; i<3; i++) {
    start = performance.now()
    await checkRegistry()
    await expect(line).toBeVisible()
    repeated.push(performance.now()-start)
  }
  expect(await withE2eDatabase(async db => (await db.query(`select count(*)::int as n,sum(row_count)::int as welds from generated_documents where journal_project=$1`, [project])).rows[0])).toEqual({ n: 2000, welds: 200000 })
  start = performance.now()
  await search.fill('PIPE-0999')
  const target = page.getByRole('button', { name: 'PIPE-0999', exact: true })
  await expect(target).toBeVisible()
  const searchMs = performance.now()-start
  await withLineProgramFixture(db => db.query(`update weld_joints set line='PIPE-0001',subtitle_code='AREA-1'
    where project_title=$1 and line='PIPE-0999' and joint='F1'`, [project]))
  start = performance.now()
  await checkRegistry()
  await expect(lineCount).toHaveText('99')
  const moveMs = performance.now()-start
  const [doc] = (await publishedRows()).filter(row => row.journal_line==='PIPE-0999')
  expect(doc.row_count).toBe(99)
  await changeRules({ goodOnly: true, actualOnly: true, officialOnly: true })
  const expected = await withE2eDatabase(async db => (await db.query(`select count(*)::int as n from weld_joints where project_title=$1 and line='PIPE-0999'
    and revision_actuality='актуален' and officiality='официальный' and final_status='годен'`, [project])).rows[0].n)
  start = performance.now()
  await checkRegistry()
  await expect(lineCount).toHaveText(String(expected))
  const filtersMs = performance.now()-start
  expect((await publishedRows()).find(row=>row.id===doc.id)?.row_count).toBe(expected)
  const openingMs: number[] = []
  for (let i=0; i<5; i++) {
    await target.evaluate(element => {
      element.addEventListener('click', () => {
        const began = performance.now()
        const frame = () => {
          const preview = document.querySelector<HTMLIFrameElement>('[role="dialog"] iframe')
          if (preview?.contentDocument?.querySelector('[data-document-preview-page]')?.textContent?.includes('Стык')) {
            Object.assign(window, { journalOpenElapsed: performance.now()-began })
          } else requestAnimationFrame(frame)
        }
        Object.assign(window, { journalOpenElapsed: 0 })
        requestAnimationFrame(frame)
      }, { once: true })
    })
    await target.click()
    const preview = page.getByRole('dialog', { name:'Предпросмотр документа' })
    await expect(preview.getByRole('button', { name: 'Скачать Excel' })).toBeEnabled()
    await expect(preview.frameLocator('iframe').getByText('Стык', { exact:true }).first()).toBeVisible()
    const visible = await page.waitForFunction(() => (window as unknown as {journalOpenElapsed:number}).journalOpenElapsed)
    openingMs.push(await visible.jsonValue())
    await preview.getByRole('button', { name:'Закрыть предпросмотр' }).click()
  }
  const maxFrameMs = await stopMeasuringFrames()
  console.log('JSR-SCALE', JSON.stringify({ welds:200000, documents:40000, links:200000, firstMs,repeated,searchMs,moveMs,filtersMs, openingMs, maxFrameMs, actions }))
  const selectedLine = await documentGridRow(page, 'PIPE-0999')
  await selectedLine.checkbox.check()
  const archive = page.getByRole('button', {name:'Архив (1)',exact:true})
  await expect(archive).toBeEnabled()
  const selectedAt = actions.length
  start = performance.now()
  await checkRegistry()
  await expect(archive).toBeEnabled()
  await expect(selectedLine.checkbox).toBeChecked()
  const selectedRefreshMs = performance.now() - start
  console.log('JSR-CHECKED-REFRESH', JSON.stringify({selectedRefreshMs, requests:actions.slice(selectedAt)}))
  await selectedLine.checkbox.uncheck()
  const { getWeldJointById, listGeneratedDocumentColumnFilterOptions, normalizeWeldColumnFilterOptionsRequest } = await import('../../src/server/weld-read')
  const { asE2eOwner } = await import('../with-owner-access')
  const selectedWeld = await withE2eDatabase(async db => (await db.query(`select id from weld_joints where project_title=$1 and line='PIPE-0999'
    and revision_actuality='актуален' and officiality='официальный' and final_status='годен' limit 1`, [project])).rows[0].id)
  const openWeld = asE2eOwner(getWeldJointById,'welding.view')
  start = performance.now()
  expect(await openWeld({data:{id:selectedWeld}})).toMatchObject({jsrDocument:'PIPE-0999',jsrDocumentId:doc.id})
  const cardReadMs = performance.now()-start
  start = performance.now()
  const options = await listGeneratedDocumentColumnFilterOptions(normalizeWeldColumnFilterOptionsRequest({
    fieldKey:'jsrDocument',report:'weldingJournal', columnFilters:{projectTitle:'='+project},
  }), 'weldingJournal')
  expect(options.find(option=>option.value==='PIPE-0999')?.count).toBe(expected)
  expect(options.reduce((sum,item)=>sum+item.count,0)).toBe(200000)
  console.log('JSR-CARD-AND-FILTER',JSON.stringify({cardReadMs,filterMs:performance.now()-start}))
  await withLineProgramFixture(db => db.query(`update weld_joints set joint=line||'-'||joint,line='PIPE-WIDE',subtitle_code='AREA-WIDE'
    where project_title=$1 and line between 'PIPE-0100' and 'PIPE-0269'`, [project]))
  await changeRules({})
  await refresh(page)
  await search.fill('PIPE-WIDE')
  const wide = page.getByRole('button', { name: 'PIPE-WIDE', exact: true })
  await expect(wide).toBeVisible()
  const finishWideFrames = await measureFrames(page)
  const pending = page.waitForEvent('download')
  start = performance.now()
  await page.getByTitle('Скачать Excel', { exact: true }).click()
  const download = await pending
  const path = await download.path()
  const wideMs = performance.now()-start
  const wideFrameMs = await finishWideFrames()
  expect(await download.failure()).toBeNull()
  const sheet = XLSX.read(await readFile(path!), {type:'buffer'}).Sheets['Бланк']
  const values = XLSX.utils.sheet_to_json<string[]>(sheet,{header:1}).slice(1).map(row=>row[0])
  expect(values).toHaveLength(17000)
  expect(new Set(values).size).toBe(17000)
  expect(values).toContain('PIPE-0100-F1')
  expect(values).toContain('PIPE-0269-F100')
  console.log('JSR-WIDE', JSON.stringify({ rows:values.length, downloadMs:wideMs, maxFrameMs:wideFrameMs }))

}))
