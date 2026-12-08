import {
  expect,
  test,
  type BrowserContext,
  type CDPSession,
  type Locator,
  type Page,
  type Request,
} from '@playwright/test'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { hashPassword } from 'better-auth/crypto'
import * as XLSX from 'xlsx'
import { ACCESS_PROFILES } from '../../src/lib/access-permissions'
import { getReportImportTemplateFields } from '../../src/lib/report-import-template'
import { withE2eDatabase } from '../database'
import { editJournalJoint, revealJournalColumn } from '../journal-grid'
import { rpcName } from '../rpc'
import { watchTarget, type Target } from '../system-scale-browser-probe'

import { captureJournalHeap, inspectJournalCache, inspectPublishedDispatcher } from '../system-scale-browser-memory'

const profile = process.env.E2E_DATABASE_PROFILE ?? ''
const matched = /^scale-500k-mixed-(candidate|previous|reference)$/.test(profile)
test.skip(
  profile !== 'scale-500k-mixed' && profile !== 'scale-500k-mixed-memory-previous' && !matched,
  'Requires its own populated clone',
)
test.setTimeout(1_200_000)
test.use({ trace: 'off', video: 'off', actionTimeout: 75_000 })

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const project = 'АГС масшт. импорт'
const joint = 'F000000018001'
type Prepared = { action: Locator; visible: Locator; target: Target; check: () => Promise<void> }
type Observation = {
  mode: string
  round: number
  role: string
  start: number
  end: number
  paintMs: number
  maxFrameMs: number | null
  p95FrameMs?: number
  frames?: number
  framesOver50Ms?: number
}
type RequestWindow = { start: number; end: number }
type Lookup = RequestWindow & { kind: string; round: number; paintMs: number }

const workItems = Array.from({ length: 6 }, (_, i) => ({
  joint: 'F' + String(18001 + i * 1000).padStart(12, '0'),
  lnk: 'AGS-VIK-' + (201001 + i * 100),
  psto: 'AGS-PSTOR-' + (21001 + i * 100),
}))

async function journalEdit(
  page: Page,
  jointName: string,
  value: string,
  inline = false,
  openingMs?: number[],
): Promise<Prepared> {
  const search = page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' })
  if ((await search.inputValue()) !== jointName) await search.fill(jointName)
  await expect(button(page.locator('.journal-grid-frame'), jointName)).toBeVisible({ timeout: 75000 })
  await revealJournalColumn(page, 'isometry')
  const cell = page.locator('.journal-grid-frame .ag-row [col-id=isometry]').first()
  await cell.evaluate((element) => element.scrollIntoView({ block: 'nearest', inline: 'center' }))
  const editor = inline
    ? page.getByTestId('journal-inline-editor')
    : page.getByRole('dialog', { name: 'Редактирование стыка' })
  if (openingMs)
    await page.evaluate(watchTarget, {
      target: {
        selector: inline
          ? '[data-testid=journal-inline-editor] input'
          : '[role=dialog][aria-label="Редактирование стыка"] h2',
      },
    })
  if (inline) await cell.dblclick()
  else await editJournalJoint(page, jointName)
  if (openingMs) {
    await page.waitForFunction(() => performance.getEntriesByName('scale-target-frame').length > 0)
    openingMs.push(
      await page.evaluate(() => (performance.getEntriesByName('scale-target-frame')[0] as PerformanceMark).detail),
    )
  }
  await editor.getByLabel('Изометрия', { exact: true }).fill(value)
  const selector = 'body:not(:has([role=dialog])) .journal-grid-frame .ag-row [col-id=isometry]'
  return {
    action: button(editor, 'Сохранить'),
    visible: page.locator(selector).filter({ hasText: value }).first(),
    target: { selector, text: value },
    check: async () => {
      const result = await withE2eDatabase((db) =>
        db.query('select isometry from weld_joints where joint=$1', [jointName]),
      )
      expect(result.rows).toEqual([{ isometry: value }])
    },
  }
}

async function selectWorkflowDocument(
  page: Page,
  prefix: string,
  size: number,
  measured?: { kind: string; round: number; out: Lookup[] },
) {
  const pane = page.getByRole('tabpanel', { name: 'Документы', exact: true })
  const search = pane.getByPlaceholder('Поиск документов')
  if ((await search.inputValue()) !== prefix) {
    if (measured)
      await page.evaluate(watchTarget, {
        target: { selector: '[role=tabpanel] aside button', text: prefix, contains: true },
      })
    await search.fill(prefix)
    const result = pane.getByRole('complementary').getByRole('button').filter({ hasText: prefix }).first()
    await expect(result).toBeVisible({ timeout: 75000 })
    if (measured) {
      await page.waitForFunction(() => performance.getEntriesByName('scale-target-frame').length > 0)
      const timing = await page.evaluate(() => {
        const mark = performance.getEntriesByName('scale-target-frame')[0] as PerformanceMark
        const end = performance.timeOrigin + mark.startTime
        return { start: end - mark.detail, end, paintMs: Number(mark.detail) }
      })
      measured.out.push({ kind: measured.kind, round: measured.round, ...timing })
    }
    await result.click()
  }
  await expect(pane.getByRole('heading', { name: new RegExp(prefix) })).toBeVisible({ timeout: 30000 })
  await expect(pane.getByText(new RegExp('Стыков: ' + size + '$'))).toBeVisible({ timeout: 30000 })
  return pane
}

async function rename(
  page: Page,
  kind: 'lnk' | 'psto',
  prefix: string,
  value: string,
  round: number,
  lookups: Lookup[],
): Promise<Prepared> {
  const size = kind === 'lnk' ? 2 : 20
  const pane = await selectWorkflowDocument(page, prefix, size, { kind, round, out: lookups })
  const edit = button(pane, 'Редактировать')
  if (await edit.isVisible()) await edit.click()
  await pane.getByLabel('Название документа', { exact: true }).fill(value)
  await button(pane, 'Сохранить изменения документа').click()
  const confirm = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Сохранить изменения документа', exact: true }) })
  return {
    action: button(confirm, 'Сохранить изменения'),
    visible: pane.getByRole('heading', { name: value, exact: true }),
    target: { selector: '[role=tabpanel] h2,[role=tabpanel] h3,[role=tabpanel] h4', text: value },
    check: async () => {
      const rows = await withE2eDatabase((db) =>
        db.query(
          `select d.row_count,count(r.weld_joint_id)::int as members,
        count(*) filter(where ${kind === 'lnk' ? 'w.vik_conclusion' : 'w.psto_request'}=$1)::int as matching
        from generated_documents d join generated_document_weld_joints r on r.document_id=d.id
        join weld_joints w on w.id=r.weld_joint_id where d.type=$2 and d.title=$1 group by d.id`,
          [value, kind === 'lnk' ? 'system:lnkConclusionVik' : 'system:pstoRequest'],
        ),
      )
      expect(rows.rows, prefix).toEqual([{ row_count: size, members: size, matching: size }])
    },
  }
}

async function schemeEdit(page: Page, value: number): Promise<Prepared> {
  const drawing = page.getByRole('dialog', { name: 'Схема линии AGS-L-00001' })
  await drawing
    .getByRole('button', { name: /^Изменить размер / })
    .first()
    .click()
  await drawing.getByLabel('Расстояние, мм', { exact: true }).fill(String(value))
  await button(drawing, 'Применить размер').click()
  // The disabled save button and the re-enabled refresh together indicate publication.
  const ready = button(drawing, 'Обновить состояния')
  return {
    action: drawing.getByRole('button', { name: /^Сохранить/ }),
    visible: ready.and(page.locator(':enabled')),
    target: {
      selector: '.line-scheme-dialog:not(:has([aria-label="Обновить состояния"]:disabled)) button:disabled',
      text: 'Сохранить',
    },
    check: async () => {
      await expect(drawing.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
      expect(
        (
          await withE2eDatabase((db) =>
            db.query('select count(*)::int n from line_scheme_dimensions where distance_mm=$1', [value]),
          )
        ).rows[0].n,
      ).toBe(1)
    },
  }
}

async function prepareImport(page: Page, prefix: number): Promise<Prepared> {
  await button(page, 'Импорт').click()
  const dialog = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Импорт данных', exact: true }) })
  const fields = getReportImportTemplateFields('weldingJournal')
  const rows = Array.from({ length: 5 }, (_, i) => {
    const row: Record<string, string | number> = {
      projectTitle: project,
      subtitleCode: 'ИМП',
      line: 'АУД-01',
      joint: 'F' + (prefix + i),
      category: 'II',
      groupName: 'Б(а)',
      weldControlPercent: 0,
      weldingMethod: 'РД',
      connectionType: 'С17',
      materialGroup: 'М01',
      d1: 108,
      d2: 108,
      t1: 4,
      t2: 4,
    }
    return fields.map((f) => row[f.key] ?? '')
  })
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([fields.map((f) => f.label), ...rows]), 'Стыки')
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'обычный-импорт.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }),
  })
  const action = dialog.getByRole('button', { name: /Импортировать 5 строк/ })
  await expect(action).toBeEnabled({ timeout: 30000 })
  const selector = 'body:not(:has([role=dialog])) [role=status]'
  const message = 'Добавлено 5, пропущено служебных строк: 0'
  return {
    action,
    visible: page.locator(selector).filter({ hasText: message }),
    target: { selector, text: message, contains: true },
    check: async () => {
      expect(
        (
          await withE2eDatabase((db) =>
            db.query('select count(*)::int n from weld_joints where project_title=$1 and joint=any($2::text[])', [
              project,
              Array.from({ length: 5 }, (_, i) => 'F' + (prefix + i)),
            ]),
          )
        ).rows[0].n,
      ).toBe(5)
    },
  }
}

// A fresh broad count follows a one-row query, so an old count of 8,000
// can never satisfy the next measurement. Confirm a matching visible row too.
async function synchronizedBroadFilters(pages: Page[], importBase: number, rounds: number) {
  const reports = ['journal', 'lnk', 'psto']
  for (const [i, report] of reports.entries()) {
    await pages[i].goto('/' + report)
    await expect(pages[i].locator('.journal-grid-frame .ag-row[row-id]').first()).toBeVisible({ timeout: 75000 })
  }
  await pages[3].goto('/documents')
  await button(pages[3], 'Чек-лист').click()
  const grid = pages[3].locator('[data-document-history-grid]')
  const textboxes = reports.map((_, i) => pages[i].getByRole('searchbox', { name: 'Быстрый поиск по отчету' }))
  textboxes.push(grid.getByRole('textbox', { name: 'Поиск документов' }))
  const events = []
  for (let round = 0; round < rounds; round++) {
    const prefix = 'F0000000' + (round + 1)
    const baselineJoint = 'F000000090001'
    const expected = await withE2eDatabase(
      async (db) =>
        (await db.query('select count(*)::int as n from weld_joints where joint like $1', [prefix + '%'])).rows[0].n,
    )
    expect(expected).toBe(8000)
    const checklist = 'AGS-CL-' + (480001 + round)
    await Promise.all(
      reports.map(async (_, i) => {
        await textboxes[i].fill(baselineJoint)
        await expect(pages[i].locator('.journal-loaded-count')).toHaveText('Найдено: 1', { timeout: 75000 })
        await expect(button(pages[i].locator('.journal-grid-frame'), baselineJoint)).toBeVisible()
      }),
    )
    const upload = await prepareImport(pages[4], importBase + 5 * round)
    await upload.action.click({ trial: true })
    const targets = reports.map(() => ({ selector: '.journal-loaded-count', text: 'Найдено: ' + expected }))
    targets.push({ selector: '[data-document-history-grid] .ag-row [col-id=title] button', text: checklist })
    await Promise.all(
      textboxes.map(async (input, i) => {
        await input.focus()
        await pages[i].evaluate(watchTarget, { target: targets[i] })
      }),
    )
    const reads = textboxes.map(async (input, i) => {
      await input.fill(i === 3 ? checklist : prefix)
      await pages[i].waitForFunction(() => performance.getEntriesByName('scale-target-frame').length > 0, undefined, {
        timeout: 75000,
      })
      const timing = await pages[i].evaluate(() => {
        const mark = performance.getEntriesByName('scale-target-frame')[0] as PerformanceMark
        const end = performance.timeOrigin + mark.startTime
        return { start: end - mark.detail, end, paintMs: Number(mark.detail) }
      })
      if (i < reports.length) {
        const row = pages[i].locator('.journal-grid-frame .ag-row [col-id=joint] button').first()
        await expect(row).toHaveText(new RegExp('^' + prefix))
      } else {
        await expect(grid.locator('.document-grid-footer span').first()).toHaveText('Найдено: 1')
      }
      return {
        round,
        role: reports[i] ?? 'documents',
        prefix: i === 3 ? checklist : prefix,
        expected: i === 3 ? 1 : expected,
        ...timing,
      }
    })
    const write = observe(pages[4], upload).then((timing) => ({
      round,
      role: 'import',
      prefix: String(importBase + 5 * round),
      expected: 5,
      ...timing,
    }))
    const wave = await Promise.all([...reads, write])
    expect(Math.max(...wave.map((e) => e.start))).toBeLessThan(Math.min(...wave.map((e) => e.end)))
    events.push(...wave)
  }
  return events
}

function simultaneousConfirmation(operators: number) {
  let arrived = 0
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  return () => {
    if (++arrived === operators) release()
    return ready
  }
}

async function observe(page: Page, prepared: Prepared, journalPhases = false, armed?: () => Promise<void>) {
  const requests: Array<RequestWindow & { name: string; pending?: boolean }> = []
  const pending = new Map<Request, { name: string; start: number }>()
  const started = (request: Request) => {
    const name = rpcName(request.url())
    if (name) pending.set(request, { name, start: Date.now() })
  }
  const finished = (request: Request) => {
    pending.delete(request)
    const name = rpcName(request.url())
    const time = request.timing()
    if (name && time.requestStart >= 0 && time.responseEnd >= 0)
      requests.push({
        name,
        start: time.startTime + time.requestStart,
        end: time.startTime + time.responseEnd,
      })
  }
  const trace = journalPhases
    ? await page.evaluateHandle(() => {
        const entries: PerformanceEntry[] = []
        const observer = new PerformanceObserver((list) => entries.push(...list.getEntries()))
        const types = ['longtask', 'long-animation-frame'].filter((type) =>
          PerformanceObserver.supportedEntryTypes.includes(type),
        )
        for (const type of types) observer.observe({ type })
        return { entries, observer, types }
      })
    : undefined
  if (trace) {
    page.on('request', started)
    page.on('requestfinished', finished)
  }
  // Resolve animation, scrolling and hit testing on every prepared form before
  // releasing the control wave. The actual click still comes from Chrome.
  if (armed) await prepared.action.click({ trial: true })
  await page.evaluate(watchTarget, { target: prepared.target, measureFrames: true, journalPhases })
  await armed?.()
  await prepared.action.click(armed ? { force: true } : {})
  await expect(prepared.visible).toBeVisible({ timeout: 90000 })
  await page.waitForFunction(
    () => performance.getEntriesByName('scale-result-frame-statistics').length > 0,
    undefined,
    { timeout: 90000 },
  )
  const timing = await page.evaluate(() => {
    const paint = performance.getEntriesByName('scale-target-frame')[0] as PerformanceMark
    const end = performance.timeOrigin + paint.startTime
    const frames = (performance.getEntriesByName('scale-result-frame-statistics')[0] as PerformanceMark).detail
    return { start: end - paint.detail, end, paintMs: paint.detail as number, ...frames }
  })
  if (trace) {
    // Let Chrome publish the last animation frame, including rendering work
    // performed after the useful-result callback. This is outside the timing.
    const browserWork = await trace.evaluate(async (record) => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      record.entries.push(...record.observer.takeRecords())
      record.observer.disconnect()
      return {
        types: record.types,
        entries: record.entries.map((entry) => {
          const detail = entry.toJSON()
          return {
            type: entry.entryType,
            from: performance.timeOrigin + entry.startTime,
            duration: entry.duration,
            renderStart: detail.renderStart ? performance.timeOrigin + detail.renderStart : null,
            styleAndLayoutStart: detail.styleAndLayoutStart
              ? performance.timeOrigin + detail.styleAndLayoutStart
              : null,
            blockingDuration: detail.blockingDuration,
            scripts: detail.scripts?.map((script: { duration: number; invokerType: string; sourceURL: string }) => ({
              duration: script.duration,
              invokerType: script.invokerType,
              asset: script.sourceURL?.split('/').at(-1)?.split('?')[0],
            })),
          }
        }),
      }
    })
    page.off('request', started)
    page.off('requestfinished', finished)
    for (const entry of pending.values()) requests.push({ ...entry, end: Date.now(), pending: true })
    await trace.dispose()
    Object.assign(timing, { requests, browserWork })
  }
  await prepared.check()
  return timing
}

// A fifth session can read a different area while the other operators confirm writes.
// Every route has its own visible working result, including the open nested view.
function readRoutes(ids: { id: number; line_program_id: number; request_id: number }): Array<[string, Target]> {
  const rows = '.journal-grid-frame[aria-busy=false] .ag-row[row-id] [col-id=joint] button'
  return [
    ['/journal', { selector: rows }],
    ['/lnk', { selector: rows }],
    ['/psto', { selector: rows }],
    ['/line-program', { selector: '[data-program-grid=lines] .ag-row [col-id=line] button' }],
    [
      '/documents?type=checklist',
      { selector: '[data-document-history-grid] .ag-row [col-id=title] button', text: 'AGS-CL-', contains: true },
    ],
    ['/line-schemes', { selector: '[aria-label="Схемы линий"] .ag-row [col-id=line]' }],
    [
      '/line-schemes?lineId=' + ids.line_program_id + '&schemeTab=dimensions',
      { selector: '[role=dialog] [aria-label^="Изменить размер "]' },
    ],
    ['/references?tab=specialists', { selector: 'tr,[role=row]', text: 'АГС Специалист', contains: true }],
    ['/references?tab=technologyCards', { selector: 'tr,[role=row]', text: 'AGS ТК 108', contains: true }],
    ['/statistics', { selector: 'button:not(:disabled)', text: 'Отчет PDF' }],
    ['/journal?joint=' + ids.id, { selector: '[role=dialog] h2,[role=dialog] h3', text: 'Картина стыка ' + joint }],
    [
      '/lnk?panel=requests&workTab=documents',
      { selector: '[role=tabpanel] aside button', text: 'AGS-', contains: true },
    ],
    ['/settings?tab=data', { selector: 'h3', text: 'Данные' }],
    ['/account?tab=guide', { selector: 'h1,h2,h3', text: 'Как работать в системе' }],
    ['/activity', { selector: '[role=grid][aria-label="Журнал действий"] .ag-row[row-id]' }],
    ['/account?tab=users', { selector: '[aria-label="Пользователи и права"] .ag-row[row-id] [col-id=statusLabel]' }],
    ['/account?tab=rules&section=connections', { selector: '[role=treegrid] .ag-row[row-id]' }],
    ['/account?tab=profile', { selector: 'h1,h2,h3', text: 'Мой профиль' }],
    ['/journal?panel=dispatcher', { selector: '[data-dispatcher-workspace-task-row]' }],
    [
      '/line-program?tab=full&lineId=' + ids.line_program_id + '&lineView=assignments',
      { selector: '[data-program-grid=assignments] .ag-row[row-id]' },
    ],
    ['/line-program?tab=full&view=totals&metric=missing', { selector: '[data-testid=section-calculation-total]' }],
    [
      '/lnk?panel=results&stage=beforeHeatTreatment',
      { selector: '[role=dialog] aside [data-index] button', text: 'AGS-PRE-', contains: true },
    ],
    ['/psto?panel=program&programTab=lines', { selector: '[aria-label="Линии программы ПСТО"] .ag-row[row-id]' }],
    [
      '/psto?panel=program&programTab=exceptions',
      { selector: '[aria-label="Исключения ПСТО"] .ag-row[row-id], [role=dialog] .ag-overlay-no-rows-center' },
    ],
    [
      '/documents?type=lnkRequest&document=system-' + ids.request_id + '&docView=composition',
      { selector: '[role=dialog] li', text: joint, contains: true },
    ],
    [
      '/documents?type=lnkRequest&document=system-' + ids.request_id + '&docView=connections',
      { selector: '[aria-label="Связанные результаты"] button', text: 'AGS-VIK-9001', contains: true },
    ],
    [
      '/statistics?tab=psto&metric=tvmt-good&project=' +
        encodeURIComponent('АГС второй проект') +
        '&period=all&unit=joints',
      { selector: '[data-testid=statistics-linked-metric]', textPattern: 'ТВМТ · Годен · стыков: [1-9]' },
    ],
  ]
}
async function readSection(
  page: Page,
  mode: string,
  round: number,
  route: [string, Target],
  requestStarted: Promise<unknown>,
  out: Observation[],
) {
  const [path, target] = route
  await page.evaluate(
    (target) => sessionStorage.setItem('scale-audit-next-document-target', JSON.stringify(target)),
    target,
  )
  await requestStarted
  await page.goto(path, { waitUntil: 'commit' })
  await page.waitForFunction(() => performance.getEntriesByName('scale-opening-frame').length > 0, undefined, {
    timeout: path.startsWith('/statistics') || path.includes('view=totals') ? 180000 : 90000,
  })
  const timing = await page.evaluate(() => {
    const mark = performance.getEntriesByName('scale-opening-frame')[0] as PerformanceMark
    const frames = (performance.getEntriesByName('scale-result-frame-statistics')[0] as PerformanceMark).detail
    return {
      start: performance.timeOrigin,
      end: performance.timeOrigin + mark.startTime,
      paintMs: Number(mark.detail),
      ...frames,
    }
  })
  out.push({ mode, round, role: 'read:' + path, ...timing })
  console.log(`[mixed/${mode}] ${path} visible`)
}

async function waitForPublishedDispatcher(timeout = 300_000) {
  const ready = () =>
    withE2eDatabase(async (db) => {
      const result = await db.query(`select source_revision=computed_revision and not full_rebuild
        and (computed_at at time zone 'Europe/Moscow')::date=(now() at time zone 'Europe/Moscow')::date as ready
      from dispatcher_task_index_state where id=1`)
      return result.rows[0].ready
    })
  await expect.poll(ready, { timeout, intervals: [1000, 3000] }).toBe(true)
}

test('prepare matched dispatcher before timing ordinary work', async ({ page }) => {
  test.skip(!matched)
  await page.goto('/journal')
  await expect(page.locator('.journal-grid-frame .ag-row[row-id]').first()).toBeVisible({ timeout: 600000 })
  await waitForPublishedDispatcher(600_000)
})

test('read-only comparison of visible exact workflow document numbers', async ({ page }, info) => {
  test.skip(!matched)
  const lookups: Lookup[] = []
  for (const kind of ['lnk', 'psto'] as const) {
    await page.goto('/' + kind)
    await button(page.locator('header'), 'Результат').click()
    await button(page, kind === 'lnk' ? 'Все результаты ЛНК' : 'История ПСТО и ТВМТ').click()
    await page.getByRole('dialog').getByRole('tab', { name: 'Документы', exact: true }).click()
    // Warm the same document type on a different number before the six fresh searches.
    await selectWorkflowDocument(page, kind === 'lnk' ? 'AGS-VIK-201601' : 'AGS-PSTOR-21601', kind === 'lnk' ? 2 : 20)
    for (let i = 0; i < workItems.length; i++) {
      const prefix = workItems[i][kind]
      const pane = await selectWorkflowDocument(page, prefix, kind === 'lnk' ? 2 : 20, { kind, round: i, out: lookups })
      await expect(pane.getByText('Найдено документов: 1', { exact: true })).toBeVisible()
      await expect(pane.getByRole('heading', { name: prefix, exact: true })).toBeVisible()
      const members = await withE2eDatabase(
        async (db) =>
          (
            await db.query(
              `select count(*)::int n
        from generated_documents d join generated_document_weld_joints m on m.document_id=d.id
        where d.type=$1 and d.title=$2`,
              [kind === 'lnk' ? 'system:lnkConclusionVik' : 'system:pstoRequest', prefix],
            )
          ).rows[0].n,
      )
      expect(members).toBe(kind === 'lnk' ? 2 : 20)
    }
  }
  expect(lookups).toHaveLength(workItems.length * 2)
  await writeFile(info.outputPath('read-only-numbers.json'), JSON.stringify(lookups, null, 2))
})

// Run separately from the multi-operator timings. This probe uses neither the
// frame observer nor performance marks. All forced GC happens between batches.
for (const inspectRetainers of [false, true])
  test(
    inspectRetainers ? 'trace journal heap after cache expiry' : 'inspect retained journal memory after ordinary edits',
    async ({ page }, info) => {
      test.skip(process.env.SCALE_OPERATOR_INSPECT_HEAP !== '1', 'Run this memory diagnostic separately from operator timings')
      let inspector: CDPSession | undefined
      const cacheObservations: Array<{ point: string; state: Awaited<ReturnType<typeof inspectJournalCache>> }> = []
      let heapOrigins: Awaited<ReturnType<typeof captureJournalHeap>> | undefined
      const rpcCounts: Record<string, number> = {}
      if (!inspectRetainers)
        page.on('request', (request) => {
          const name = rpcName(request.url()).split('_createServerFn')[0]
          if (name) rpcCounts[name] = (rpcCounts[name] ?? 0) + 1
        })
      const observations: Array<{
        point: string
        at: number
        forcedGC: boolean
        dom: unknown
        heap: unknown
        screen: unknown
      }> = []
      const jointNames = workItems.map((item) => item.joint)
      const readFullRows = (names: string[]) =>
        withE2eDatabase(
          async (db) =>
            (
              await db.query<{ joint: string; isometry: string; unchangedFields: string }>(
                `select joint,isometry,md5((to_jsonb(w)-array['isometry','updated_at','welding_updated_at','lnk_updated_at','psto_updated_at']::text[])::text) as "unchangedFields"
          from weld_joints w where joint=any($1::text[]) order by id`,
                [names],
              )
            ).rows,
        )
      const originals = await readFullRows(jointNames)
      let verifiedFullRows = 0
      const values = new Map(originals.map((row) => [row.joint, row.isometry]))
      expect(values.size).toBe(jointNames.length)
      const search = page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' })
      async function collect(point: string, force: boolean) {
        inspector ??= await page.context().newCDPSession(page)
        await search.fill(jointNames[0])
        await expect(button(page.locator('.journal-grid-frame[aria-busy=false]'), jointNames[0])).toBeVisible({
          timeout: 75000,
        })
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await search.focus()
        await pause(500)
        if (force) {
          for (let pass = 0; pass < 2; pass++) {
            await inspector.send('HeapProfiler.collectGarbage')
            await page.evaluate(
              () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
            )
          }
        }
        const [dom, heap, screen] = await Promise.all([
          inspector.send('Memory.getDOMCounters'),
          inspector.send('Runtime.getHeapUsage'),
          page.evaluate(() => ({
            path: location.pathname + location.search,
            elements: document.querySelectorAll('*').length,
            filter: (document.activeElement as HTMLInputElement).value,
            focus: document.activeElement?.getAttribute('aria-label'),
          })),
        ])
        expect(screen.filter).toBe(jointNames[0])
        observations.push({ point, at: Date.now(), forcedGC: force, dom, heap, screen })
      }
      async function edit(name: string, value: string) {
        const prepared = await journalEdit(page, name, value)
        await prepared.action.click()
        await expect(prepared.visible).toBeVisible({ timeout: 90000 })
        await prepared.check()
        if (!inspectRetainers) {
          const [current] = await readFullRows([name])
          expect(current.unchangedFields).toBe(originals.find((row) => row.joint === name)!.unchangedFields)
          verifiedFullRows++
        }
      }
      async function editAndRestore(batch: string) {
        for (const [index, name] of jointNames.entries()) await edit(name, 'АУД-ПАМЯТЬ-' + batch + '-' + index)
        for (const name of jointNames) await edit(name, values.get(name)!)
      }
      try {
        await page.goto('/journal')
        await edit(jointNames[0], 'АУД-ПАМЯТЬ-ПРОГРЕВ')
        await edit(jointNames[0], values.get(jointNames[0])!)
        if (inspectRetainers) {
          // Do not open a sampling CDP session, install observers or capture
          // performance marks until all twelve real edits have finished.
          await editAndRestore('LATE')
          await collect('after-12-late-before-gc', false)
          await collect('after-12-late-after-gc', true)
          cacheObservations.push({ point: 'after-12', state: await inspectJournalCache(page) })
          heapOrigins = await captureJournalHeap(inspector!, info.outputPath('journal-private.heapsnapshot'))
          await writeFile(
            info.outputPath('journal-cache-active.json'),
            JSON.stringify({ observations, cacheObservations, ...heapOrigins }, null, 2),
          )
          console.log('[journal-memory] snapshot complete; waiting for inactive caches')
          // TanStack Query's default browser lifetime is five minutes. Leave
          // this same tab parked. The first call after the wait restores focus.
          for (let elapsed = 0; elapsed < 310; elapsed += 10) await pause(10000)
          await collect('after-idle-before-gc', false)
          await collect('after-idle-after-gc', true)
          cacheObservations.push({ point: 'after-idle', state: await inspectJournalCache(page) })
        } else {
          await collect('warm-before-gc', false)
          await collect('warm-after-gc', true)
          for (const batch of [1, 2]) {
            await editAndRestore(String(batch))
            await collect('after-' + batch * 12 + '-before-gc', false)
            await collect('after-' + batch * 12 + '-after-gc', true)
          }
          cacheObservations.push({ point: 'after-24', state: await inspectJournalCache(page) })
        }
        const restored = await readFullRows(jointNames)
        expect(new Map(restored.map((row) => [row.joint, row.isometry]))).toEqual(values)
        if (!inspectRetainers) {
          expect(restored).toEqual(originals)
          await writeFile(
            info.outputPath('journal-full-rows.json'),
            JSON.stringify({ verifiedFullRows, restored, rpcCounts }, null, 2),
          )
        }
      } finally {
        await writeFile(info.outputPath('journal-memory.json'), JSON.stringify(observations, null, 2))
        if (cacheObservations.length)
          await writeFile(
            info.outputPath('journal-cache-lifetime.json'),
            JSON.stringify({ cacheObservations, ...heapOrigins }, null, 2),
          )
        await inspector?.detach()
      }
    },
  )

// Workspace order is journal, LNK, PSTO, PDF, Excel, reader. In the import
// reading profile, the fourth session reads and the fifth submits Excel.
const operatingProfiles = {
  solo: [0, 1, 2, 3, 4],
  'solo-no-import': [0, 1, 2, 3],
  three: [0, 1, 2],
  'three-import': [0, 1, 4],
  four: [0, 1, 2, 3],
  'five-import': [0, 1, 2, 3, 4],
  'five-read': [0, 1, 2, 3, 5],
  'five-import-read': [0, 1, 2, 3, 4],
  'five-import-control': [0, 1, 2, 3, 4],
}
for (const [mode, active] of Object.entries(operatingProfiles))
  test('ordinary writes and scheme edits ' + mode, async ({ browser, baseURL }, info) => {
    let broadFilters: Awaited<ReturnType<typeof synchronizedBroadFilters>> = []
    let broadImports: RequestWindow[] = []
    const control = mode === 'five-import-control'
    const traceJournal = control || process.env.SCALE_OPERATOR_TRACE_JOURNAL === '1'
    test.skip(control && !matched)
    expect(baseURL).toBe('http://127.0.0.1:3193')
    const contexts: BrowserContext[] = [],
      observations: Observation[] = [],
      imports: RequestWindow[] = [],
      journalRequests: RequestWindow[] = [],
      errors: string[] = []
    const formOpenMs: number[] = [],
      inlineOpenMs: number[] = []
    const inlineObservations: Observation[] = []
    const memoryPages: Array<{ role: string; page: Page; session: CDPSession }> = []
    const memorySamples: unknown[] = []
    let finalDispatcher: unknown
    let finalJournalCache: Awaited<ReturnType<typeof inspectJournalCache>> | undefined
    let sharedScheme: { beforeRefreshMm: number; afterRefreshMm: number; storedMm: number; writer: string } | undefined
    const lookups: Lookup[] = []
    const operators: string[] = []
    let auditGroups: Array<{ area: string; action: string; operations: number }> = []
    let auditEvents: Array<{ area: string; action: string; actorId: string; at: number }> = []
    const stages: Array<{ name: string; at: number }> = []
    function stage(name: string) {
      stages.push({ name, at: Date.now() })
      console.log(`[mixed/${mode}] ${name}`)
    }
    async function sampleMemory(point: string) {
      for (const { role, page, session } of memoryPages) {
        const [dom, heap, screen] = await Promise.all([
          session.send('Memory.getDOMCounters'),
          session.send('Runtime.getHeapUsage'),
          page.evaluate(() => ({
            path: location.pathname + location.search,
            elements: document.querySelectorAll('*').length,
            visibility: document.visibilityState,
          })),
        ])
        memorySamples.push({ point, role, at: Date.now(), dom, heap, screen })
      }
    }
    const comparisonPass = process.env.SCALE_OPERATOR_TRACE_JOURNAL === '1' ? 'trace' : process.env.SCALE_OPERATOR_COMPARISON_PASS
    const workloadName = comparisonPass ? comparisonPass + '-' + mode : mode
    const run = matched ? createHash('sha256').update(workloadName).digest('hex').slice(0, 8) : randomUUID().slice(0, 8)
    const password = randomUUID()
    const hash = await hashPassword(password)
    const reads = mode.endsWith('-read')
    const reader = mode === 'five-read' ? 5 : reads ? 3 : -1
    let workloadStart: number | undefined
    let workloadEnd: number | undefined
    const roles = ['journal', 'lnk', 'psto', 'scheme', 'import', 'reader']
    const solo = mode === 'solo' || mode === 'solo-no-import'
    try {
      for (let i = 0; i < (solo ? 1 : active.length); i++) {
        const id = randomUUID(),
          email = id + '@e2e.test'
        operators.push(id)
        await withE2eDatabase(async (db) => {
          await db.query(
            "insert into auth_users(id,name,email,email_verified,status,role,permissions) values($1,$2,$3,true,'active',$5,$4::jsonb)",
            [
              id,
              'Оператор ' + (i + 1),
              email,
              JSON.stringify([
                ...ACCESS_PROFILES.engineer.permissions,
                'schemes.view',
                'schemes.edit',
                'welding.import',
              ]),
              active[i] === reader ? 'admin' : 'user',
            ],
          )
          await db.query(
            "insert into auth_accounts(id,account_id,provider_id,user_id,password) values($1,$2,'credential',$2,$3)",
            [randomUUID(), id, hash],
          )
        })
        const ctx = await browser.newContext({ baseURL, viewport: { width: 1600, height: 1000 } })
        contexts.push(ctx)
        const res = await ctx.request.post('/api/auth/sign-in/email', {
          data: { email, password },
          headers: { origin: baseURL! },
        })
        expect(res.ok()).toBe(true)
      }
      stage('sessions ready')
      const pages: Page[] = []
      for (const [index, i] of active.entries()) {
        const ctx = contexts[solo ? 0 : index]
        const page = await ctx.newPage()
        pages[i] = page
        if (control && (i === 1 || i === 2)) {
          await page.setExtraHTTPHeaders({ 'x-scale-document-workspace': roles[i] })
        }
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('response', (response) => {
          if (response.status() >= 400)
            errors.push(
              (i === reader ? 'reader' : roles[i]) + ' ' + response.status() + ' ' + new URL(response.url()).pathname,
            )
        })
        if (i === 4 || i === 0)
          page.on('requestfinished', (req) => {
            if (!rpcName(req.url()).startsWith(i === 4 ? 'importWeldJoints_' : 'updateWeldJoint_')) return
            const at = req.timing(),
              requests = i === 4 ? imports : journalRequests
            requests.push({ start: at.startTime + at.requestStart, end: at.startTime + at.responseStart })
          })
      }
      const shape = await withE2eDatabase(
        async (db) =>
          (
            await db.query(
              `select w.id,w.line_program_id,
      (select id from generated_documents where type='system:lnkRequest' and title='AGS-NK-9001') request_id
      from weld_joints w where w.joint=$1`,
              [joint],
            )
          ).rows[0],
      )
      // Pay full dispatcher preparation and cold page entry before the timed writes.
      await pages[0].goto('/journal')
      const reportSearch = pages[0].getByRole('searchbox', { name: 'Быстрый поиск по отчету' })
      await reportSearch.fill(joint)
      await expect(button(pages[0].locator('.journal-grid-frame'), joint)).toBeVisible({ timeout: 300000 })
      stage('journal ready')
      for (const [i, section, prefix] of [
        [1, 'lnk', workItems[0].lnk],
        [2, 'psto', workItems[0].psto],
      ] as const) {
        if (!pages[i]) continue
        const page = pages[i],
          path =
            section === 'lnk'
              ? '/lnk?panel=results&stage=primary&workTab=documents'
              : '/psto?panel=history&workTab=documents'
        if (matched) {
          await page.goto('/' + section)
          await button(page.locator('header'), 'Результат').click()
          await button(page, section === 'lnk' ? 'Все результаты ЛНК' : 'История ПСТО и ТВМТ').click()
        } else await page.goto(path)
        const manager = page.getByRole('dialog')
        await manager.getByRole('tab', { name: 'Документы', exact: true }).click()
        await selectWorkflowDocument(page, prefix, section === 'lnk' ? 2 : 20)
        stage(section + ' ready')
      }
      if (reads) {
        await pages[reader].addInitScript(watchTarget, { opening: true, measureFrames: true })
        await pages[reader].goto('/account?tab=profile')
        await pages[reader].waitForFunction(() => performance.getEntriesByName('scale-opening-frame').length > 0)
        for (const [role, page] of [
          ['reader', pages[reader]],
          ['journal', pages[0]],
        ] as const) {
          memoryPages.push({ role, page, session: await page.context().newCDPSession(page) })
        }
      }
      if (pages[3] && reader !== 3) {
        const drawing = pages[3].getByRole('dialog', { name: 'Схема линии AGS-L-00001' })
        if (matched) {
          await pages[3].goto('/line-schemes')
          const registry = pages[3].getByRole('region', { name: 'Схемы линий' })
          await registry.locator('.ag-header-cell[col-id=line] .ag-header-cell-filter-button').click()
          const filter = pages[3].getByRole('dialog', { name: 'Фильтр: Линия' })
          await filter.getByRole('textbox', { name: 'Найти значение фильтра' }).fill('AGS-L-00001')
          await expect(filter.getByRole('checkbox')).toHaveCount(1)
          await filter.getByRole('checkbox').check()
          await button(filter, 'Закрыть фильтр').click()
          await registry.getByRole('button', { name: /AGS-500k/ }).click()
          await drawing.getByRole('tab', { name: /^Размеры/ }).click()
        } else await pages[3].goto('/line-schemes?lineId=' + shape.line_program_id + '&schemeTab=dimensions')
        await expect(drawing.locator('canvas[data-pdf-rendered="preview"]')).toBeVisible({ timeout: 60000 })
        const lease = button(drawing, 'Проверить доступ')
        if (await lease.isVisible()) await lease.click()
        await expect(drawing.getByText('Редактирование доступно', { exact: true })).toBeVisible()
      }
      if (pages[4]) {
        await pages[4].goto('/journal')
        await expect(pages[4].locator('.journal-grid-frame .ag-row[row-id]').first()).toBeVisible()
      }
      if (matched || reads) await waitForPublishedDispatcher()
      if (reads) await sampleMemory('before-work')
      const runStart = Date.now()
      workloadStart = runStart
      const base = Number.parseInt(run.slice(0, 6), 16) * 10 + 5000000
      const routes = readRoutes(shape)
      const rounds = reads ? routes.length : Number(process.env.SCALE_OPERATOR_REPEATS || 3)
      const jobsFor = (round: number) => {
        const tag = run + '-' + round
        const item = workItems[round % workItems.length]
        return [
          () =>
            journalEdit(pages[0], item.joint, 'АУД-' + tag, false, mode === 'solo-no-import' ? formOpenMs : undefined),
          () => rename(pages[1], 'lnk', item.lnk, item.lnk + '-' + tag, round, lookups),
          () => rename(pages[2], 'psto', item.psto, item.psto + '-' + tag, round, lookups),
          () => schemeEdit(pages[3], 2000 + (base % 100000) + round),
          () => prepareImport(pages[4], base + round * 5),
        ]
      }
      const doOne = async (i: number, op: Prepared, round: number, armed?: () => Promise<void>) => {
        const timing = await observe(pages[i], op, traceJournal && i === 0, armed)
        observations.push({ mode, round, role: roles[i], ...timing })
        stage(roles[i] + ' ' + round + ' verified')
      }
      // Historical activity counts journal/LNK/PSTO/import. Scheme editing keeps
      // its own revision, and is added to the observed 24 logged operations/min.
      const loggedWriters = active.filter((i) => i !== reader && i !== 3).length
      const pace = (round: number) => pause(Math.max(0, runStart + round * loggedWriters * 2500 - Date.now()))
      if (!reads && !solo && !control) {
        const first = await Promise.all(active.map((i) => jobsFor(0)[i]()))
        const complete = await Promise.allSettled(
          active.map(async (i, index) => {
            for (let round = 0; round < rounds; round++) {
              const op = round === 0 ? first[index] : await jobsFor(round)[i]()
              await pace(round)
              await doOne(i, op, round)
            }
          }),
        )
        for (const result of complete) if (result.status === 'rejected') throw result.reason
      } else
        for (let round = 0; round < rounds; round++) {
          const jobs = jobsFor(round)
          if (solo) for (const i of active) await doOne(i, await jobs[i](), round)
          else {
            const ready = await Promise.all(active.map((i) => (i === reader ? undefined : jobs[i]())))
            await pace(round)
            const writer = pages[4] ?? pages[0]
            const mutation = pages[4] ? 'importWeldJoints_' : 'updateWeldJoint_'
            const requestStarted = reads
              ? writer.waitForRequest((req) => rpcName(req.url()).startsWith(mutation))
              : Promise.resolve()
            const armed = control ? simultaneousConfirmation(active.length) : undefined
            const complete = await Promise.allSettled(
              ready.map((op, i) =>
                op
                  ? doOne(active[i], op, round, armed)
                  : readSection(pages[reader], mode, round, routes[round], requestStarted, observations),
              ),
            )
            for (const result of complete) if (result.status === 'rejected') throw result.reason
            if (mode === 'five-read' && routes[round][0].startsWith('/line-schemes?')) {
              const drawing = pages[reader].getByRole('dialog', { name: 'Схема линии AGS-L-00001' })
              const writer = 'Оператор 4'
              await expect(
                drawing.getByText('Редактирует: ' + writer + ' · только просмотр', { exact: true }),
              ).toBeVisible()
              await expect(drawing.getByRole('button', { name: 'Добавить расстояние' })).toBeDisabled()
              const label = drawing.getByRole('button', { name: /^Изменить размер / }).first()
              const readDistance = async () => Number((await label.innerText()).replace(/[^0-9]/g, ''))
              const beforeRefreshMm = await readDistance()
              const expectedMm = 2000 + (base % 100000) + round
              expect([expectedMm - 1, expectedMm]).toContain(beforeRefreshMm)
              const response = pages[reader].waitForResponse(
                (r) => rpcName(r.url()).startsWith('getLineSchemePoints_') && r.ok(),
              )
              await button(drawing, 'Обновить состояния').click()
              await response
              await expect.poll(readDistance).toBe(expectedMm)
              const storedMm = await withE2eDatabase(
                async (db) =>
                  (await db.query('select distance_mm::float8 as mm from line_scheme_dimensions order by id limit 1'))
                    .rows[0].mm,
              )
              expect(storedMm).toBe(expectedMm)
              sharedScheme = { beforeRefreshMm, afterRefreshMm: await readDistance(), storedMm, writer }
            }
            if (reads && routes[round][0] === '/account?tab=profile') await sampleMemory('return-to-profile')
          }
        }
      workloadEnd = Date.now()
      if (reads) {
        await pages[reader].goto('/account?tab=profile')
        await pages[reader].waitForFunction(() => performance.getEntriesByName('scale-opening-frame').length > 0)
        await sampleMemory('after-final-return')
        // All 27 timed returns and confirmations are over before this GC.
        for (const { session } of memoryPages) {
          await session.send('HeapProfiler.collectGarbage')
          await session.send('HeapProfiler.collectGarbage')
        }
        await sampleMemory('after-final-gc')
        finalJournalCache = await inspectJournalCache(pages[0])
        await pages[reader].goto('/journal?panel=dispatcher')
        await expect(pages[reader].locator('[data-dispatcher-workspace-task-row]').first()).toBeVisible({
          timeout: 75000,
        })
        await waitForPublishedDispatcher()
        const stored = await withE2eDatabase(
          async (db) =>
            (
              await db.query(`select source_revision as "sourceRevision",
          computed_revision as "computedRevision", not full_rebuild and source_revision=computed_revision as "isFresh",
          (select coalesce(sum(task_count),0)::int from dispatcher_task_pages) as "taskCount"
          from dispatcher_task_index_state where id=1`)
            ).rows[0],
        )
        await expect.poll(() => inspectPublishedDispatcher(pages[reader]), { timeout: 30000 }).toEqual(stored)
        finalDispatcher = stored
      }
      auditEvents = await withE2eDatabase(
        async (db) =>
          (
            await db.query(
              `select area,action,actor_id as "actorId",
      (extract(epoch from created_at)*1000)::float8 as at
      from audit_operations where actor_id=any($1::text[]) and created_at between to_timestamp($2::float8/1000)
      and to_timestamp($3::float8/1000) and area!='access' order by created_at,id`,
              [operators, workloadStart, workloadEnd],
            )
          ).rows,
      )
      const expectedAudit = [
        { operator: 1, area: 'lnk', action: 'changeSystemDocumentDate' },
        { operator: 2, area: 'psto', action: 'changeSystemDocumentDate' },
        ...(process.env.SCALE_PRE_SCHEME_ACTIVITY === '1' ? [] : [{ operator: 3, area: 'schemes', action: 'saveLineSchemePoints' }]),
        { operator: 4, area: 'welding', action: 'importWeldJoints' },
        { operator: 0, area: 'welding', action: 'updateWeldJoint' },
      ].filter((entry) => active.includes(entry.operator) && entry.operator !== reader)
      auditGroups = expectedAudit.map(({ area, action, operator }) => ({
        area,
        action,
        operations: auditEvents.filter((event) => event.area === area && event.action === action &&
          event.actorId === operators[solo ? 0 : active.indexOf(operator)]).length,
      }))
      expect(auditEvents).toHaveLength(rounds * expectedAudit.length)
      for (const group of auditGroups) expect(group.operations, group.area + ' ' + group.action).toBe(rounds)
      if (mode === 'solo-no-import') {
        const start = Date.now()
        for (let round = 0; round < rounds; round++) {
          const item = workItems[round % workItems.length]
          const operation = await journalEdit(pages[0], item.joint, 'АУД-ЯЧ-' + run + '-' + round, true, inlineOpenMs)
          const [timing, response] = await Promise.all([
            observe(pages[0], operation),
            pages[0].waitForResponse((r) => r.ok() && rpcName(r.url()).startsWith('saveJournalCellEdits_')),
          ])
          const http = response.request().timing()
          expect(http.responseStart).toBeGreaterThanOrEqual(0)
          expect(timing.end).toBeGreaterThanOrEqual(http.startTime + http.responseStart - 1)
          await expect(pages[0].getByTestId('journal-inline-status')).toContainText('Сохранено стыков: 1')
          inlineObservations.push({ mode, round, role: 'journal-inline', ...timing })
        }
        const logged = await withE2eDatabase(
          async (db) =>
            (
              await db.query(
                `select count(*)::int as n from audit_operations
        where actor_id=$1 and action='saveJournalCellEdits' and created_at>=to_timestamp($2::float8/1000)`,
                [operators[0], start],
              )
            ).rows[0].n,
        )
        expect(logged).toBe(rounds)
      }
      if (reader !== 3 && pages[3]) {
        await button(pages[3].getByRole('dialog', { name: 'Схема линии AGS-L-00001' }), 'Закрыть схему').click()
        await expect(pages[3].getByRole('dialog', { name: 'Схема линии AGS-L-00001' })).toHaveCount(0)
      }
      expect(errors).toEqual([])
      if (pages[4]) {
        expect(imports).toHaveLength(rounds)
        expect(
          observations.some((m) => m.role !== 'import' && imports.some((w) => w.start < m.end && m.start < w.end)),
        ).toBe(!solo)
      }
      if (control)
        for (let round = 0; round < rounds; round++) {
          const actions = observations.filter((item) => item.round === round)
          expect(actions).toHaveLength(5)
          expect(Math.max(...actions.map((item) => item.start))).toBeLessThan(
            Math.min(...actions.map((item) => item.end)),
          )
        }
      if (reads) {
        const windows = mode.includes('-import') ? imports : journalRequests
        const navigations = observations.filter((m) => m.role.startsWith('read:'))
        expect(navigations).toHaveLength(routes.length)
        expect(
          navigations.filter((m) => !windows.some((w) => w.start < m.end && m.start < w.end)).map((m) => m.role),
        ).toEqual([])
      }
      if (traceJournal && !control) {
        await pages[0].goto('/journal')
        await waitForPublishedDispatcher()
      }
      if (control) {
        try {
          broadFilters = await synchronizedBroadFilters(pages, base + 100, rounds)
        } finally {
          broadImports = imports.splice(rounds)
        }
        expect(broadImports).toHaveLength(rounds)
        await pages[0].goto('/journal')
        await expect(pages[0].locator('.journal-grid-frame .ag-row[row-id]').first()).toBeVisible({ timeout: 75000 })
        await waitForPublishedDispatcher()
        expect(errors).toEqual([])
      }
    } finally {
      await writeFile(
        info.outputPath('mixed-results.json'),
        JSON.stringify(
          {
            mode,
            workloadStart,
            workloadEnd,
            stages,
            observations,
            imports,
            journalRequests,
            lookups,
            auditGroups,
            auditEvents,
            memorySamples,
            finalJournalCache,
            finalDispatcher,
            sharedScheme,
            broadFilters,
            broadImports,
            formOpenMs,
            inlineOpenMs,
            inlineObservations,
            errors,
          },
          null,
          2,
        ),
      )
      await Promise.all(contexts.map((ctx) => ctx.close()))
    }
  })
