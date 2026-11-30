import { lnkRow as lnkGridRow } from './lnk-grid-helpers'
import { expect, test } from '@playwright/test'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects } from '../line-program-fixtures'
import { rpcName } from '../rpc'

const project = 'E2E registry stage scope'
test.afterEach(() => cleanupLineProgramProjects([project]))
test.beforeEach(async () => {
  await withE2eDatabase(async db => {
    for (const [joint, primary, pre] of [['F801', true, false], ['F802', false, true], ['F803', true, true]] as const) {
      const row = (await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,connection_type,has_vik,
        officiality,revision_actuality,vik_request,vik_request_date,vik_result,vik_conclusion,vik_conclusion_date)
        values ($1,'SCOPE','SCOPE-L1',$2,'2026-09-01','С17','да','действующий','актуальная',
          $3,case when $3::text is not null then date '2026-09-02' end,$4,$5,
          case when $5::text is not null then date '2026-09-03' end) returning id`,
      [project, joint, primary ? `MAIN-R-${joint}` : null, primary ? 'годен' : null, primary ? `MAIN-C-${joint}` : null])).rows[0]
      if (pre) await db.query(`insert into pre_heat_treatment_controls(weld_joint_id,method,request_name,request_date,result,conclusion_name,conclusion_date)
        values ($1,'ВИК',$2,'2026-09-01','годен',$3,'2026-09-02')`, [row.id, `PRE-R-${joint}`, `PRE-C-${joint}`])
    }
  })
})

for (const stage of ['primary', 'beforeHeatTreatment'] as const) test(`несохранённая дата заявки при смене этапа с ${stage}`, async ({ page }) => {
  await page.goto(`/lnk?panel=request-editor&stage=${stage}`)
  const current = stage === 'primary' ? 'НК' : 'НК до ТО'
  const other = stage === 'primary' ? 'НК до ТО' : 'НК'
  const stages = page.getByRole('group', { name: 'Этап контроля ЛНК' })
  const date = page.getByLabel('Дата заявки', { exact: true })
  const changed = (await date.inputValue()) === '2026-07-17' ? '2026-07-18' : '2026-07-17'
  await date.fill(changed)
  const originalUrl = page.url()
  let accept = false
  const prompts: string[] = []
  page.on('dialog', async prompt => {
    prompts.push(prompt.type())
    if (accept) await prompt.accept()
    else await prompt.dismiss()
  })
  await stages.getByRole('button', { name: current, exact: true }).click()
  await expect(date).toHaveValue(changed)
  expect(prompts).toEqual([])
  await stages.getByRole('button', { name: other, exact: true }).click()
  expect(prompts).toEqual(['confirm'])
  await expect(page).toHaveURL(originalUrl)
  await expect(date).toHaveValue(changed)
  accept = true
  await stages.getByRole('button', { name: other, exact: true }).click()
  await expect(stages.getByRole('button', { name: other, exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page).toHaveURL(url => url.searchParams.get('stage') !== stage)
  expect(prompts).toEqual(['confirm', 'confirm'])
})

for (const [panel, stage, targetModule] of [
  ['results', 'primary', 'pre-heat-treatment-result-manager-dialog'],
  ['requests', 'beforeHeatTreatment', 'lnk-request-manager-dialog'],
  ['request-editor', 'primary', 'pre-heat-treatment-lnk-workflow-dialog'],
  ['result-editor', 'beforeHeatTreatment', 'lnk-result-dialog'],
] as const) test(`закрытие во время смены этапа отменяет отложенное открытие: ${panel}`, async ({ page }) => {
  await page.goto(`/lnk?panel=${panel}&stage=${stage}`)
  const dialog = page.getByRole('dialog')
  const target = dialog.getByRole('button', { name: stage === 'primary' ? 'НК до ТО' : 'НК', exact: true })
  await expect(target).toBeVisible()
  const lateReads: string[] = []
  const modulePath = new RegExp(`/${targetModule}[^/]*\\.(?:js|tsx)(?:\\?.*)?$`)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(modulePath, async route => { await gate; await route.continue() })
  const requested = page.waitForRequest(modulePath)
  try {
    await target.click()
    await requested
    await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    page.on('request', request => {
      if (request.url().includes('/_serverFn/') && rpcName(request.url()).startsWith('listLnkWorkflowRows')) lateReads.push(request.url())
    })
  } finally { release() }
  const response = await (await requested).response()
  await response?.finished()
  // Observe the full reveal interval after the delayed module is delivered.
  const reopened = await page.evaluate(() => new Promise<boolean>(resolve => {
    const until = performance.now() + 600
    function frame() {
      if (document.querySelector('[role="dialog"]')) resolve(true)
      else if (performance.now() >= until) resolve(false)
      else requestAnimationFrame(frame)
    }
    frame()
  }))
  expect(reopened).toBe(false)
  expect(lateReads).toHaveLength(0)
  await expect(page).toHaveURL(url => !url.searchParams.has('panel'))
})

for (const selected of [false, true]) test(`переключение реестра сохраняет область: ${selected ? 'выбранный стык' : 'все, включая историю только до ТО'}`, async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/lnk')
  await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill('F803')
  await lnkGridRow(page, 'F803').getByRole('checkbox').click()
  await page.locator('header').getByRole('button', { name: 'Результат', exact: true }).click()
  await page.getByRole('button', { name: selected ? 'Редактировать выбранные' : 'Все результаты ЛНК', exact: true }).click()
  let dialog = page.getByRole('dialog')
  // Other scenarios leave valid results in the shared disposable database.
  // Narrow the virtualized list to this line, not to one selected joint.
  await dialog.getByPlaceholder('Стык, линия, заявка или заключение').fill('SCOPE-L1')
  // Wait for real primary results to load. Switching sooner previously hid
  // the defect by accidentally taking the old report rows as the new scope.
  await expect(dialog.getByText('MAIN-C-F803', { exact: true }).first()).toBeVisible()
  if (!selected) await expect(dialog.getByText('MAIN-C-F801', { exact: true }).first()).toBeVisible()
  const primaryUrl = new URL(page.url())
  if (selected) expect(primaryUrl.searchParams.get('rowId')).toMatch(/^\d+$/)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const modulePath = /pre-heat-treatment-result-manager-dialog[^/]*\.(?:js|tsx)(?:\?.*)?$/
  if (!selected) await page.route(modulePath, async route => { await gate; await route.continue() })
  try {
    const moduleRequest = selected ? null : page.waitForRequest(modulePath)
    await dialog.getByRole('group', { name: 'Этап контроля ЛНК' }).getByRole('button', { name: 'НК до ТО', exact: true }).click()
    if (moduleRequest) {
      await moduleRequest
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      await expect(dialog.getByText('MAIN-C-F803', { exact: true }).first()).toBeVisible()
    }
  } finally { release() }
  dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: selected ? 'Результаты выбранных стыков ЛНК до ТО' : 'Все результаты ЛНК до ТО', exact: true }) })
  await dialog.getByPlaceholder('Стык, линия, заявка или заключение').fill('SCOPE-L1')
  await expect(dialog.getByText('PRE-C-F803', { exact: true }).first()).toBeVisible()
  if (selected) {
    await expect(page).toHaveURL(url => url.searchParams.get('rowId') === primaryUrl.searchParams.get('rowId') && url.searchParams.get('stage') === 'beforeHeatTreatment')
    await page.reload()
    await expect(dialog.getByText('PRE-C-F803', { exact: true }).first()).toBeVisible()
    await expect(dialog.getByText('PRE-C-F802', { exact: true })).toHaveCount(0)
    await page.goBack()
    await expect(page.getByRole('dialog').getByText('MAIN-C-F803', { exact: true }).first()).toBeVisible()
    await page.goForward()
    await expect(dialog.getByText('PRE-C-F803', { exact: true }).first()).toBeVisible()
  } else await expect(dialog.getByText('PRE-C-F802', { exact: true }).first()).toBeVisible()
  await dialog.getByRole('group', { name: 'Этап контроля ЛНК' }).getByRole('button', { name: 'НК', exact: true }).click()
  await page.getByRole('dialog').getByPlaceholder('Стык, линия, заявка или заключение').fill('SCOPE-L1')
  await expect(page.getByRole('dialog').getByText('MAIN-C-F803', { exact: true }).first()).toBeVisible()
  if (selected) {
    await expect(page.getByRole('dialog').getByText('MAIN-C-F801', { exact: true })).toHaveCount(0)
    const requestUrl = new URL(primaryUrl)
    requestUrl.searchParams.set('panel', 'requests')
    requestUrl.searchParams.set('stage', 'beforeHeatTreatment')
    await page.goto(requestUrl.href)
    const requests = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Заявки выбранных стыков ЛНК до ТО' }) })
    await expect(requests.getByText('PRE-R-F803', { exact: true }).first()).toBeVisible()
    await expect(requests.getByText('PRE-R-F802', { exact: true })).toHaveCount(0)
  } else await expect(page.getByRole('dialog').getByText('MAIN-C-F801', { exact: true }).first()).toBeVisible()
  expect(errors).toEqual([])
})
