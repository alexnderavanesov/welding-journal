import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { buildWeldColumnValueFilter } from '../../src/lib/weld-table-filtering'
import { completeAccountLink, inviteAccount } from '../../src/server/account-management'
import { latestE2eToken, resetE2eAccountFixtureLimits } from '../authentication'
import { withLineProgramFixture } from '../line-program-fixtures'
import { deserializeRpcPayload, rpcName } from '../rpc'
import { asE2eOwner } from '../with-owner-access'

const reports = [
  { path: '/journal', grid: 'weldingJournal' },
  { path: '/lnk', grid: 'lnk' },
  { path: '/psto', grid: 'heatTreatment' },
] as const
const needle = 'VIEW-SHARED-A'
const other = 'VIEW-SHARED-B'
const selected = { line: buildWeldColumnValueFilter([needle]), search: needle }
const viewName = 'Смена на линии А'

async function settings(page: Page) {
  await page.getByRole('button', { name: 'Настроить вид', exact: true }).click()
  return page.getByRole('dialog', { name: /^Настройка вида/ })
}

test('three reports restore the personal view and share its server filters with a different reader', async ({ page, browser, baseURL }) => {
  test.setTimeout(180_000)
  const project = 'Личные виды E2E ' + randomUUID()
  const email = 'named-view-' + randomUUID() + '@e2e.test'
  const password = 'Views' + randomUUID() + '!'
  await resetE2eAccountFixtureLimits()
  await asE2eOwner(inviteAccount, 'welding.view')({
    name: 'Читатель сохранённых видов', email, title: '', role: 'user', permissions: ['welding.view', 'lnk.view', 'psto.view'],
  })
  await completeAccountLink({ token: await latestE2eToken(), kind: 'invite', password })
  const reader = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  try {
    expect((await reader.request.post('/api/auth/sign-in/email', { data: { email, password }, headers: { origin: baseURL! } })).ok()).toBe(true)
    await withLineProgramFixture(db => db.query(`
      insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,officiality,revision_actuality,connection_type,has_vik,psto_required)
      values ($1,'VIEW',$2,'F80101','2026-09-01','действующий','актуальная','С17','да','да'),
             ($1,'VIEW',$3,'F80102','2026-09-01','действующий','актуальная','С17','да','да')`, [project, needle, other]))
    for (const report of reports) await test.step(report.path, async () => {
      await page.goto(report.path + '?' + new URLSearchParams({ filters: JSON.stringify(selected) }))
      const frame = page.locator(`[data-weld-report-grid="${report.grid}"] .journal-grid-frame`)
      const cell = (p: Page, joint: string) => p.locator('.journal-grid-frame .ag-row:not(.ag-row-group) .ag-cell[col-id="joint"]').getByText(joint, { exact: true })
      await expect(cell(page, 'F80101')).toBeVisible()
      let panel = await settings(page)
      await panel.getByRole('tab', { name: 'Темы' }).click()
      await panel.getByRole('radio', { name: /Нейтральная/ }).click()
      await panel.getByRole('tab', { name: 'Мои виды' }).click()
      await panel.getByRole('textbox', { name: 'Название вида' }).fill(viewName)
      await panel.getByRole('button', { name: 'Сохранить', exact: true }).click()
      await expect(panel.getByRole('status')).toHaveText('Вид сохранён')
      await panel.getByRole('tab', { name: 'Темы' }).click()
      await panel.getByRole('radio', { name: /Светлая/ }).click()
      await panel.getByRole('button', { name: 'Закрыть настройки вида' }).click()

      // The unnamed history entry has different rows and a different theme.
      await page.locator('[data-journal-toolbar]').getByRole('button', { name: 'Сбросить', exact: true }).click()
      await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(other)
      await expect(cell(page, 'F80102')).toBeVisible()
      await expect.poll(() => JSON.parse(new URL(page.url()).searchParams.get('filters') ?? '{}')).toEqual({ search: other })
      const before = page.url()
      const profileBeforeApplying = await page.context().storageState()
      panel = await settings(page)
      await panel.getByRole('tab', { name: 'Мои виды' }).click()
      await panel.getByRole('button', { name: /^Смена на линии А Фильтров:/ }).click()
      await expect(frame).toHaveClass(/journal-theme-balham/)
      await expect(cell(page, 'F80101')).toBeVisible()
      await expect(cell(page, 'F80102')).toHaveCount(0)
      await expect.poll(() => new URL(page.url()).searchParams.get('view')).toMatch(/^view-/)
      const copied = page.url()
      expect(JSON.parse(new URL(copied).searchParams.get('filters')!)).toEqual(selected)

      await page.goBack()
      await expect(page).toHaveURL(before)
      await expect(frame).toHaveClass(/journal-theme-quartz/)
      await expect(cell(page, 'F80102')).toBeVisible()
      await page.goForward()
      await expect(page).toHaveURL(copied)
      await expect(frame).toHaveClass(/journal-theme-balham/)
      await expect(cell(page, 'F80101')).toBeVisible()

      const owner = await browser.newContext({ baseURL, storageState: profileBeforeApplying })
      try {
        const cold = await owner.newPage()
        await cold.goto(copied)
        await expect(cold.locator('.journal-grid-frame')).toHaveClass(/journal-theme-balham/)
        await expect(cell(cold, 'F80101')).toBeVisible()
        await expect(cell(cold, 'F80102')).toHaveCount(0)
      } finally { await owner.close() }

      const colleague = await reader.newPage()
      const reads: Array<Record<string, string>> = []
      colleague.on('request', request => {
        if (!rpcName(request.url()).startsWith('readJournalGrid')) return
        const data = (deserializeRpcPayload(request.postData()!) as { data: { columnFilters: Record<string, string> } }).data
        reads.push(data.columnFilters)
      })
      try {
        await colleague.goto(copied)
        await expect(colleague.getByText(/сохранённый вид таблицы недоступен в вашем профиле/)).toBeVisible()
        await expect(cell(colleague, 'F80101')).toBeVisible()
        await expect(cell(colleague, 'F80102')).toHaveCount(0)
        await expect(colleague.locator('.journal-grid-frame')).toHaveClass(/journal-theme-quartz/)
        expect(reads.length).toBeGreaterThan(0)
        for (const filters of reads) expect(filters).toMatchObject(selected)
      } finally { await colleague.close() }

      panel = await settings(page)
      await panel.getByRole('tab', { name: 'Мои виды' }).click()
      await panel.getByRole('button', { name: 'Удалить вид ' + viewName }).click()
      await panel.getByRole('button', { name: 'Закрыть настройки вида' }).click()
      await expect.poll(() => new URL(page.url()).searchParams.has('view')).toBe(false)
      await expect(frame).toHaveClass(/journal-theme-balham/)
      await expect(cell(page, 'F80101')).toBeVisible()
    })
  } finally {
    await reader.close()
    await withLineProgramFixture(async db => {
      await db.query('delete from weld_joints where project_title=$1', [project])
      await db.query('delete from auth_users where email=$1', [email])
    })
  }
})
