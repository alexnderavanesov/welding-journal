import { expect, test, type Request } from '@playwright/test'
import * as XLSX from 'xlsx'
import { readFile, writeFile } from 'node:fs/promises'
import { DEFAULT_CUSTOM_DOCUMENT_NAMES } from '../../src/lib/custom-document-types'
import { auditSqlDetails, auditSqlSnapshot } from '../audit-sql'
import { deserializeRpcPayload, rpcName } from '../rpc'
import { createSmoothnessProbe } from '../smoothness-probe'
import { seedSmoothnessFixture, cleanupSmoothnessFixture, SMOOTHNESS_PROJECT } from '../smoothness-fixture'

const enabled = !!process.env.SMOOTHNESS_LABEL
test.skip(!enabled, 'Explicit local performance comparison')
test.use({ trace: 'off', video: 'off', actionTimeout: 10000 })
test.beforeAll(async () => { if (enabled) { test.setTimeout(180000); await seedSmoothnessFixture() } })
test.afterAll(async () => { if (enabled) { test.setTimeout(180000); await cleanupSmoothnessFixture() } })

test('isolated actions: PSTO program readiness and completed import template download', async ({ page }, info) => {
  test.skip(process.env.SECONDARY_WORKFLOW_AB !== '1', 'Explicit paired Chrome runs with --repeat-each=5')
  test.setTimeout(120_000)
  const probe = await createSmoothnessProbe(page, info)
  const openSource = async (path: string) => {
    const summary = page.waitForResponse(response => rpcName(response.url()).startsWith('getJournalReportSummary_') && response.ok())
    await page.goto(path)
    await summary
    await page.waitForLoadState('networkidle')
    await auditSqlSnapshot()
  }
  try {
    await openSource('/psto')
    const program = page.locator('header').getByRole('button', { name: 'Программа ПСТО', exact: true })
    await program.evaluate(element => element.addEventListener('pointerdown', () => {
      performance.mark('program-input')
      const frame = () => {
        const grid = document.querySelector('[aria-label="Линии программы ПСТО"]')
        const line = grid?.querySelector('[row-index="0"] [col-id="line"]')
        const action = grid?.querySelector('[row-index="0"] [col-id="actions"] button:not(:disabled)')
        if (line?.textContent?.trim() && line.getClientRects().length && action?.getClientRects().length) {
          performance.mark('program-ready')
        } else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, { capture: true, once: true }))
    await probe.measure('psto:program-ready', async () => {
      await program.click()
      await page.waitForFunction(() => performance.getEntriesByName('program-ready').length === 1)
    })
    const pstoMs = await page.evaluate(() => performance.measure('psto-open', 'program-input', 'program-ready').duration)

    await openSource('/journal')
    await page.getByRole('button', { name: 'Импорт', exact: true }).click()
    const template = page.getByRole('dialog').getByRole('button', { name: 'Скачать шаблон', exact: true })
    await expect(template).toBeEnabled()
    await page.waitForLoadState('networkidle')
    await auditSqlSnapshot()
    await template.evaluate(element => element.addEventListener('pointerdown', () => {
      performance.mark('download-input')
    }, { capture: true, once: true }))
    let path: string | null = null, completedAt = 0
    await probe.measure('import:template-complete', async () => {
      const downloading = page.waitForEvent('download')
      await template.click()
      const download = await downloading
      path = await download.path()
      // Browser and runner use the same host clock. path() resolves only once
      // Chrome finishes the file; reading and validating it is untimed.
      completedAt = Date.now()
    })
    expect(path).toBeTruthy()
    const clickedAt = await page.evaluate(() => performance.timeOrigin + performance.getEntriesByName('download-input')[0].startTime)
    const workbook = XLSX.read(await readFile(path!), { type: 'buffer' })
    const header = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[workbook.SheetNames[0]], { header: 1 })[0]
    expect(header).toEqual(expect.arrayContaining(['Проект', 'Линия', 'Стык']))
    await writeFile(info.outputPath('psto-and-import.json'), JSON.stringify({ pstoMs, templateMs: completedAt - clickedAt }, null, 2))
  } finally { await probe.finish() }
})

test('program: isolated SQL boundaries for opening the full-control tab', async ({ page }, info) => {
  const build = process.env.PROGRAM_NAV_SQL
  test.skip(build !== 'baseline' && build !== 'candidate', 'Explicit paired measurement on identical fixtures')
  test.setTimeout(120_000)
  expect(process.env.AUDIT_SQL_COUNTS_FILE).toBeTruthy()
  const start = performance.now()
  const now = () => Math.round(performance.now() - start)
  type Call = { name: string; data?: { tab?: string; search?: string; page?: number }; start: number; end?: number }
  const all: Call[] = []
  const pending = new Map<Request, Call>()
  page.on('request', request => {
    if (!request.url().includes('/_serverFn/')) return
    const name = rpcName(request.url()).split('_createServerFn_handler')[0]
    const call: Call = { name, start: now() }
    if (name === 'getLineProgramPage' || name === 'getLineProgramSection') {
      const payload = new URL(request.url()).searchParams.get('payload') ?? request.postData()
      if (payload) call.data = (deserializeRpcPayload(payload) as { data: Call['data'] }).data
    }
    all.push(call)
    pending.set(request, call)
  })
  const finish = (request: Request) => {
    const call = pending.get(request)
    if (call) { call.end = now(); pending.delete(request) }
  }
  page.on('requestfinished', finish)
  page.on('requestfailed', finish)
  const settled = async () => {
    await expect(page.getByLabel('Итоги раздела')).toBeVisible()
    await page.waitForLoadState('networkidle')
    await expect.poll(() => pending.size).toBe(0)
    return await auditSqlSnapshot()
  }
  type Counts = { statements: number; rpcStatements?: Record<string, number> } | undefined
  const delta = (before: Counts, after: Counts) => {
    const byRpc: Record<string, number> = {}
    for (const [id, value] of Object.entries(after?.rpcStatements ?? {})) {
      const count = value - (before?.rpcStatements?.[id] ?? 0)
      if (count) byRpc[rpcName('http://localhost/_serverFn/' + id).split('_createServerFn_handler')[0]] = count
    }
    return { total: (after?.statements ?? 0) - (before?.statements ?? 0), byRpc }
  }
  const assertProgramCalls = async (calls: Call[], tab: string, search = '') => {
    const lineCount = await page.locator('[data-section-metric="lines"] [data-metric-value]').innerText()
    expect(lineCount).toMatch(/^\d+$/)
    const needsSection = build === 'baseline' || Number(lineCount) > 30
    expect(calls.filter(call => call.name.startsWith('getLineProgram')).map(call => [call.name, call.data])).toEqual([
      ['getLineProgramPage', { tab, search, page: 0 }],
      ...(needsSection ? [['getLineProgramSection', { tab, search }]] : []),
    ])
    return needsSection
  }
  const initial = await auditSqlDetails()
  await page.goto('/line-program')
  await expect(page.locator('[data-program-grid="lines"] .ag-row').first()).toBeVisible()
  const firstRow = now(), atFirstRow = await auditSqlDetails()
  const sourceReady = await settled()
  await assertProgramCalls(all, 'lines')
  const fullTab = page.getByRole('button', { name: '100%-ные линии', exact: true })
  await fullTab.evaluate(tab => {
    const firstLine = () => document.querySelector<HTMLButtonElement>(
      '[data-program-grid="lines"] .ag-row[row-index="0"] [col-id="line"] button:not(:disabled)')
    const name = (button: HTMLButtonElement | null) => button?.querySelector('[data-testid="line-name"]')?.textContent?.trim()
    const sourceLine = name(firstLine())
    if (!sourceLine) throw new Error('Нет исходной рабочей строки на вкладке «Все линии».')
    tab.addEventListener('pointerdown', () => {
      const start = performance.mark('full-tab-input').startTime
      let frames = 0, previous = start, maxFrameGapMs = 0
      function frame() {
        const time = performance.now()
        frames++
        maxFrameGapMs = Math.max(maxFrameGapMs, time - previous)
        previous = time
        const button = firstLine(), line = name(button)
        // SM lines divisible by 3 are the 100% fixture. Some are already in
        // the source grid: its original first row must have been replaced.
        if (tab.getAttribute('aria-pressed') === 'true' && button && line && line !== sourceLine &&
            /^SM-\d{4}$/.test(line) && Number(line.slice(3)) % 3 === 0 &&
            button.getAttribute('aria-label') === 'Расчёт линии ' + line && button.textContent?.includes('100% — вся линия')) {
          const rect = button.getBoundingClientRect()
          if (button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) {
            performance.mark('full-tab-row-ready', { detail: { sourceLine, line, frames, maxFrameGapMs } })
            return
          }
        }
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, { once: true, capture: true })
  })
  const firstOfFull = all.length, switchAt = now()
  await fullTab.click()
  await expect(page.getByTestId('line-program-card').filter({ hasText: 'SM-0003' })).toBeVisible()
  const fullReady = await settled()
  await page.waitForFunction(() => performance.getEntriesByName('full-tab-row-ready').length === 1)
  const firstWorkingRow = await page.evaluate(() => {
    const ready = performance.getEntriesByName('full-tab-row-ready')[0] as PerformanceMark
    return { ...ready.detail, pointerToFrameMs: ready.startTime - performance.getEntriesByName('full-tab-input')[0].startTime }
  })
  const clickCalls = all.slice(firstOfFull)
  const needsFullSection = await assertProgramCalls(clickCalls, 'full')
  const switchSql = delta(sourceReady, fullReady)
  expect(switchSql.byRpc.getLineProgramPage).toBeGreaterThan(0)
  if (needsFullSection) expect(switchSql.byRpc.getLineProgramSection).toBeGreaterThan(0)
  else expect(switchSql.byRpc.getLineProgramSection ?? 0).toBe(0)
  expect(switchSql.byRpc.listAppSettingsSnapshot ?? 0).toBe(0)

  const firstOfDirect = all.length
  await page.goto('/line-program?' + new URLSearchParams({ tab: 'full', q: 'SM-0003' }))
  const directReady = await settled()
  const directCalls = all.slice(firstOfDirect)
  await assertProgramCalls(directCalls, build === 'candidate' ? 'full' : 'lines', build === 'candidate' ? 'sm-0003' : '')
  if (build === 'candidate') await expect(page.getByTestId('line-program-card')).toHaveCount(1)
  await writeFile(info.outputPath('program-tab-sql.json'), JSON.stringify({ build, firstRow, switchAt, firstWorkingRow, calls: all,
    initialSql: delta(initial, sourceReady), remainingAtFirstRow: delta(atFirstRow, sourceReady),
    switchSql, directSql: delta(fullReady, directReady) }, null, 2))
})

test('program: overview tabs, stamp detail, nested joints, assignments and PSTO exceptions', async ({ page }, info) => {
  test.setTimeout(600000)
  const probe = await createSmoothnessProbe(page, info)
  try {
    await page.goto('/line-program')
    const lines = page.locator('[data-program-grid="lines"]')
    await expect(lines.locator('.ag-row').first()).toBeVisible()
    if (process.env.AUDIT_SQL_COUNTS_FILE) {
      // The first page can paint before the opening section finishes. Publish
      // its SQL before timing a different tab against the same RPC counters.
      await expect(page.getByLabel('Итоги раздела')).toBeVisible()
      await page.waitForLoadState('networkidle')
      await auditSqlSnapshot()
    }
    for (const tab of ['100%-ные линии', 'Процентные линии', 'Опоры', 'Все линии']) {
      await probe.measure(`program:tab:${tab}`, async () => { await page.getByRole('button', { name: tab, exact: true }).click(); await expect(lines.locator('.ag-row').first()).toBeVisible() })
    }
    await probe.scroll('program:lines-scroll', lines)
    await probe.resize('program:lines-resize', lines)
    await page.getByLabel('Поиск программы линий', { exact: true }).fill('SM-0001')
    await probe.measure('program:stamp-detail', async () => {
      await page.getByRole('button', { name: 'Расчёт линии SM-0001', exact: true }).click()
      await expect(page.locator('[data-program-grid="stamps"] .ag-row').first()).toBeVisible()
    })
    const stamps = page.locator('[data-program-grid="stamps"]')
    await probe.scroll('program:stamps-scroll', stamps)
    await probe.resize('program:stamps-resize', stamps)
    await probe.measure('program:nested-joints', async () => {
      await page.getByRole('button', { name: 'Клеймо Q000', exact: true }).click()
      await expect(page.locator('[data-program-grid="joints"] .ag-row').first()).toBeVisible()
    })
    await probe.resize('program:nested-resize', page.locator('[data-program-grid="joints"]'))
    for (let n = 0; n < 3; n++) {
      await probe.measure(`program:assignment-open:${n}`, async () => {
        await page.getByRole('button', { name: 'Открыть назначения линии SM-0001', exact: true }).click()
        await expect(page.locator('[data-program-grid="assignments"] .ag-row').first()).toBeVisible()
      })
      const grid = page.locator('[data-program-grid="assignments"]')
      if (n === 0) { await probe.scroll('program:assignment-scroll', grid); await probe.resize('program:assignment-resize', grid) }
      await page.getByRole('button', { name: 'Вернуться к просмотру', exact: true }).click()
    }
    await page.goto('/psto')
    await probe.measure('psto:program-open', async () => {
      await page.locator('header').getByRole('button', { name: 'Программа ПСТО', exact: true }).click()
      await expect(page.getByRole('grid', { name: 'Линии программы ПСТО', exact: true }).locator('.ag-row').first()).toBeVisible()
    })
    await probe.scroll('psto:program-scroll', page.getByRole('grid', { name: 'Линии программы ПСТО', exact: true }))
    await probe.resize('psto:program-resize', page.getByRole('grid', { name: 'Линии программы ПСТО', exact: true }))
    await probe.measure('psto:exceptions-open', async () => { await page.getByRole('button', { name: 'Исключения', exact: true }).click(); await expect(page.getByRole('grid', { name: 'Исключения ПСТО', exact: true })).toBeVisible() })
    await probe.measure('psto:exception-candidates', async () => { await page.getByRole('button', { name: 'Добавить исключение', exact: true }).click(); await expect(page.getByRole('grid', { name: 'Выбор цепочки для исключения ПСТО', exact: true }).locator('.ag-row').first()).toBeVisible() })
    await probe.scroll('psto:exception-candidates-scroll', page.getByRole('grid', { name: 'Выбор цепочки для исключения ПСТО', exact: true }))
  } finally { await probe.finish() }
})

test('references: large registry, permit editor, suspensions, specialists and technology cards', async ({ page }, info) => {
  test.setTimeout(600000)
  const probe = await createSmoothnessProbe(page, info)
  try {
    await page.goto('/references')
    await expect(page.getByRole('row').filter({ hasText: 'Q000' }).first()).toBeVisible()
    const table = page.getByRole('region', { name: 'Таблица клейм — горизонтальная прокрутка', exact: true })
    await probe.scroll('references:stamps-scroll', table)
    for (let n = 0; n < 5; n++) {
      const row = table.getByRole('row').filter({ hasText: 'Q000' }).first()
      await probe.measure(`references:card-open:${n}`, async () => { await row.click(); await expect(page.getByRole('heading', { name: 'Сварщик плавности 0001', exact: true })).toBeVisible() })
      if (n === 0) {
        await probe.measure('references:permit-editor', async () => { await page.getByRole('button', { name: 'Редактировать этот допуск', exact: true }).first().click(); await expect(page.getByRole('dialog')).toBeVisible() })
        await probe.scroll('references:permit-editor-scroll', page.getByRole('dialog'))
        await probe.measure('references:permit-close', async () => {
          await page.keyboard.press('Escape')
          await expect(page.getByRole('dialog')).toBeHidden()
        })
      }
      await probe.measure(`references:card-close:${n}`, async () => { await row.click(); await expect(page.getByRole('heading', { name: 'Сварщик плавности 0001', exact: true })).toBeHidden() })
    }
    await page.getByRole('button', { name: /История отстранений/ }).click()
    await probe.measure('references:suspension-editor', async () => { await page.getByRole('button', { name: 'Добавить запись', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Добавление отстранения', exact: true })).toBeVisible() })
    await page.keyboard.press('Escape')
    await page.goto('/references?tab=specialists')
    await expect(page.getByRole('row').filter({ hasText: 'SM специалист' }).first()).toBeVisible()
    await probe.scroll('references:specialists-scroll', page.getByRole('main'))
    await probe.measure('references:specialist-search', async () => { await page.getByRole('searchbox', { name: 'Поиск специалистов в справочнике', exact: true }).fill('SM специалист 0500'); await expect(page.getByRole('row').filter({ hasText: 'SM специалист' })).toHaveCount(1) })
    await probe.measure('references:specialist-editor', async () => { await page.getByRole('button', { name: 'Добавить специалиста', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Добавление специалиста', exact: true })).toBeVisible() })
    await page.keyboard.press('Escape')
    await page.goto('/references?tab=technologyCards')
    await expect(page.getByRole('row').filter({ hasText: 'SM-TK-' }).first()).toBeVisible()
    await probe.scroll('references:techcards-scroll', page.getByRole('region', { name: 'Реестр технологических карт', exact: true }))
    await probe.measure('references:techcards-search', async () => { await page.getByRole('searchbox', { name: 'Поиск технологических карт', exact: true }).fill('SM-TK-0500'); await expect(page.getByRole('row').filter({ hasText: 'SM-TK-0500' })).toHaveCount(1) })
    await probe.measure('references:techcard-assignment', async () => { await page.getByRole('button', { name: 'Проверить и назначить ТК', exact: true }).click(); await expect(page.getByRole('heading', { name: 'Проверить и назначить ТК', exact: true })).toBeVisible(); await expect(page.getByRole('dialog').getByText(/Подготовка|Проверяем/)).toHaveCount(0) })
    const assignment = page.getByRole('dialog')
    await probe.measure('references:techcard-scan-5000', async () => {
      await assignment.getByRole('button', { name: 'Начать проверку', exact: true }).click()
      await expect(assignment.getByRole('button', { name: 'Проверить заново', exact: true })).toBeEnabled({ timeout: 120000 })
      await assignment.getByRole('combobox', { name: 'Показать стыки', exact: true }).selectOption('all')
      await expect(assignment.getByRole('row').nth(1)).toBeVisible()
    })
    await probe.scroll('references:techcard-assignment-scroll', page.getByRole('dialog'))
    await probe.measure('references:techcard-next-page', async () => {
      await assignment.getByRole('button', { name: 'Далее', exact: true }).click()
      await expect(assignment.getByText(/страница 2 из/)).toBeVisible()
    })
    await page.getByRole('button', { name: 'Закрыть проверку ТК', exact: true }).click()
  } finally { await probe.finish() }
})

test('documents and import: registries, grouping, report preview and full import preview', async ({ page }, info) => {
  test.setTimeout(600000)
  const probe = await createSmoothnessProbe(page, info)
  try {
    await page.goto('/documents')
    for (const label of ['ЖСР', 'Чек-лист', 'ЗНИ', ...Object.values(DEFAULT_CUSTOM_DOCUMENT_NAMES), 'Послойный ВИК', 'Послойный ПВК', 'Заявка ЛНК', 'Заключения ЛНК', 'Заявка ПСТО', 'Заключение ПСТО', 'Заявка ТВМТ', 'Заключение ТВМТ']) {
      const customType = Object.entries(DEFAULT_CUSTOM_DOCUMENT_NAMES).find(([, name]) => label === name)?.[0]
      const grid = page.locator(customType ? `[data-document-history-grid="generated:${customType}"]` : '[data-document-history-grid]')
      await probe.measure(`documents:tab:${label}`, async () => {
        await page.getByRole('button', { name: label, exact: true }).click()
        await expect(grid).toBeVisible()
        if (customType) await expect(grid.locator('.ag-row [col-id="title"] button').first()).toHaveText(new RegExp(`^SM-DOC-${customType}-`))
        await page.waitForLoadState('networkidle')
      })
      if (await grid.locator('.ag-row').count()) { await probe.scroll(`documents:${label}:scroll`, grid); await probe.resize(`documents:${label}:resize`, grid) }
    }
    await page.goto('/statistics')
    await page.getByRole('button', { name: 'Настройки отчета', exact: true }).click()
    await page.getByRole('combobox', { name: 'Период отчета', exact: true }).selectOption('all')
    await expect(page.getByRole('button', { name: 'Отчет PDF', exact: true })).toBeEnabled()
    await probe.measure('statistics:report-preview', async () => { await page.getByRole('button', { name: 'Отчет PDF', exact: true }).click(); await expect(page.getByRole('dialog', { name: 'Предпросмотр отчёта', exact: true })).toBeVisible() })
    await probe.scroll('statistics:preview-scroll', page.getByRole('dialog', { name: 'Предпросмотр отчёта', exact: true }).frameLocator('iframe').locator('body'))
    await page.getByRole('button', { name: 'Закрыть предпросмотр', exact: true }).click()
    await page.goto('/journal')
    await page.getByRole('button', { name: 'Импорт', exact: true }).click()
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Импорт данных', exact: true }) })
    const download = page.waitForEvent('download', { timeout: 10000 })
    await probe.measure('import:template-download', async () => {
      await dialog.getByRole('button', { name: 'Скачать шаблон', exact: true }).click()
      await download
    })
    const template = XLSX.read(await readFile((await (await download).path())!), { type: 'buffer' })
    const headers = (XLSX.utils.sheet_to_json<unknown[]>(template.Sheets[template.SheetNames[0]], { header: 1 })[0]).map(String)
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([headers, ...Array.from({ length: 500 }, (_, n) => {
      const values: Record<string, string> = { Проект: SMOOTHNESS_PROJECT, Шифр: 'PREVIEW', Линия: `IMP-${n}`, Стык: 'F1', 'Дата сварки': '01.10.2026' }
      return headers.map(header => values[header] ?? '')
    })]), 'Импорт')
    const file = { name: 'smoothness-preview.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) }
    await probe.measure('import:parse-500', async () => { await dialog.locator('input[type=file]').setInputFiles(file); await expect(dialog.getByText(/найдено: 500/)).toBeVisible({ timeout: 60000 }) })
    await probe.measure('import:show-all-500', async () => { await dialog.getByRole('button', { name: 'Все', exact: true }).click(); await expect(dialog.getByText('Строки: 500/500')).toBeVisible() })
    const grid = dialog.locator('[data-import-preview-grid]')
    await probe.scroll('import:vertical', grid); await probe.scroll('import:horizontal', grid, true); await probe.resize('import:resize', grid)
    expect(await grid.locator('.ag-row').count()).toBeLessThan(100)
  } finally { await probe.finish() }
})

test('settings, rules, guide, access and activity: tabs and nested editors', async ({ page }, info) => {
  test.setTimeout(600000)
  const probe = await createSmoothnessProbe(page, info)
  try {
    await page.goto('/settings')
    for (const label of ['Документы', 'Заявки и заключения', 'Данные', 'Системные индексы', 'Правила и проверки', 'Расчет дюймов', 'Процессы контроля']) {
      await probe.measure(`settings:tab:${label}`, async () => { await page.getByRole('main').getByRole('button', { name: label, exact: true }).click() })
      await probe.scroll(`settings:${label}:scroll`, page.getByRole('main'))
      if (['Расчет дюймов', 'Процессы контроля'].includes(label)) {
        await probe.measure(`settings:${label}:matrix-open`, async () => { await page.getByRole('button', { name: /^(Редактировать|Заполнить) справочник$/ }).click(); await expect(page.getByRole('dialog')).toBeVisible() })
        const editor = page.getByRole('dialog')
        await probe.scroll(`settings:${label}:matrix-scroll`, editor)
        const isWdi = label === 'Расчет дюймов'
        if (isWdi) await editor.getByLabel('Толщина 1', { exact: true }).fill('8')
        const diameterLabel = isWdi ? 'Диаметр' : 'Диаметр группы'
        const clipboardText = Array.from({ length: 30 }, (_, index) =>
          [50 + index * 10, ...(isWdi ? [index + 1] : ['0–180', '+', ''])].join('\t'),
        ).join('\n')
        await probe.measure(`settings:${label}:matrix-paste-30`, async () => {
          await editor.getByLabel(`${diameterLabel} 1`, { exact: true }).evaluate((input, text) => {
            const clipboardData = new DataTransfer()
            clipboardData.setData('text/plain', text)
            input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
          }, clipboardText)
          await expect(editor.getByLabel(`${diameterLabel} 30`, { exact: true })).toHaveValue('340')
        })
        const viewport = editor.getByRole('table').locator('..')
        expect(await viewport.evaluate((el, horizontal) => horizontal
          ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight, !isWdi)).toBeGreaterThan(100)
        await probe.scroll(`settings:${label}:matrix-scroll-30`, viewport, !isWdi)
        await editor.getByRole('button', { name: 'Отмена', exact: true }).click()
        await page.getByRole('button', { name: 'Закрыть без сохранения', exact: true }).click()
        await expect(editor).toHaveCount(0)
      }
    }
    await page.goto('/account?tab=rules&section=connections')
    const rules = page.getByRole('treegrid')
    await expect(rules.locator('.ag-row').first()).toBeVisible()
    await probe.scroll('rules:scroll', rules); await probe.resize('rules:resize', rules)
    await page.goto('/account?tab=guide')
    await expect(page.locator('.user-guide-page')).toBeVisible()
    await probe.scroll('guide:scroll', page.getByRole('main'))
    await page.goto('/account?tab=users')
    await probe.measure('access:permissions-open', async () => { await page.getByRole('button', { name: 'Посмотреть права', exact: true }).first().click(); await expect(page.getByRole('dialog')).toBeVisible() })
    await probe.scroll('access:permissions-scroll', page.getByRole('dialog'))
    await page.keyboard.press('Escape')
    await page.goto('/activity')
    const grid = page.getByRole('grid', { name: 'Журнал действий', exact: true })
    await expect(grid.locator('.ag-row').first()).toBeVisible()
    await probe.scroll('activity:scroll', grid); await probe.resize('activity:resize', grid)
    await probe.measure('activity:details-open', async () => { await grid.getByRole('button', { name: 'Подробности', exact: true }).first().click(); await expect(page.getByRole('dialog')).toBeVisible() })
    await probe.scroll('activity:details-scroll', page.getByRole('dialog'))
  } finally { await probe.finish() }
})
