import { expectGridCopyFlash } from '../grid-copy-feedback'
import { expect, test, type Page } from '@playwright/test'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { WELD_FIELDS } from '../../src/lib/weld-fields'
import { rpcName } from '../rpc'

const PROJECT = 'E2E journal multi-range copy'
test.beforeAll(() => withLineProgramFixture(db => db.query(`insert into weld_joints(project_title,subtitle_code,line,joint)
  select $1,'COPY','COPY-LINE','C'||lpad(n::text,3,'0') from generate_series(1,350) n`, [PROJECT])))
test.afterAll(() => cleanupLineProgramProjects([PROJECT]))
test.beforeEach(async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Native clipboard permission is tested in Chrome; deferred-item cancellation also has unit coverage.')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(hidden => localStorage.setItem('welding-report-view:v1:weldingJournal', JSON.stringify({
    activePreset: 'custom', hiddenFieldKeys: hidden, customHiddenFieldKeys: hidden, collapsedSections: [], savedViews: [],
  })), WELD_FIELDS.filter(field => !['joint', 'line', 'subtitleCode'].includes(field.key)).map(field => field.key))
  await page.goto('/journal')
  await page.getByRole('searchbox').fill(PROJECT)
  await expect(page.getByText('Найдено: 350', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'C001', exact: true })).toBeVisible()
  await page.waitForLoadState('networkidle')
})
async function select(page: Page, ranges: { first: number; last: number; columns: string[] }[]) {
  await page.evaluate(ranges => {
    const root = document.querySelector('.ag-root-wrapper')!
    const key = Object.keys(root).find(key => key.startsWith('__reactFiber'))!
    let fiber = (root as any)[key]
    while (fiber && !fiber.stateNode?.api?.addCellRange) fiber = fiber.return
    if (!fiber) throw new Error('Missing grid API')
    const api = fiber.stateNode.api
    api.setFocusedCell(0, 'joint'); api.clearCellSelection()
    for (const range of ranges) api.addCellRange({ rowStartIndex: range.first, rowEndIndex: range.last, columns: range.columns })
  }, ranges)
}
async function copied(page: Page) {
  return page.evaluate(async () => (await navigator.clipboard.readText()).replaceAll('\r\n', '\n'))
}

test('separate ranges copy only values, including unloaded rows', async ({ page }) => {
  await select(page, [{ first: 95, last: 105, columns: ['joint'] }, { first: 120, last: 121, columns: ['subtitleCode'] }])
  await expect(page.getByText('Количество: 13', { exact: true })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+c')
  await expect.poll(() => copied(page)).toBe(Array.from({ length: 11 }, (_, i) => `C${String(i + 96).padStart(3, '0')}`).join('\n') + '\nCOPY\nCOPY')
})
test('only copied visible cells flash after the clipboard completes', async ({ page }) => {
  await select(page, [{ first: 0, last: 0, columns: ['joint'] }, { first: 1, last: 1, columns: ['line'] }])
  await page.evaluate(() => {
    navigator.clipboard.write = async items => {
      await (await items[0].getType('text/plain')).text()
      document.body.dataset.pendingCopy = 'yes'
      await new Promise<void>(resolve => document.addEventListener('finish-test-copy', () => resolve(), { once: true }))
    }
  })
  const cell = page.locator('.ag-row[row-index="0"] .ag-cell[col-id="joint"]')
  await page.keyboard.press('ControlOrMeta+c')
  await expect(page.locator('body')).toHaveAttribute('data-pending-copy', 'yes')
  expect(await cell.evaluate(el => el.getAnimations().some(a => a.id === 'grid-copy'))).toBe(false)
  await page.evaluate(() => document.dispatchEvent(new Event('finish-test-copy')))
  await expectGridCopyFlash(cell)
  await expectGridCopyFlash(page.locator('.ag-row[row-index="1"] .ag-cell[col-id="line"]'))
  expect(await page.locator('.ag-root').evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.id === 'grid-copy').length)).toBe(2)
  await expect.poll(() => cell.evaluate(el => el.getAnimations().some(a => a.id === 'grid-copy'))).toBe(false)
})

test('Russian Windows Ctrl+C copies the complete unloaded range once', async ({ page, context }) => {
  await select(page, [{ first: 95, last: 105, columns: ['joint'] }])
  await page.evaluate(() => navigator.clipboard.writeText('UNCHANGED'))
  const calls: string[] = []
  page.on('request', request => { if (rpcName(request.url()).startsWith('copyJournalGridRange_')) calls.push(request.url()) })
  const keyboard = await context.newCDPSession(page)
  await keyboard.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'с', code: 'KeyC', modifiers: 2, windowsVirtualKeyCode: 67 })
  await keyboard.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'с', code: 'KeyC', modifiers: 2, windowsVirtualKeyCode: 67, autoRepeat: true })
  await keyboard.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'с', code: 'KeyC', modifiers: 2, windowsVirtualKeyCode: 67 })
  await expect.poll(() => copied(page)).toBe(Array.from({ length: 11 }, (_, i) => `C${String(i + 96).padStart(3, '0')}`).join('\n'))
  expect(calls).toHaveLength(1)
  await keyboard.detach()
})
test('keyboard layout matrix and context menu copy the same range without pregranted write permission', async ({ page, context }) => {
  await select(page, [{ first: 95, last: 105, columns: ['joint'] }])
  const expected = Array.from({ length: 11 }, (_, i) => `C${String(i + 96).padStart(3, '0')}`).join('\n')
  const requests: string[] = []
  page.on('request', request => { if (rpcName(request.url()).startsWith('copyJournalGridRange_')) requests.push(request.url()) })
  await page.evaluate(() => {
    const original = navigator.clipboard.write.bind(navigator.clipboard)
    ;(window as any).completedCopies = 0
    navigator.clipboard.write = async items => { await original(items); (window as any).completedCopies++ }
  })
  const keyboard = await context.newCDPSession(page)
  const keys = [
    { key: 'c', code: 'KeyC', modifiers: 2 }, { key: 'C', code: 'KeyC', modifiers: 2 },
    { key: 'с', code: 'KeyC', modifiers: 2 }, { key: 'С', code: 'KeyC', modifiers: 2 },
    { key: 'c', code: 'KeyC', modifiers: 4 }, { key: 'с', code: 'KeyC', modifiers: 4 },
    { key: 'с', code: '', modifiers: 2 }, { key: 'С', code: '', modifiers: 4 },
  ]
  for (const [index, key] of keys.entries()) {
    await page.evaluate(() => navigator.clipboard.writeText('NOT-COPIED'))
    await context.clearPermissions()
    await keyboard.send('Input.dispatchKeyEvent', { type: 'keyDown', ...key, windowsVirtualKeyCode: 67 })
    await keyboard.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key, windowsVirtualKeyCode: 67 })
    // Observe the real OS write completing before granting read access to verify its contents.
    await expect.poll(() => page.evaluate(() => (window as any).completedCopies)).toBe(index + 1)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    expect(await copied(page)).toBe(expected)
    expect(requests).toHaveLength(index + 1)
  }
  await keyboard.detach()
  await page.locator('.ag-row[row-index="0"] .ag-cell[col-id="joint"]').click({ button: 'right' })
  await page.evaluate(() => navigator.clipboard.writeText('NOT-COPIED'))
  await context.clearPermissions()
  await page.getByRole('button', { name: 'Копировать выделенные ячейки', exact: true }).click()
  await expect.poll(() => page.evaluate(() => (window as any).completedCopies)).toBe(keys.length + 1)
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  expect(await copied(page)).toBe(expected)
  expect(requests).toHaveLength(keys.length + 1)
})
test('copy keeps native text selection in filters and reports denied clipboard access', async ({ page }) => {
  const search = page.getByRole('searchbox')
  await search.focus(); await search.selectText()
  await page.keyboard.press('ControlOrMeta+c')
  await expect.poll(() => copied(page)).toBe(PROJECT)
  await select(page, [{ first: 0, last: 1, columns: ['joint'] }])
  await page.evaluate(() => {
    navigator.clipboard.write = async () => { throw new DOMException('Clipboard permission denied', 'NotAllowedError') }
  })
  await page.keyboard.press('ControlOrMeta+c')
  await expect(page.getByText(/Браузер не разрешил копирование/)).toBeVisible()
  expect(await page.locator('.ag-root').evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.id === 'grid-copy').length)).toBe(0)
  await expect(page.getByText('Копируем…', { exact: true })).toHaveCount(0)
  expect(await copied(page)).toBe(PROJECT)
})
test('copy from an outdated selection offers a table refresh and can be retried without reloading the page', async ({ page }) => {
  await select(page, [{ first: 0, last: 1, columns: ['joint'] }])
  await expect(page.getByText('Количество: 2', { exact: true })).toBeVisible()
  await page.evaluate(() => navigator.clipboard.writeText('KEEP-CLIPBOARD'))
  let navigations = 0
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++ })
  await withLineProgramFixture(db => db.query('update weld_joints set isometry=$1 where project_title=$2 and joint=$3', ['Changed elsewhere', PROJECT, 'C001']))
  await page.keyboard.press('ControlOrMeta+c')
  await expect(page.getByText('Данные журнала изменились. Обновите таблицу и повторите действие.', { exact: true })).toBeVisible()
  expect(await copied(page)).toBe('KEEP-CLIPBOARD')

  await page.getByRole('button', { name: 'Обновить таблицу', exact: true }).click()
  await expect(page.getByText('Есть обновления', { exact: true })).toBeHidden()
  await expect(page.locator('.journal-grid-frame')).toHaveAttribute('aria-busy', 'false')
  await select(page, [{ first: 0, last: 1, columns: ['joint'] }])
  await page.keyboard.press('ControlOrMeta+c')
  await expect.poll(() => copied(page)).toBe('C001\nC002')
  expect(navigations).toBe(0)
})
test('compatible overlapping ranges copy each row once in first-selection order', async ({ page }) => {
  await select(page, [{ first: 2, last: 3, columns: ['joint'] }, { first: 0, last: 4, columns: ['joint'] }])
  await expect(page.getByText('Количество: 5', { exact: true })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+c')
  await expect.poll(() => copied(page)).toBe('C003\nC004\nC001\nC002\nC005')
})
test('same rows with different columns merge in displayed column order', async ({ page }) => {
  await select(page, [{ first: 0, last: 1, columns: ['subtitleCode'] }, { first: 0, last: 1, columns: ['joint'] }])
  await expect(page.getByText('Количество: 4', { exact: true })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+c')
  await expect.poll(() => copied(page)).toBe('C001\tCOPY\nC002\tCOPY')
})
test('changing the filter cancels pending copy without replacing the clipboard', async ({ page }) => {
  let started = false, release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.evaluate(() => navigator.clipboard.writeText('KEEP-CLIPBOARD'))
  await page.route('**/_serverFn/**', async route => {
    if (rpcName(route.request().url()).startsWith('copyJournalGridRange_')) { started = true; await gate }
    await route.continue().catch(() => {}) // The intentional abort may win the race.
  })
  try {
    await select(page, [{ first: 0, last: 349, columns: ['joint'] }])
    await page.keyboard.press('ControlOrMeta+c')
    await expect.poll(() => started).toBe(true)
    await page.getByRole('searchbox').fill(`${PROJECT} missing`)
    await expect(page.getByText('Найдено: 0', { exact: true })).toBeVisible()
    release()
    await page.waitForLoadState('networkidle')
    expect(await copied(page)).toBe('KEEP-CLIPBOARD')
    await expect(page.getByText('Копируем…', { exact: true })).toHaveCount(0)
  } finally { release() }
})
