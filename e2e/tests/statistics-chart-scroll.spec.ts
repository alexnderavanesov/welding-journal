import { expect, test, type Locator } from '@playwright/test'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'

async function expectLatestVisible(chart: Locator) {
  await expect(chart).toBeVisible()
  await expect.poll(() => chart.evaluate(element => {
    const overflow = element.scrollWidth - element.clientWidth
    return element.clientWidth > 0 && overflow > 100 && Math.abs(overflow - element.scrollLeft) <= 1
  })).toBe(true)
}

test('statistics timelines start at the latest date and preserve manual scrolling while inspecting a day', async ({ page }) => {
  const project = 'E2E timeline scroll'
  const params = new URLSearchParams({ project, period: 'custom', from: '2026-09-01', to: '2026-11-24', scale: 'day' })
  await page.setViewportSize({ width: 900, height: 800 })
  try {
    await withLineProgramFixture(db => db.query(`insert into weld_joints
      (project_title, line, joint, weld_date, connection_type, wdi, stamp_1_k_fact,
       has_vik, vik_request, vik_request_date, psto_required, psto_request, psto_request_date)
      select $1, 'L1', 'F'||n, date '2026-09-01'+n, 'С17', 1, 'W123',
        'да', 'V'||n, date '2026-09-01'+n, 'да', 'P'||n, date '2026-09-01'+n
      from generate_series(0,84) n`, [project]))
    await page.goto(`/statistics?${params}`)
    const welding = page.getByRole('region', { name: 'Динамика сварки', exact: true })
    await expectLatestVisible(welding)
    const days = welding.getByRole('button')
    await expect(days.last()).toContainText('24.11')
    await welding.evaluate(element => { element.scrollLeft = 0 })
    await days.first().click()
    await expect(days.first()).toHaveAttribute('aria-pressed', 'true')
    expect(await welding.evaluate(element => element.scrollLeft)).toBe(0)

    await page.getByRole('button', { name: 'Настройки отчета', exact: true }).click()
    await page.getByLabel('Период по', { exact: true }).fill('2026-11-20')
    await expect(days.last()).toContainText('20.11')
    await expectLatestVisible(welding)
    await welding.evaluate(element => { element.scrollLeft = 0 })
    await page.getByRole('button', { name: 'Укрупнить масштаб' }).click()
    await expect(page.getByTitle('Вернуть автоматический масштаб')).toHaveText('Неделя')
    await expectLatestVisible(welding)

    for (const [tab, name] of [['lnk', 'ЛНК'], ['psto', 'ПСТО']]) {
      await page.goto(`/statistics?${params}&tab=${tab}`)
      const chart = page.getByRole('region', { name: `Динамика заявок и заключений ${name}` })
      await expectLatestVisible(chart)
      await expect(chart.getByText('24.11', { exact: true })).toBeVisible()
    }
    await page.goto(`/statistics?${params}&tab=welders`)
    await page.getByRole('button', { name: 'Подробности сварщика W123' }).click()
    const welder = page.getByRole('region', { name: 'Динамика сварщика W123 по дням' })
    await expectLatestVisible(welder)
    await expect(welder.getByRole('button').last()).toContainText('24.11')
  } finally {
    await page.close()
    await cleanupLineProgramProjects([project])
  }
})
