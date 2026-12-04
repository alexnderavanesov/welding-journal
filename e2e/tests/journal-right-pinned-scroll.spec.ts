import { expect, test } from '@playwright/test'
import { WELD_FIELDS } from '../../src/lib/weld-fields'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'

const project = 'E2E закрепление справа'
const pinned = ['jointNextAction', 'dispatcherTasks', 'finalStatus']

// Headless Chrome normally hides scrollbars, concealing the Windows layout change.
if (process.env.E2E_BROWSER !== 'webkit') {
  test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'], args: ['--disable-features=OverlayScrollbar,FluentOverlayScrollbar'] } })
}

test.afterEach(async ({ page }) => {
  await page.close()
  await cleanupLineProgramProjects([project])
})

test('right-pinned headers and cells stay aligned when the last joint fits on screen', async ({ page }) => {
  await withLineProgramFixture(db => db.query(`insert into weld_joints (project_title,subtitle_code,line,joint,weld_date)
    select $1,'PIN',case when n = 18 then 'OTHER-LINE' else 'PIN-LINE' end,'PIN-J'||n,date '2026-07-01'
    from generate_series(1,18) n`, [project]))
  const fields = ['line', 'joint', 'weldDate', 'projectTitle', 'subtitleCode', 'materialGroup', 'weldingMethod', 'isometry', ...pinned]
  await page.addInitScript(({ fields, pinned, hidden }) => {
    localStorage.setItem('welding-journal-ag-grid:v1', JSON.stringify({
      appearance: { density: 'compact', wrapText: true },
      columns: fields.map(colId => ({ colId, width: 200, pinned: pinned.includes(colId) ? 'right' : colId === 'line' ? 'left' : null })),
    }))
    localStorage.setItem('welding-report-view:v1:weldingJournal', JSON.stringify({
      activePreset: 'custom', hiddenFieldKeys: hidden, customHiddenFieldKeys: hidden, collapsedSections: [], savedViews: [],
    }))
  }, { fields, pinned, hidden: WELD_FIELDS.map(field => field.key).filter(key => !fields.includes(key)) })
  await page.setViewportSize({ width: 1744, height: 640 })
  await page.goto('/journal')
  await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill('PIN-LINE')
  await expect(page.getByText('Найдено: 17', { exact: true })).toBeVisible()
  const grid = page.locator('.journal-grid-frame')
  await expect(grid).toHaveAttribute('aria-busy', 'false')
  const viewport = grid.locator('.ag-grid-viewport')
  const height = await page.locator('.journal-page-track').evaluate(track =>
    document.documentElement.scrollHeight - Math.round((track.getBoundingClientRect().top + scrollY) / 2))
  await page.setViewportSize({ width: 1744, height })
  const overflow = () => viewport.evaluate(el => el.querySelector('.ag-grid-scrollable-area')!.clientHeight - el.clientHeight)
  await expect.poll(overflow).toBeGreaterThan(5)
  const positions = () => grid.evaluate((el, ids) => ids.flatMap(id => {
    const selector = `.ag-grid-pinned-right-cells [col-id="${id}"]`
    return ['.ag-header', '.ag-row[row-index="8"]'].map(parent =>
      el.querySelector(`${parent} ${selector}`)!.getBoundingClientRect().left)
  }), pinned)
  const start = await positions()
  for (let i = 0; i < start.length; i += 2) expect(start[i]).toBeCloseTo(start[i + 1], 0)
  await page.mouse.move(900, 520)
  for (let pass = 0; pass < 2; pass++) {
    await page.mouse.wheel(0, 1200)
    await expect.poll(overflow).toBeLessThanOrEqual(1)
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0)
    expect(await positions()).toEqual(start)
    await page.mouse.wheel(0, -1200)
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
    await expect.poll(overflow).toBeGreaterThan(5)
    expect(await positions()).toEqual(start)
  }
})
