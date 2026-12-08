import { expect, test } from '@playwright/test'
import { withLineProgramFixture, cleanupLineProgramProjects } from '../line-program-fixtures'
import { filterSchemeProject } from '../line-scheme-grid'
import { expectGridCopyFlash } from '../grid-copy-feedback'

const project = 'E2E copy feedback', line = 'FEEDBACK-01'
test.afterEach(() => cleanupLineProgramProjects([project]))
test('whole cells and native text keep their copy behaviour in the registry and line program', async ({ page }) => {
  await withLineProgramFixture(async db => {
    const { rows: [program] } = await db.query("insert into line_programs(project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent) values ($1,'COPY',$2,'II','A',10,0) returning id", [project, line])
    await db.query("insert into weld_joints(line_program_id,project_title,subtitle_code,line,joint,officiality,revision_actuality,connection_type,stamp_1_k,has_rk,rk_control_basis) values ($1,$2,'COPY',$3,'F1','действующий','актуальная','С17','COPY-A','дополнительный','ТР № 17')", [program.id, project, line])
  })
  // Inspect what the app gives the browser; leave the real clipboard out of this check.
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async value => { document.body.dataset.copied = value }
    document.addEventListener('copy', e => {
      document.body.dataset.copied = e.defaultPrevented ? e.clipboardData!.getData('text/plain') : 'native:' + document.getSelection()
      e.clipboardData?.clearData(); e.preventDefault()
    })
  })
  await page.goto('/line-schemes')
  await filterSchemeProject(page, project)
  const plain = page.getByRole('grid', { name: 'Схемы линий' }).locator('.ag-cell[col-id="projectTitle"]').filter({ hasText: project })
  await plain.click()
  await page.keyboard.press('ControlOrMeta+c')
  await expect(page.locator('body')).toHaveAttribute('data-copied', project)
  await expectGridCopyFlash(plain)
  await expect.poll(() => plain.evaluate(el => el.getAnimations().some(a => a.id === 'grid-copy'))).toBe(false)
  await plain.evaluate(el => {
    const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode()!
    const range = document.createRange(); range.setStart(text, 4); range.setEnd(text, 8)
    const selection = document.getSelection()!; selection.removeAllRanges(); selection.addRange(range)
  })
  await page.keyboard.press('ControlOrMeta+c')
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'native:copy')
  await expectGridCopyFlash(plain)

  await page.goto('/line-program')
  await page.getByLabel('Поиск программы линий').fill(line)
  const stamps = page.getByTestId('line-program-card').locator('.ag-cell[col-id="stamps"]')
  await stamps.click()
  const value = (await stamps.innerText()).trim()
  expect(value).not.toBe('')
  await page.keyboard.press('ControlOrMeta+c')
  await expect(page.locator('body')).toHaveAttribute('data-copied', value)
  await expectGridCopyFlash(stamps)

  await page.getByTestId('line-program-card').getByRole('button', { name: 'Учитываемых соединений 1', exact: true }).click()
  await page.getByTestId('line-program-detail').getByTestId('program-scope-actions').getByRole('button', { name: /^Назначения/ }).click()
  const editor = page.getByRole('dialog', { name: 'Назначения · ' + line, exact: true })
  const assignment = editor.getByRole('gridcell').filter({ has: page.getByRole('combobox', { name: 'F1 · РК', exact: true }) })
  await expect(assignment.getByRole('textbox')).toHaveValue('ТР № 17')
  await assignment.click({ position: { x: 2, y: 2 } })
  await page.keyboard.press('ControlOrMeta+c')
  await expect(page.locator('body')).toHaveAttribute('data-copied', 'Дополнительный\nТР № 17')
  await expectGridCopyFlash(assignment)
})
