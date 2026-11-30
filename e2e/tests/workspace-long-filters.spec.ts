import { expect, test } from '@playwright/test'
import { withLineProgramFixture, cleanupLineProgramProjects } from '../line-program-fixtures'
import { deserializeRpcPayload, rpcName } from '../rpc'
import { workspaceParams } from '../../src/lib/workspace-address'
import { parseWeldColumnChoiceFilter } from '../../src/lib/weld-column-choice-filter'

const values = Array.from({ length: 250 }, (_, i) => 'Линия-секции-' + String(i + 1).padStart(4, '0'))
const fixtureProject = (browser: string) => 'E2E длинные ссылки ' + browser

test.beforeAll(async ({}, info) => {
  const lines = [...values, 'Отдельная линия']
  await withLineProgramFixture(db => db.query(`insert into weld_joints
    (project_title,subtitle_code,line,joint,weld_date,connection_type,officiality,revision_actuality)
    select $1,'LONG',line,'F'||(901000+n),'2026-08-15','С17','действующий','актуальная'
    from unnest($2::text[]) with ordinality as selected(line,n)`, [fixtureProject(info.project.name), lines]))
})
test.afterAll(async ({}, info) => { await cleanupLineProgramProjects([fixtureProject(info.project.name)]) })

test('журнал: 250 найденных кириллических значений передаются коллеге и применяются в первом чтении после открытия и reload', async ({ page, browser, baseURL }, info) => {
  const filters = { search: fixtureProject(info.project.name) }
  await page.goto('/journal?' + new URLSearchParams({ filters: JSON.stringify(filters) }))
  const count = (n: number) => page.getByText('Найдено: ' + n, { exact: true })
  await expect(count(251)).toBeVisible()
  const header = page.locator('.ag-header-cell[col-id="line"] .ag-header-cell-filter-button')
  await header.click()
  const dialog = page.getByRole('dialog', { name: 'Фильтр: Линия' })
  await dialog.getByLabel('Найти значение фильтра').fill('Линия-секции-')
  await expect(dialog.getByRole('checkbox', { name: /Линия-секции-0001/ })).toBeVisible()
  await dialog.getByRole('button', { name: 'Выбрать найденные', exact: true }).click()
  await expect(count(250)).toBeVisible()
  const link = new URL(page.url())
  const criteria = JSON.parse(workspaceParams(link).get('filters') ?? '{}')
  expect(parseWeldColumnChoiceFilter(criteria.line)?.values.sort()).toEqual(values)
  expect(('/journal?' + new URLSearchParams({ filters: JSON.stringify(criteria) })).length).toBeGreaterThan(16384)
  expect((link.pathname + link.search).length).toBeLessThanOrEqual(4096)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  const colleague = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  try {
    const login = await colleague.request.post('/api/auth/sign-in/email', { data: { email: 'owner@e2e.test',
      password: process.env.E2E_AUTH_PASSWORD }, headers: { origin: baseURL! } })
    expect(login.ok()).toBe(true)
    const fresh = await colleague.newPage()
    const reads: (string | undefined)[] = []
    fresh.on('request', request => {
      if (!rpcName(request.url()).startsWith('readJournalGrid_')) return
      const { data } = deserializeRpcPayload(request.postData()!) as { data: { columnFilters?: { line?: string } } }
      reads.push(data.columnFilters?.line)
    })
    for (const action of [() => fresh.goto(link.href), () => fresh.reload()]) {
      reads.length = 0
      expect((await action())?.ok()).toBe(true)
      await expect(fresh.getByText('Найдено: 250', { exact: true })).toBeVisible()
      expect(reads.length).toBeGreaterThan(0)
      expect(reads.every(value => value === criteria.line)).toBe(true)
    }
  } finally { await colleague.close() }
  await header.click()
  await dialog.getByRole('button', { name: 'Сбросить фильтр', exact: true }).click()
  await expect(count(251)).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
  await page.goBack()
  await expect(count(250)).toBeVisible()
  expect(page.url()).toBe(link.href)
  await page.goForward()
  await expect(count(251)).toBeVisible()
})

test('полинейная сводка: большой AG Set Filter сохраняет точный отбор в адресе и истории', async ({ page, context }, info) => {
  await page.goto('/statistics?' + new URLSearchParams({ tab: 'lineSummary', project: fixtureProject(info.project.name) }))
  const lineCount = page.getByText('Линий всего', { exact: true }).locator('..')
  await expect(lineCount).toContainText('251')
  const header = page.locator('[data-statistics-grid="lines"] .ag-header-cell[col-id="line"] .ag-header-cell-filter-button')
  await header.click()
  const popup = page.locator('.ag-filter').filter({ visible: true })
  await popup.getByRole('checkbox', { name: 'Выбрать все', exact: true }).uncheck()
  await popup.getByRole('textbox').fill('Линия-секции-')
  // AG's standard Set Filter keeps the «Выбрать все» caption while its
  // selection applies to every value matching the current mini-filter.
  await popup.getByRole('checkbox', { name: 'Выбрать все', exact: true }).check()
  await popup.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(lineCount).toContainText('250')
  const link = new URL(page.url())
  const model = JSON.parse(workspaceParams(link).get('gridFilters') ?? '{}')
  expect(model.line.values.sort()).toEqual(values)
  expect(new URLSearchParams({ gridFilters: JSON.stringify(model) }).toString().length).toBeGreaterThan(16384)
  expect((link.pathname + link.search).length).toBeLessThanOrEqual(4096)
  const fresh = await context.newPage()
  try {
    expect((await fresh.goto(link.href))?.ok()).toBe(true)
    await expect(fresh.getByText('Линий всего', { exact: true }).locator('..')).toContainText('250')
  } finally { await fresh.close() }
  await page.goBack()
  await expect(lineCount).toContainText('251')
  await page.goForward()
  await expect(lineCount).toContainText('250')
})
