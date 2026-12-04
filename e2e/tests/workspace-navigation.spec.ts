import { writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { createSmoothnessProbe } from '../smoothness-probe'
import { rpcName, serializeRpcPayload } from '../rpc'
import { withLineProgramFixture } from '../line-program-fixtures'

const searchBox = (page: Page) => page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' })
const rootGrid = '[data-weld-report-grid] .ag-root-wrapper'

test('inconsistent row count stops block requests until the operator retries', async ({ page }) => {
  let broken = true, reads = 0
  const isJournalRead = (name: string) => name.startsWith('readJournalGrid_') || name.startsWith('readJournalGridBlocks_')
  await page.route(url => isJournalRead(rpcName(url.href)), async route => {
    reads++
    if (!broken) { await route.continue(); return }
    // Match the normal Start response envelope, with a short block and a
    // larger claimed total. A successful HTTP response can still be invalid.
    const block = { rows: [], rowCount: 3, revision: 1 }
    const batched = rpcName(route.request().url()).startsWith('readJournalGridBlocks_')
    const { t } = JSON.parse(await serializeRpcPayload({ result: batched ? [block] : block, context: {} }))
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'x-tss-serialized': 'true' }, body: JSON.stringify(t) })
  })
  await page.goto('/journal')
  const error = page.locator('.journal-load-error')
  await expect(error).toBeVisible()
  await expect(error.locator('span[title]')).toHaveAttribute('title', /Количество строк не совпадает/)
  await page.waitForLoadState('networkidle')
  expect(reads).toBe(1)
  broken = false
  await error.getByRole('button', { name: 'Повторить загрузку' }).click()
  await expect(page.getByRole('button', { name: 'F1', exact: true })).toBeVisible()
  await expect(error).toHaveCount(0)
  expect(reads).toBe(2)
})

test('journal filter is shareable and Back/Forward restores the applied criteria', async ({ page, browser }, info) => {
  await page.goto('/journal')
  const search = searchBox(page)
  await search.fill('E2E-L1')
  await expect(page.getByRole('button', { name: 'F1', exact: true })).toBeVisible()
  await expect.poll(() => JSON.parse(new URL(page.url()).searchParams.get('filters') ?? '{}').search).toBe('E2E-L1')
  const link = page.url()
  const colleague = await browser.newContext({ storageState: process.env.E2E_AUTH_STATE, baseURL: info.project.use.baseURL })
  try {
    const fresh = await colleague.newPage()
    const firstReads: string[] = []
    fresh.on('request', request => {
      if (rpcName(request.url()).startsWith('readJournalGrid_')) firstReads.push(request.postData() ?? new URL(request.url()).search)
    })
    await fresh.goto(link)
    await expect(searchBox(fresh)).toHaveValue('E2E-L1')
    await expect(fresh.getByRole('button', { name: 'F1', exact: true })).toBeVisible()
    expect(firstReads.length).toBeGreaterThan(0)
    expect(firstReads.every(payload => decodeURIComponent(payload).includes('E2E-L1'))).toBe(true)
  } finally { await colleague.close() }
  await page.goBack()
  await expect(search).toHaveValue('')
  await page.goForward()
  await expect(search).toHaveValue('E2E-L1')
})

test('guide links restore the chapter and search after Back, Forward, refresh and legacy entry', async ({ page }) => {
  await page.goto('/account?tab=guide')
  const chapter = page.locator('a[href^="#"]').nth(2)
  const hash = await chapter.getAttribute('href')
  await chapter.click()
  await expect.poll(() => new URL(page.url()).hash).toBe(hash)
  await page.goBack()
  await expect.poll(() => new URL(page.url()).hash).toBe('')
  await page.goForward()
  await expect(chapter).toHaveAttribute('aria-current', 'true')
  await page.goto('/user-guide?mode=work' + hash)
  await expect(page.locator('a[aria-current="true"]')).toHaveAttribute('href', hash!)
  await page.reload()
  await expect(page.locator('a[aria-current="true"]')).toHaveAttribute('href', hash!)
})

test('return from a picture preserves the exact reading position of a filtered journal', async ({ page }) => {
  const project = 'E2E navigation scroll'
  await withLineProgramFixture(db => db.query(`
    insert into weld_joints(project_title, subtitle_code, line, joint, connection_type, officiality, revision_actuality)
    select $1, 'SCROLL', 'SCROLL-L', 'F'||(30000+i), 'С17', 'действующий', 'актуальная' from generate_series(1,90) i
  `, [project]))
  try {
    const criteria = new URLSearchParams({ filters: JSON.stringify({ search: project }) })
    await page.goto('/journal?' + criteria)
    const frame = page.locator('.journal-grid-frame')
    await expect(frame).toHaveAttribute('aria-busy', 'false')
    await expect(page.getByText('Найдено: 90', { exact: true })).toBeVisible()
    await page.evaluate(() => window.scrollTo(0, 1300))
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(1300)
    let middle: string | undefined
    await expect.poll(async () => {
      middle = await frame.getByRole('button', { name: /^F3\d+$/ }).evaluateAll(buttons => buttons.find(button => {
        const bounds = button.getBoundingClientRect()
        return bounds.top > 250 && bounds.bottom < innerHeight - 50
      })?.textContent?.trim())
      return middle
    }).toMatch(/^F3/)
    const row = frame.getByRole('button', { name: middle!, exact: true })
    const before = await row.boundingBox()
    await row.click()
    const dialog = page.getByRole('dialog', { name: 'Картина стыка ' + middle })
    await expect(dialog).toBeVisible()
    await expect.poll(() => new URL(page.url()).searchParams.has('joint')).toBe(true)
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(searchBox(page)).toHaveValue(project)
    await expect.poll(async () => Math.abs((await row.boundingBox())!.y - before!.y)).toBeLessThanOrEqual(2)
    await page.goForward()
    await expect(dialog).toBeVisible()
    await page.goBack()
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(1300)
  } finally { await withLineProgramFixture(db => db.query('delete from weld_joints where project_title=$1', [project])) }
})

test('Chrome picture tab transitions preserve the grid and dialog on each painted frame', async ({ page }, info) => {
  test.skip(!process.env.SMOOTHNESS_LABEL, 'Repeated input-to-content comparison on the same build and fixture')
  test.setTimeout(120000)
  const probe = await createSmoothnessProbe(page, info)
  try {
    await page.goto('/journal')
    await expect(page.getByRole('button', { name: 'F1', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'F1', exact: true }).click()
    const picture = page.getByRole('dialog', { name: 'Картина стыка F1', exact: true })
    await expect(picture.getByRole('tab', { name: 'Стык', exact: true })).toBeVisible()
    await page.waitForLoadState('networkidle')
    const stopped = await page.evaluateHandle(selector => {
      const grid = document.querySelector(selector)
      const dialog = document.querySelector('[role="dialog"][aria-label="Картина стыка F1"]')
      if (!grid || !dialog) throw Error('Missing comparison surfaces')
      const issues = new Set<string>()
      const paints: Array<{ tab: string; ms: number }> = []
      let pending: { target: Element; start: number } | null = null
      const onPointer = (event: Event) => {
        const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
        if (tab) pending = { target: tab, start: performance.now() }
      }
      dialog.addEventListener('pointerdown', onPointer, true)
      let active = true, frames = 0
      function sample() {
        if (!active) return
        frames++
        if (pending?.target.getAttribute('aria-selected') === 'true') {
          const panelId = pending.target.getAttribute('aria-controls')!
          if (document.getElementById(panelId)?.getClientRects().length) {
            paints.push({ tab: panelId, ms: performance.now() - pending.start })
            pending = null
          }
        }
        if (!grid!.isConnected || !grid!.getClientRects().length) issues.add('journal disappeared')
        if (!dialog!.isConnected || !dialog!.getClientRects().length) issues.add('picture disappeared')
        if (!dialog!.querySelector('[role="tab"][aria-selected="true"]')) issues.add('picture has no selected tab')
        requestAnimationFrame(sample)
      }
      requestAnimationFrame(sample)
      return () => { active = false; dialog.removeEventListener('pointerdown', onPointer, true); return { issues: [...issues], frames, paints } }
    }, rootGrid)
    const parentReads: string[] = [], failures: string[] = []
    page.on('request', req => {
      const rpc = rpcName(req.url())
      if (/^(readJournalGrid_|listJournalReportRows_)/.test(rpc)) parentReads.push(rpc)
    })
    page.on('requestfailed', req => { failures.push(req.failure()?.errorText ?? req.resourceType()) })
    page.on('response', response => { if (response.status() >= 400) failures.push(String(response.status())) })
    for (let pass = 0; pass < 5; pass++) for (const [key, name] of [['actions', /^Требует действия/], ['joint', /^Стык$/]] as const) {
      const tab = picture.getByRole('tab', { name })
      await probe.measure('picture:' + key, async () => {
        await tab.click()
        await expect(tab).toHaveAttribute('aria-selected', 'true')
      })
    }
    const frames = await stopped.evaluate(stop => stop())
    await writeFile(info.outputPath('pointer-to-visible-panel.json'), JSON.stringify(frames))
    expect(frames.paints).toHaveLength(10)
    expect(frames.frames).toBeGreaterThan(0)
    expect(frames.issues).toEqual([])
    expect(parentReads).toEqual([])
    expect(failures).toEqual([])
  } finally { await probe.finish() }
})
