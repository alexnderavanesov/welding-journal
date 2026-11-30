import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
import { withLineProgramFixture } from '../line-program-fixtures'
import { schemeFixtureCleanup } from '../line-scheme-fixtures'
import { filterSchemeProject } from '../line-scheme-grid'
import { rpcName } from '../rpc'
import { createSmoothnessProbe } from '../smoothness-probe'

test.skip(!process.env.SMOOTHNESS_LABEL || process.env.E2E_BROWSER === 'webkit', 'Paired Chrome run against the same local fixture')
test.use({ trace: 'off', video: 'off' })
const track = schemeFixtureCleanup(test)
const cold = process.env.COLD_ORIGIN_NAV === '1'

async function seed(info: TestInfo, surface: string) {
  const project = 'E2E origin smoothness ' + surface, line = 'ORIGIN-' + surface
  track(info, project)
  await withLineProgramFixture(async db => {
    const { rows: [saved] } = await db.query(`insert into line_programs(project_title,subtitle_code,line,category,group_name,
      weld_control_percent,pvk_control_percent,support_uzk_control_percent,support_pvk_control_percent,psto_assignment)
      values ($1,'ORIGIN',$2,'II','A',30,10,100,0.5,'unassigned') returning id`, [project, line])
    await db.query(`insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint,connection_type,weld_date,weld_length,
      officiality,revision_actuality,has_vik,vik_result,psto_required,stamp_1_k)
      select $1,$2,'ORIGIN',$3,case when n=0 then 'F1' else 'ОП'||n end,case when n=0 then 'С17' else 'Т1' end,
        '2026-09-01',600,'действующий','актуальная','да','годен','нет','ORIGIN-A' from generate_series(0,24) n`, [saved.id, project, line])
    await db.query("insert into weld_joint_program_states(weld_joint_id,kind,physical_root_id) select id,'primary',id from weld_joints where line_program_id=$1", [saved.id])
  })
  return { project, line }
}

// The readyMs from the shared probe includes Playwright input dispatch and
// assertion polling. In addition, capture pointerdown to the first ready RAF
// on the browser's own clock, and verify identity of the parent on every frame.
async function observe(page: Page, info: TestInfo, origins: string[]) {
  const probe = await createSmoothnessProbe(page, info)
  const calls: string[] = []
  page.on('request', req => {
    if (req.url().includes('/_serverFn/')) calls.push(rpcName(req.url()).replace(/_createServerFn_handler$/, ''))
    else if (new URL(req.url()).pathname === '/api/line-scheme-file') calls.push('scheme PDF ' + req.method())
  })
  const observer = await page.evaluateHandle(({ selectors, cold }) => {
    if (cold) performance.setResourceTimingBufferSize(4096)
    const parents = selectors.map(selector => {
      const element = document.querySelector(selector)
      if (!element?.getClientRects().length) throw Error('Missing origin ' + selector)
      return { selector, element }
    })
    const issues = new Set<string>()
    let frames = 0, active = true
    let trigger: Element | null = null, target = '', visible = true, start: number | null = null, ms: number | null = null
    let addressed: number | null = null, shell: number | null = null
    const onInput = (event: PointerEvent) => {
      if (trigger && event.target instanceof Node && trigger.contains(event.target)) start = performance.now()
    }
    document.addEventListener('pointerdown', onInput, true)
    const frame = () => {
      if (!active) return
      frames++
      for (const { selector, element } of parents) {
        if (!element.isConnected || !element.getClientRects().length || document.querySelector(selector) !== element) issues.add(selector)
      }
      if (cold && start !== null && ms === null) {
        const since = performance.now() - start
        if (addressed === null && new URLSearchParams(location.search).has('joint')) addressed = since
        if (shell === null && document.querySelector('[role="dialog"][aria-label^="Картина стыка "]')?.getClientRects().length) shell = since
      }
      if (start !== null && ms === null && !!document.querySelector(target)?.getClientRects().length === visible) ms = performance.now() - start
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
    return {
      arm(element: Element, selector: string, show: boolean) { trigger = element; target = selector; visible = show; start = null; ms = null; addressed = null; shell = null },
      elapsed() {
        if (!cold || start === null) return { ms }
        const pointer = start
        const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
        const assets = entries.filter(r => {
          const path = new URL(r.name).pathname
          return r.responseEnd >= pointer && (/\.(js|css)$/.test(path) || path.includes('/_serverFn/'))
        }).map(r => ({ path: new URL(r.name).pathname, fromPointerMs: r.startTime - pointer,
          responseStartMs: r.responseStart - pointer, endMs: r.responseEnd - pointer, type: r.initiatorType,
          transferBytes: r.transferSize }))
        return { ms, addressed, shell, assets }
      },
      stop() { active = false; document.removeEventListener('pointerdown', onInput, true); return { issues: [...issues], frames } },
    }
  }, { selectors: origins, cold })
  const samples: { name: string; ms: number; calls: string[]; addressed?: number | null; shell?: number | null; assets?: unknown[] }[] = []
  return {
    async click(name: string, button: Locator, selector: string, visible = true) {
      const node = await button.elementHandle()
      if (!node) throw Error('Missing trigger: ' + name)
      await observer.evaluate((watch, { node, selector, visible }) => watch.arm(node, selector, visible), { node, selector, visible })
      await node.dispose()
      const first = calls.length
      await probe.measure(name, async () => {
        await button.click()
        await page.locator(selector).first().waitFor({ state: visible ? 'visible' : 'hidden' })
      })
      const timing = await observer.evaluate(watch => watch.elapsed())
      if (timing.ms === null) throw Error('No pointer-to-frame observation: ' + name)
      samples.push({ name, ...timing, ms: timing.ms, calls: calls.slice(first) })
    },
    async finish() {
      const frames = await observer.evaluate(watch => watch.stop())
      await observer.dispose()
      await writeFile(info.outputPath('origin-pointer-to-visible.json'), JSON.stringify({ ...frames, samples }, null, 2))
      await probe.finish()
      expect(frames.frames).toBeGreaterThan(0)
      expect(frames.issues).toEqual([])
      return samples
    },
  }
}

test('supports line calculation opens from the existing grid', async ({ page }, info) => {
  test.skip(cold, 'The fresh-tab series targets joint pictures in LNK and PDF')
  const { line } = await seed(info, 'supports')
  await page.goto('/line-program')
  const program = page.getByTestId('line-program')
  await program.getByRole('button', { name: 'Опоры', exact: true }).click()
  await program.getByLabel('Поиск программы линий').fill(line)
  const toggle = program.getByRole('button', { name: 'Расчёт линии ' + line, exact: true })
  await expect(toggle).toBeVisible()
  await expect(program.getByLabel('Итоги раздела').getByRole('button', { name: 'Линий 1', exact: true })).toBeVisible()
  await page.waitForLoadState('networkidle')
  const watch = await observe(page, info, ['[data-testid="line-program"] .ag-root'])
  let samples
  try {
    for (let pass = 0; pass < 5; pass++) {
      await watch.click('supports:open:' + pass, toggle, '[data-testid="program-scope-actions"]')
      await watch.click('supports:close:' + pass, toggle, '[data-testid="program-scope-actions"]', false)
    }
  } finally { samples = await watch.finish() }
  const calls = samples.flatMap(sample => sample.calls)
  expect(calls.filter(name => /^(getLineProgramPage|getLineProgramSection|getLineProgramJointPage)$/.test(name))).toEqual([])
  expect(calls.filter(name => name === 'getLineProgramCalculation')).toHaveLength(1)
})

test('LNK opens a joint picture without reloading the laboratory grid', async ({ page }, info) => {
  const { project } = await seed(info, 'lnk')
  await page.goto('/lnk')
  await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(project)
  const grid = page.locator('[data-lnk-grid]')
  const cell = grid.getByRole('button', { name: 'F1', exact: true })
  await expect(cell).toBeVisible()
  await page.waitForLoadState('networkidle')
  const watch = await observe(page, info, ['[data-lnk-grid] .ag-root'])
  const content = '[role="dialog"][aria-label="Картина стыка F1"] #joint-picture-panel-joint'
  let samples
  try {
    for (let pass = 0; pass < (cold ? 1 : 5); pass++) {
      await watch.click('lnk:open:' + pass, cell, content)
      await watch.click('lnk:close:' + pass, page.getByRole('button', { name: 'Закрыть картину' }), content, false)
    }
  } finally { samples = await watch.finish() }
  expect(samples.flatMap(sample => sample.calls).filter(name => /^(readJournalGrid|listJournalReportRows)/.test(name))).toEqual([])
})

test('joint picture opens and returns to the same PDF and camera', async ({ page }, info) => {
  const { project, line } = await seed(info, 'pdf')
  const doc = await PDFDocument.create()
  doc.addPage([842, 595]).drawLine({ start: { x: 50, y: 50 }, end: { x: 700, y: 420 } })
  await page.goto('/line-schemes')
  await filterSchemeProject(page, project)
  const chooser = page.waitForEvent('filechooser')
  await page.getByRole('row').filter({ hasText: project }).getByRole('button', { name: 'Загрузить PDF', exact: true }).click()
  await (await chooser).setFiles({ name: 'Origin.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) })
  await page.getByRole('dialog', { name: 'Файлы и архив линии ' + line, exact: true }).getByRole('button', { name: 'Загрузить PDF', exact: true }).click()
  const drawing = page.getByRole('dialog', { name: 'Схема линии ' + line, exact: true })
  const layer = drawing.locator('[data-scheme-point-layer="1"]')
  await expect(layer).toBeVisible()
  await drawing.getByRole('button', { name: 'ОП1', exact: true }).click()
  await layer.click({ position: { x: 160, y: 120 } })
  const point = drawing.locator('[data-scheme-point]')
  await expect(point).toHaveCount(1)
  await drawing.getByRole('button', { name: 'Увеличить PDF', exact: true }).click()
  await page.waitForLoadState('networkidle')
  const canvas = 'canvas[data-pdf-rendered="preview"]'
  await expect(drawing.locator(canvas)).toBeVisible()
  const origin = (await point.boundingBox())!
  const picture = '[role="dialog"][aria-label="Картина стыка ОП1"]'
  const watch = await observe(page, info, ['.line-schemes-registry .ag-root', '.line-scheme-pdf-sheet', canvas, '[data-scheme-point]'])
  let samples
  try {
    for (let pass = 0; pass < (cold ? 1 : 5); pass++) {
      await point.click({ button: 'right' })
      await watch.click('pdf:picture:' + pass, page.getByTestId('context-action-menu').getByRole('button', { name: 'Открыть картину стыка', exact: true }), picture + ' #joint-picture-panel-joint')
      await watch.click('pdf:return:' + pass, page.getByRole('button', { name: 'Закрыть картину', exact: true }), picture, false)
      const restored = (await point.boundingBox())!
      expect(Math.abs(restored.x - origin.x) + Math.abs(restored.y - origin.y)).toBeLessThan(2)
      await expect(drawing.getByRole('button', { name: /^Сохранить/ })).toBeEnabled()
    }
  } finally { samples = await watch.finish() }
  expect(samples.flatMap(sample => sample.calls).filter(name => /^(getLineSchemes|getLineSchemeFilterOptions|openLineScheme|getLineSchemePoints|getLineSchemeJoints|saveLineSchemePoints|scheme PDF .*)$/.test(name))).toEqual([])
})
