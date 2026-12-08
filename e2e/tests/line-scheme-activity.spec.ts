import { expect, test, type Locator } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { withE2eDatabase, E2E_DATABASE_NAME } from '../database'
import { filterSchemeProject } from '../line-scheme-grid'
import { schemeFixtureCleanup } from '../line-scheme-fixtures'
import { rpcName } from '../rpc'
import { auditSqlSnapshot } from '../audit-sql'

const trackProject = schemeFixtureCleanup(test)

async function timedSave(dialog: Locator) {
  const button = dialog.getByRole('button', { name: /^Сохранить/ })
  await expect(button).toBeEnabled()
  await expect(dialog.getByText('Разметка сохранена', { exact: true })).toHaveCount(0)
  await button.evaluate(element => {
    element.addEventListener('click', () => {
      performance.clearMarks('scheme-save-click')
      performance.clearMarks('scheme-save-visible')
      performance.mark('scheme-save-click')
      const frame = () => {
        if (element.closest<HTMLElement>('[role="dialog"]')?.innerText.includes('Разметка сохранена')) {
          performance.mark('scheme-save-visible')
        } else requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    }, { once: true, capture: true })
  })
  await button.click()
  await expect(dialog.getByText('Разметка сохранена', { exact: true })).toBeVisible()
  await expect.poll(() => button.evaluate(() => performance.getEntriesByName('scheme-save-visible').length)).toBe(1)
  return button.evaluate(() => performance.measure('scheme-save', 'scheme-save-click', 'scheme-save-visible').duration)
}

test('сохранения одной и двадцати точек на трёх листах видны в журнале действий', async ({ page }, info) => {
  const project = 'Разметка ' + info.repeatEachIndex
  trackProject(info, project)
  await withE2eDatabase(async db => {
    expect((await db.query('select current_database() as name')).rows[0].name).toBe(E2E_DATABASE_NAME)
    const { rows: [line] } = await db.query("insert into line_programs(project_title, subtitle_code, line) values ($1,'ACT','Л-21') returning id", [project])
    await db.query(`insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint,officiality,revision_actuality,connection_type)
      select $1,$2,'ACT','Л-21','S'||n,'действующий','актуальная','С17' from generate_series(1,22) n`, [line.id, project])
    await db.query("insert into weld_joint_program_states(weld_joint_id,kind,physical_root_id) select id,'primary',id from weld_joints where line_program_id=$1", [line.id])
  })
  const pdf = await PDFDocument.create()
  for (let sheet = 0; sheet < 3; sheet++) pdf.addPage([842,595])
  await page.goto('/line-schemes')
  await filterSchemeProject(page, project)
  const registryRow = page.getByRole('row').filter({ hasText: project })
  const chooser = page.waitForEvent('filechooser')
  await registryRow.getByRole('button', { name: 'Загрузить PDF', exact: true }).click()
  await (await chooser).setFiles({ name: 'Монтаж.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) })
  await page.getByRole('dialog').getByRole('button', { name: 'Загрузить PDF', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Схема линии Л-21', exact: true })
  const saves: string[] = []
  page.on('request', request => {
    if (rpcName(request.url()).startsWith('saveLineSchemePoints')) saves.push(new URL(request.url()).pathname.split('/').at(-1)!)
  })
  async function place(n: number, sheet: number, slot: number) {
    await dialog.getByRole('button', { name: 'S' + n, exact: true }).click()
    await dialog.locator('[data-scheme-point-layer="' + sheet + '"]').click({ position: { x: 65 + slot % 4 * 120, y: 80 + Math.floor(slot / 4) * 90 } })
  }
  async function save(points: number) {
    const before = await auditSqlSnapshot()
    const requests = saves.length
    const ms = await timedSave(dialog)
    const after = await auditSqlSnapshot()
    expect(saves.length - requests).toBe(1)
    const id = saves.at(-1)!
    const sql = (after?.rpcStatements?.[id] ?? 0) - (before?.rpcStatements?.[id] ?? 0)
    const gate = (after?.rpcReleaseReadinessStatements?.[id] ?? 0) - (before?.rpcReleaseReadinessStatements?.[id] ?? 0)
    console.log(JSON.stringify({ points, ms, ...(after && { sql, gate }) }))
  }
  await place(1, 1, 7)
  await save(1)
  let n = 2
  for (const [index, count] of [5, 7, 8].entries()) {
    if (index) await dialog.getByRole('button', { name: 'Следующий лист' }).click()
    for (let slot = 0; slot < count; slot++) await place(n++, index + 1, slot)
  }
  await save(20)
  await place(22, 3, 8)
  await dialog.getByRole('button', { name: 'Закрыть схему', exact: true }).click()
  await page.getByRole('button', { name: 'Закрыть без сохранения' }).click()
  await registryRow.getByRole('button', { name: 'Монтаж', exact: true }).click()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(6)
  for (const count of [7, 8]) {
    await dialog.getByRole('button', { name: 'Следующий лист' }).click()
    await expect(dialog.locator('[data-scheme-point]')).toHaveCount(count)
  }
  await dialog.getByRole('button', { name: 'Закрыть схему', exact: true }).click()
  await page.goto('/activity')
  const rows = page.getByRole('grid', { name: 'Журнал действий' }).getByRole('row').filter({ hasText: project + ' · ACT · Л-21 · Монтаж.pdf' })
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Владелец E2E')
  await expect(rows.first()).toContainText('Сохранение разметки')
  await expect(rows.first().locator('[col-id="createdAt"]')).toHaveText(/\d{2}\.\d{2}\.\d{4}/)
  await rows.first().getByRole('button', { name: 'Подробности' }).click()
  await expect(page.getByRole('dialog', { name: 'Сохранение разметки' })).toContainText('Схема · ' + project + ' · ACT · Л-21 · Монтаж.pdf')
})
