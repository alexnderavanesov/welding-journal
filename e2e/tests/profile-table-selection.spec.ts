import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { withE2eDatabase, E2E_DATABASE_NAME } from '../database'

async function drag(page: Page, start: Locator, end: Locator) {
  await start.scrollIntoViewIfNeeded()
  await end.scrollIntoViewIfNeeded()
  const a = (await start.boundingBox())!, b = (await end.boundingBox())!
  // Near the adjoining row edges also works for the tall illustrated examples.
  await page.mouse.move(a.x + 12, Math.min(a.y + a.height - 6, b.y + b.height - 6))
  await page.mouse.down()
  await page.mouse.move(b.x + 12, b.y + 6, { steps: 12 })
  await page.mouse.up()
}

async function nativeRange(page: Page, table: Locator) {
  const rows = table.locator('tbody > tr, :scope > [role="row"]').filter({
    has: page.locator('td:not([colspan]), [role="cell"]'),
  })
  const first = rows.nth(0).locator(':scope > *').first()
  await drag(page, first, rows.nth(1).locator(':scope > *').nth(1))
  await expect(table.locator('[data-range-cell]')).toHaveCount(4)
  await expect(first).toHaveAttribute('data-range-cell', /anchor/)
  await expect(table.locator('[data-range-cell~="right"][data-range-cell~="bottom"]')).toHaveCSS('background-color', 'rgb(211, 230, 244)')
  const text = await table.evaluate(el => {
    const data = new DataTransfer()
    el.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data }))
    return data.getData('text/plain')
  })
  expect(text).toContain('\t')
  expect(text).toContain('\n')
  await first.click({ position: { x: 8, y: 8 } })
  await expect(table.locator('[data-range-cell]')).toHaveCount(1)
}

test('mouse selects and copies profile grid cells without activating row actions', async ({ page }) => {
  const id = randomUUID()
  const operations = [randomUUID(), randomUUID()]
  await withE2eDatabase(async db => {
    expect((await db.query('select current_database() as name')).rows[0].name).toBe(E2E_DATABASE_NAME)
    await db.query("insert into auth_users(id,name,email,role,status) values($1,'Тест диапазона',$2,'user','active')", [id, id + '@e2e.test'])
    for (const op of operations) {
      await db.query("insert into audit_operations(id,actor_name,action,area,source) values($1,'Проверка выделения','savePstoRepeatWorkflow','psto','application')", [op])
      await db.query("insert into audit_changes(operation_id,entity,entity_id,label,area,kind,changes) values($1,'generated_documents','1','Документ','documents','update',$2)", [op,
        JSON.stringify({ rowCount: { before: 1, after: 2 }, title: { before: 'Первый', after: 'Второй' } })])
    }
  })
  try {
    await page.goto('/account?tab=users')
    const users = page.getByRole('grid', { name: 'Пользователи и права' })
    const rowByIndex = (grid: Locator, n: number, col: string) => grid.locator('.ag-row[row-index="' + n + '"] [col-id="' + col + '"]')
    await rowByIndex(users, 0, 'name').dragTo(rowByIndex(users, 1, 'roleLabel'), { steps: 20 })
    await expect(users.locator('.ag-cell-range-selected')).toHaveCount(4)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.evaluate(() => { navigator.clipboard.writeText = async text => { document.body.dataset.testCopy = text } })
    await page.keyboard.press('ControlOrMeta+c')
    await expect(users.locator('.ag-cell-highlight')).toHaveCount(4)
    await expect(users.locator('.ag-cell-highlight').first()).toHaveCSS('background-color', 'rgb(237, 243, 248)')
    await expect.poll(() => page.locator('body').getAttribute('data-test-copy')).toContain(id + '@e2e.test')
    await users.getByRole('button', { name: 'Настроить права', exact: true }).click()
    const rights = page.getByRole('dialog').getByRole('table')
    const before = await rights.getByRole('checkbox', { checked: true }).count()
    await nativeRange(page, rights)
    expect(await rights.getByRole('checkbox', { checked: true }).count()).toBe(before)
    const checkbox = rights.locator('tbody').getByRole('checkbox').first()
    const checked = await checkbox.isChecked()
    await checkbox.click()
    expect(await checkbox.isChecked()).toBe(!checked)
    await page.getByRole('button', { name: 'Отмена', exact: true }).click()
    await page.goto('/activity')
    const history = page.getByRole('grid', { name: 'Журнал действий' })
    await rowByIndex(history, 1, 'actorName').dragTo(rowByIndex(history, 0, 'createdAt'), { steps: 20 })
    await expect(history.locator('.ag-cell-range-selected')).toHaveCount(4)
    const author = rowByIndex(history, 0, 'actorName')
    await author.click()
    await expect(history.locator('.ag-cell-range-selected')).toHaveCount(1)
    await expect.poll(() => author.evaluate(cell => {
      const style = getComputedStyle(cell)
      return new Set([style.borderTop, style.borderRight, style.borderBottom, style.borderLeft]).size
    })).toBe(1)
    await expect(author).toHaveCSS('border-right-width', '1px')
    await expect(author).not.toHaveCSS('border-right-color', 'rgba(0, 0, 0, 0)')
    await history.getByRole('row').filter({ hasText: 'Проверка выделения' }).first().getByRole('button', { name: 'Подробности' }).click()
    await nativeRange(page, page.getByRole('dialog').getByRole('table', { name: 'Изменения записи' }))
  } finally { await withE2eDatabase(async db => {
    await db.query('delete from audit_changes where operation_id=any($1::text[])', [operations])
    await db.query('delete from audit_operations where id=any($1::text[])', [operations])
    await db.query('delete from auth_users where id=$1', [id])
  }) }
})

test('drag selects rectangles across all system rules table views', async ({ page }) => {
  await page.goto('/account?tab=rules&section=connections')
  const connections = page.getByRole('region', { name: 'Сравнение правил С, У и Т' })
  await connections.locator('.ag-cell[col-id="parameter"]').first().dragTo(connections.locator('.ag-cell[col-id="c"]').nth(1), { steps: 20 })
  await expect(connections.locator('.ag-cell-range-selected')).toHaveCount(4)
  await page.getByRole('tab', { name: 'Параметры проверки' }).click()
  const checks = page.getByRole('tabpanel', { name: 'Параметры проверки' })
  await nativeRange(page, checks.getByRole('table'))
  await checks.getByRole('button', { name: 'Табличный' }).click()
  const references = checks.getByRole('table')
  await expect(references).toHaveCount(3)
  for (const table of await references.all()) await nativeRange(page, table)
  await page.getByRole('tab', { name: 'Назначения и расчёты' }).click()
  const examples = page.getByRole('tabpanel', { name: 'Назначения и расчёты' }).getByRole('table')
  await expect(examples).toHaveCount(5)
  for (const table of await examples.all()) await nativeRange(page, table)
})

test('общие правила С/У/Т сохраняют прямоугольник под мышью и копируют только выбранные столбцы', async ({ page }) => {
  await page.goto('/account?tab=rules&section=connections')
  const grid = page.getByRole('region', { name: 'Сравнение правил С, У и Т' })
  const head = (col: string) => grid.locator(`.ag-header-cell[col-id="${col}"]`)
  const cell = (row: number, col: string) => grid.locator(`.ag-row[row-id="connection-rule-${row}"] .ag-cell[col-id="${col}"]`)
  async function point(row: number, col: string) {
    const h = (await head(col).boundingBox())!, r = (await cell(row, 'parameter').boundingBox())!
    return { x: h.x + h.width / 2, y: r.y + r.height / 2 }
  }
  async function checkEdges(rows: number[], left: string, right: string) {
    const a = (await head(left).boundingBox())!, b = (await head(right).boundingBox())!
    for (const row of rows) {
      const selected = grid.locator(`.ag-row[row-id="connection-rule-${row}"] .ag-cell-range-selected`)
      await expect.poll(() => selected.evaluateAll(cells => {
        const boxes = cells.map(cell => cell.getBoundingClientRect())
        return [Math.round(Math.min(...boxes.map(box => box.left))), Math.round(Math.max(...boxes.map(box => box.right)))]
      })).toEqual([Math.round(a.x), Math.round(b.x + b.width)])
    }
  }
  await cell(6, 'parameter').scrollIntoViewIfNeeded()
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { document.body.dataset.testCopy = text } })
  const start = await point(1, 'parameter'), c = await point(6, 'c'), u = await point(6, 'u')
  await page.mouse.move(start.x, start.y); await page.mouse.down()
  await page.mouse.move(c.x, c.y, { steps: 15 })
  await checkEdges([1, 2, 3, 4, 5, 6], 'parameter', 'c')
  await page.screenshot({ path: test.info().outputPath('shared-rules-selection.png') })
  // Move sideways inside the same displayed rule while still holding the button.
  await page.mouse.move(u.x, u.y, { steps: 8 })
  await checkEdges([1, 2, 3, 4, 5, 6], 'parameter', 'u')
  await page.mouse.up()
  await page.keyboard.press('ControlOrMeta+c')
  await expect(cell(2, 'u')).toHaveCSS('background-color', 'rgb(237, 243, 248)')
  await expect.poll(() => page.locator('body').getAttribute('data-test-copy')).toContain('Размеры соединения\tD1/T1 и D2/T2\tD1/T1 и D2/T2')
  // Start in the У half of the shared label, drag upward and copy just У.
  const top = await point(1, 'u')
  await page.mouse.move(u.x, u.y); await page.mouse.down(); await page.mouse.move(top.x, top.y, { steps: 15 }); await page.mouse.up()
  await checkEdges([1, 2, 3, 4, 5, 6], 'u', 'u')
  await page.keyboard.press('ControlOrMeta+c')
  await expect.poll(() => page.locator('body').getAttribute('data-test-copy')).toMatch(/^Угловые соединения\r?\nТипы У из справочника\r?\n[^\t]+$/)

  await page.getByRole('textbox', { name: 'Поиск правил соединений' }).fill('Где объяснена проверка допуска')
  await expect(cell(33, 'parameter')).toBeVisible()
  await cell(33, 't').click({ position: { x: 14, y: 8 } })
  await checkEdges([33], 't', 't')
  const link = grid.getByRole('link', { name: 'Параметры проверки' })
  await expect(link).toHaveCount(1)
  // Keep the single link centred across all three columns after a manual resize.
  const handle = (await head('c').locator('.ag-header-cell-resize').boundingBox())!
  const oldWidth = (await head('c').boundingBox())!.width
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 12); await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 + 72, handle.y + 12, { steps: 8 }); await page.mouse.up()
  await expect.poll(async () => (await head('c').boundingBox())!.width).toBeGreaterThan(oldWidth + 40)
  await expect.poll(async () => {
    const l = (await link.boundingBox())!, a = (await head('c').boundingBox())!, b = (await head('t').boundingBox())!
    return Math.abs(l.x + l.width / 2 - (a.x + b.x + b.width) / 2)
  }).toBeLessThan(2)
  await link.click()
  await expect(page.getByRole('tab', { name: 'Параметры проверки' })).toHaveAttribute('aria-selected', 'true')
})
