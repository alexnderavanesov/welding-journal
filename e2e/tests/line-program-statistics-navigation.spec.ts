import { expect, test } from '@playwright/test'
import { rpcName } from '../rpc'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'

test('ссылка в другом браузерном контексте показывает только 100%-ные линии с потребностью; прямые адреса формы, расчёта и сводок', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(120_000)
  const project = `E2E full demand ${info.project.name} ${info.repeatEachIndex}`
  const address = (params: Record<string, string>) => '/line-program?' + new URLSearchParams({ q: project, ...params })
  try {
    const lineId = await withLineProgramFixture(async db => {
      const lines = await db.query<{ id: number; line: string }>(`insert into line_programs
        (project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent)
        values ($1,'NAV','NAV-MISSING','II','A',100,100), ($1,'NAV','NAV-COVERED','II','A',100,100),
        ($1,'NAV','NAV-PERCENT','II','A',10,10) returning id,line`, [project])
      await db.query(`insert into weld_joints (line_program_id,project_title,subtitle_code,line,joint,weld_date,connection_type,
        category,group_name,weld_control_percent,pvk_control_percent,has_vik,has_rk,has_pvk,stamp_1_k,officiality,revision_actuality,
        welding_method,material_group,d1,d2,t1,t2,wdi,isometry,spool,vik_control_basis,rk_control_basis,pvk_control_basis)
        select id,project_title,subtitle_code,line,'F9002',date '2026-09-01','СШ',category,group_name,weld_control_percent,pvk_control_percent,
        'да',case when line='NAV-COVERED' then 'да' end,case when line='NAV-COVERED' then 'да' end,
        'NAV-A','действующий','актуальная','РД','M01',108,108,4,4,0.42,'ISO-NAV','S1','проект','проект','проект'
        from line_programs where project_title=$1`, [project])
      await db.query(`insert into weld_joints (line_program_id,project_title,subtitle_code,line,joint,weld_date,connection_type,
        stamp_1_k,officiality,revision_actuality,has_vik) select id,project_title,subtitle_code,line,'ОП1',date '2026-09-01',
        'Т1','NAV-A','действующий','актуальная','да' from line_programs where project_title=$1 and line='NAV-PERCENT'`, [project])
      return String(lines.rows.find(row => row.line === 'NAV-MISSING')!.id)
    })
    await page.goto(address({ tab: 'full' }))
    const program = page.getByTestId('line-program')
    await expect(program.getByLabel('Итоги раздела').getByRole('button', { name: 'Линий 2', exact: true })).toBeVisible()
    await program.getByLabel('Итоги раздела').getByRole('button', { name: 'К назначению 2', exact: true }).click()
    await expect(program.getByTestId('line-program-filter')).toContainText('Есть НК к назначению')
    const copied = page.url()
    expect(new URL(copied).searchParams.get('filter')).toBe('missing')
    await program.getByRole('button', { name: '100%-ные линии', exact: true }).click()
    await expect(program.getByTestId('line-program-filter')).toContainText('Есть НК к назначению')
    await expect(page).toHaveURL(copied)
    const newSession = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
    try {
      const login = await newSession.request.post('/api/auth/sign-in/email', {
        data: { email: 'owner@e2e.test', password: process.env.E2E_AUTH_PASSWORD }, headers: { origin: baseURL! },
      })
      expect(login.ok()).toBe(true)
      const other = await newSession.newPage()
      await other.goto(copied)
      const rows = other.getByTestId('line-program-card')
      await expect(rows).toHaveCount(1)
      await expect(rows).toHaveAttribute('data-line', 'NAV-MISSING')
      await expect(other.getByTestId('line-program-filter')).toContainText('Есть НК к назначению')
    } finally { await newSession.close() }

    for (const tab of ['percentage', 'supports']) {
      await page.goto(address({ tab }))
      const rows = program.getByTestId('line-program-card')
      await expect(program.getByLabel('Итоги раздела').getByRole('button', { name: 'Линий 1', exact: true })).toBeVisible()
      await expect(rows).toHaveCount(1)
      await expect(rows).toHaveAttribute('data-line', 'NAV-PERCENT')
    }
    const detail = { tab: 'full', lineId, lineView: 'calculation' }
    const calls: string[] = []
    page.on('request', request => { if (request.url().includes('/_serverFn/')) calls.push(rpcName(request.url())) })
    await page.goto(address(detail))
    const calculation = page.getByRole('dialog', { name: 'Расчёт · NAV-MISSING', exact: true })
    await expect(calculation.getByTestId('demand-pvk')).toContainText('Расчётная норма 1')
    expect(calls.filter(name => name.startsWith('getLineProgramJointPage_') || name.startsWith('getLineProgramExplanation_'))).toEqual([])
    await page.goto(address({ ...detail, explain: '1', kind: 'pvk', list: 'candidates' }))
    await expect(calculation.getByLabel('Состав расчёта ПВК')).toHaveValue('candidates')
    await expect(calculation.getByRole('button', { name: 'Показать стык F9002 в журнале' })).toBeVisible()
    await page.goto(address({ tab: 'full', lineId, lineView: 'assignments' }))
    await expect(page.getByRole('dialog', { name: 'Назначения · NAV-MISSING' }).getByRole('checkbox', { name: 'Выбрать F9002' })).toBeVisible()
    await page.goto(address({ tab: 'full', view: 'totals', metric: 'missing' }))
    const aggregate = page.getByRole('dialog', { name: 'Расчёт · итоги раздела' })
    await expect(aggregate.getByLabel('Показатель общего расчёта')).toHaveValue('missing')
    await expect(aggregate.getByTestId('section-calculation-total')).toContainText('РК - УЗК: 1 · ПВК: 1')
    await page.goto(address({ tab: 'lines', panel: 'new-line' }))
    await expect(page.getByRole('dialog', { name: 'Новая линия', exact: true }).getByLabel('Линия', { exact: true })).toHaveValue('')
    await page.goto(address({ tab: 'lines', report: 'stamps', reportLine: lineId }))
    const preview = page.getByRole('dialog', { name: 'Предпросмотр отчёта' })
    await expect(preview.getByRole('button', { name: 'Скачать Excel' })).toBeEnabled()
    await expect(preview.frameLocator('iframe').getByText('NAV-MISSING', { exact: true }).first()).toBeVisible()
    await expect(preview.frameLocator('iframe').getByText('NAV-COVERED', { exact: true })).toHaveCount(0)
    await page.goto(address({ tab: 'full', filter: 'missing', report: 'lines' }))
    await expect(preview.frameLocator('iframe').getByText('NAV-MISSING', { exact: true }).first()).toBeVisible()
    await expect(preview.frameLocator('iframe').getByText('NAV-COVERED', { exact: true })).toHaveCount(0)
  } finally { await cleanupLineProgramProjects([project]) }
})

test('прямой вход в общую статистику, ЛНК, опоры и полинейную сводку загружает выбранный срез один раз', async ({ page }) => {
  const calls: string[] = []
  page.on('request', request => { if (request.url().includes('/_serverFn/')) calls.push(rpcName(request.url())) })
  const panels = {
    general: page.getByText('Годность сварки за выбранный период', { exact: true }),
    lnk: page.getByRole('heading', { name: 'ЛНК', exact: true }),
    supports: page.getByTestId('support-statistics'),
    lineSummary: page.getByLabel('Итоги полинейной сводки'),
  }
  for (const [tab, panel] of Object.entries(panels)) {
    calls.length = 0
    await page.goto('/statistics?' + new URLSearchParams({ tab, period: 'all', project: 'E2E empty linked statistics' }))
    await expect(panel).toBeVisible()
    await expect(page.getByRole('button', { name: 'Отчет PDF', exact: true })).toBeEnabled()
    expect(calls.filter(name => name.startsWith('getStatisticsServerResult_'))).toHaveLength(1)
  }
})

test('100%-ные → К назначению: фильтр, пустая выборка, холодная ссылка и история', async ({ page }, info) => {
  const project = 'E2E 100 navigation ' + info.project.name
  try {
    await withLineProgramFixture(async db => {
      await db.query("insert into line_programs(project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent) values ($1,'NAV','EMPTY-100','II','A',100,100)", [project])
    })
    await page.goto('/line-program?' + new URLSearchParams({ q: project }))
    const program = page.getByTestId('line-program')
    await program.getByRole('button', { name: '100%-ные линии', exact: true }).click()
    await program.getByLabel('Итоги раздела').getByRole('button', { name: 'К назначению 0', exact: true }).click()
    await expect(program.getByTestId('line-program-filter')).toContainText('Есть НК к назначению')
    const url = page.url()
    expect(new URL(url).searchParams.get('filter')).toBe('missing')
    expect(new URL(url).searchParams.get('tab')).toBe('full')
    const copy = await page.context().newPage()
    try {
      const calls: string[] = []
      copy.on('request', request => { if (request.url().includes('/_serverFn/')) calls.push(rpcName(request.url())) })
      await copy.addInitScript(() => {
        ;(window as Window & { wrongProgramTab?: boolean }).wrongProgramTab = false
        new MutationObserver(() => {
          const selected = document.querySelector('[data-testid="line-program-toolbar"] button[aria-pressed="true"]')
          if (selected && selected.textContent !== '100%-ные линии') (window as Window & { wrongProgramTab?: boolean }).wrongProgramTab = true
        }).observe(document, { subtree: true, childList: true, attributes: true })
      })
      await copy.goto(url)
      await expect(copy.getByTestId('line-program-filter')).toContainText('Есть НК к назначению')
      await expect(copy.getByLabel('Итоги раздела').getByRole('button', { name: 'К назначению 0', exact: true })).toBeVisible()
      expect(await copy.evaluate(() => (window as Window & { wrongProgramTab?: boolean }).wrongProgramTab)).toBe(false)
      expect(calls.filter(name => name.startsWith('getLineProgramPage_'))).toHaveLength(1)
      expect(calls.filter(name => name.startsWith('getLineProgramSection_'))).toHaveLength(0)
      expect(calls.filter(name => name.startsWith('getLineProgramCalculation_'))).toHaveLength(0)
    } finally { await copy.close() }
    await page.goBack()
    await expect(program.getByTestId('line-program-filter')).toBeHidden()
    await page.goForward()
    await expect(program.getByTestId('line-program-filter')).toContainText('Есть НК к назначению')
  } finally { await cleanupLineProgramProjects([project]) }
})

test('прямая ссылка на годную ТВМТ сохраняет срез и восстанавливается кнопками браузера', async ({ page }) => {
  const calls: string[] = []
  page.on('request', request => { if (request.url().includes('/_serverFn/')) calls.push(rpcName(request.url())) })
  const url = '/statistics?' + new URLSearchParams({ tab: 'psto', metric: 'tvmt-good', period: 'all', project: 'E2E empty metric navigation' })
  await page.goto(url)
  await expect(page.getByTestId('statistics-linked-metric')).toContainText('ТВМТ · Годен · стыков: 0')
  await expect(page.getByRole('button', { name: 'Показать стыки', exact: true })).toBeDisabled()
  expect(calls.filter(name => name.startsWith('getStatisticsServerResult_'))).toHaveLength(1)
  await page.getByRole('button', { name: 'Сварщики', exact: true }).click()
  await expect(page).toHaveURL(location => location.searchParams.get('tab') === 'welders' && !location.searchParams.has('metric'))
  await page.goBack()
  await expect(page.getByTestId('statistics-linked-metric')).toContainText('ТВМТ · Годен · стыков: 0')
  await page.goForward()
  await expect(page).toHaveURL(location => location.searchParams.get('tab') === 'welders' && location.searchParams.has('project'))
})

test('годная ТВМТ открывает именно выбранный стык в ПСТО и возвращает к тому же показателю', async ({ page }, info) => {
  const project = 'E2E TVMT metric ' + info.project.name
  try {
    await withLineProgramFixture(async db => {
      await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,connection_type,weld_date,officiality,revision_actuality,
        has_vik,vik_result,psto_required,psto_request,psto_request_date,psto_date,psto_result,tvmt_request,tvmt_request_date,tvmt_result,tvmt_conclusion_date,tvmt_conclusion)
        values ($1,'TVMT-NAV','NAV-L','F9001','СШ','2026-08-01','действующий','актуальная','да','годен','да','ПСТО NAV','2026-08-02','2026-08-03','проведено','ТВМТ NAV','2026-08-04','годен','2026-08-05','ТВМТ NAV')`, [project])
    })
    await page.goto('/statistics?' + new URLSearchParams({ tab: 'psto', period: 'all', project, subtitle: 'TVMT-NAV', metric: 'tvmt-good' }))
    await expect(page.getByTestId('statistics-linked-metric')).toHaveText(/ТВМТ · Годен · стыков: 1/)
    await page.getByRole('button', { name: 'Показать стыки', exact: true }).click()
    await expect(page).toHaveURL(location => location.pathname === '/psto')
    await expect(page.getByRole('gridcell', { name: 'F9001', exact: true }).getByRole('button', { name: 'F9001', exact: true })).toBeVisible()
    await page.goBack()
    await expect(page.getByTestId('statistics-linked-metric')).toHaveText(/ТВМТ · Годен · стыков: 1/)
    await expect(page).toHaveURL(location => location.pathname === '/statistics' && location.searchParams.get('project') === project && location.searchParams.get('metric') === 'tvmt-good')
  } finally { await cleanupLineProgramProjects([project]) }
})

test('поиск программы и сварщиков возвращается к предыдущему применённому значению в первом кадре Back', async ({ page }) => {
  type Frame = { key: string; atPop: string; atFrame: string; actual: string | null }
  type Host = Window & { searchHistoryFrames?: Frame[] }
  await page.addInitScript(() => {
    const frames: Frame[] = []
    Object.assign(window, { searchHistoryFrames: frames })
    window.addEventListener('popstate', () => {
      const program = location.pathname === '/line-program'
      const key = program ? 'q' : 'welderSearch'
      const selector = program ? 'input[aria-label="Поиск программы линий"]' : 'input[placeholder="Клеймо НАКС, внутреннее или ФИО"]'
      const value = () => new URLSearchParams(location.search).get(key) ?? ''
      const atPop = value()
      requestAnimationFrame(() => frames.push({ key, atPop, atFrame: value(), actual: document.querySelector<HTMLInputElement>(selector)?.value ?? null }))
    })
  })
  for (const program of [true, false]) {
    const key = program ? 'q' : 'welderSearch'
    await page.goto(program ? '/line-program?tab=full&q=FIRST' : '/statistics?tab=welders&period=all&welderSearch=FIRST')
    const field = program ? page.getByLabel('Поиск программы линий') : page.getByPlaceholder('Клеймо НАКС, внутреннее или ФИО')
    await expect(field).toHaveValue('FIRST')
    await field.fill('SECOND')
    await field.blur()
    await expect(page).toHaveURL(url => url.searchParams.get(key) === 'SECOND')
    await field.fill('THIRD')
    await expect(page).toHaveURL(url => url.searchParams.get(key) === 'THIRD')
    let index = 0
    for (const [direction, expected] of [['back', 'SECOND'], ['back', 'FIRST'], ['forward', 'SECOND']] as const) {
      if (direction === 'back') await page.goBack()
      else await page.goForward()
      // Check the immutable FIRST frame for this transition before allowing the
      // next POP. Two history actions may otherwise finish within one frame.
      await expect.poll(() => page.evaluate(i => (window as Host).searchHistoryFrames?.[i], index)).toEqual({
        key, atPop: expected, atFrame: expected, actual: expected,
      })
      index++
    }
    await page.goBack()
    await page.goForward()
    await expect.poll(() => page.evaluate(() => (window as Host).searchHistoryFrames?.length)).toBe(5)
    const rapid = await page.evaluate(() => (window as Host).searchHistoryFrames?.slice(3) ?? [])
    expect(rapid.map(frame => frame.atPop)).toEqual(['FIRST', 'SECOND'])
    for (const frame of rapid) expect(frame.actual).toBe(frame.atFrame)
  }
})

test('сводка ЛНК открывает уникальные стыки всех методов и читает изменившийся состав при том же числе заявок', async ({ page }, info) => {
  const project = 'E2E merged LNK ' + info.project.name
  const address = '/statistics?' + new URLSearchParams({ tab: 'lnk', project, period: 'all' })
  try {
    await withLineProgramFixture(async db => {
      await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,connection_type,weld_date,officiality,revision_actuality,
        has_vik,vik_request,vik_request_date,has_rk,rk_request,rk_request_date,psto_required)
        values ($1,'A','L','F9001','С17','2026-08-01','действующий','актуальная','да','V1','2026-08-02','да','R1','2026-08-02','нет'),
          ($1,'A','L','F9002','С17','2026-08-01','действующий','актуальная','да','V2','2026-08-02',null,null,null,'нет'),
          ($1,'A','L','F9003','С17','2026-08-01','действующий','актуальная','да',null,null,null,null,null,'нет')`, [project])
    })
    const assertDrilldown = async (included: string, excluded: string) => {
      const card = page.getByRole('heading', { name: 'ЛНК', exact: true }).locator('xpath=ancestor::section[1]')
      await card.getByRole('button', { name: 'Заявлено: 3', exact: true }).click()
      await expect(page).toHaveURL(url => url.pathname === '/lnk')
      for (const joint of ['F9001', included]) await expect(page.getByRole('gridcell', { name: joint, exact: true })).toBeVisible()
      await expect(page.getByRole('gridcell', { name: excluded, exact: true })).toHaveCount(0)
      await page.goBack()
      await expect(page.getByTestId('statistics-linked-metric')).toContainText('ЛНК · Заявлено · стыков: 2')
    }
    await page.goto(address)
    await assertDrilldown('F9002', 'F9003')
    await withLineProgramFixture(db => db.query(`update weld_joints set vik_request=case when joint='F9003' then 'V3' end,
      vik_request_date=case when joint='F9003' then date '2026-08-02' end
      where project_title=$1 and joint in ('F9002','F9003')`, [project]))
    await page.reload()
    await assertDrilldown('F9003', 'F9002')
  } finally { await cleanupLineProgramProjects([project]) }
})
