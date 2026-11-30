import { expect, test } from '@playwright/test'
import { withLineProgramFixture } from '../line-program-fixtures'
import { rpcName } from '../rpc'

test('document composition opens by ID in another session and includes joints past its first page', async ({ page, browser, context }) => {
  const label = 'E2E browser navigation document'
  const fixture = await withLineProgramFixture(async db => {
    const joints = await db.query<{ id: number }>(`
      insert into weld_joints(project_title, line, joint)
      select $1, 'Линия 7', 'Стык ' || n from generate_series(1,101) n order by n
      returning id`, [label])
    const doc = (await db.query<{ id: number }>(`
      insert into generated_documents(type,title,file_name,mime_type,row_count)
      values('weldingJournal',$1,'fixture.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',101)
      returning id`, [label])).rows[0].id
    const ids = joints.rows.map(row => row.id)
    await db.query('insert into generated_document_weld_joints(document_id,weld_joint_id) select $1,unnest($2::int[])', [doc, ids])
    return { doc, ids }
  })
  const other = await browser.newContext({ storageState: await context.storageState() })
  try {
    await page.goto('/documents?type=weldingJournal&tab=history&document=generated-' + fixture.doc + '&docView=composition')
    const panel = page.getByRole('dialog', { name: 'Состав документа' })
    await expect(panel).toContainText('Стык 19')
    const copied = await other.newPage()
    await copied.goto(page.url())
    const restored = copied.getByRole('dialog', { name: 'Состав документа' })
    await expect(restored).toContainText('Стык 19')
    await restored.getByRole('button', { name: 'Далее' }).click()
    await expect(restored).toContainText('Стык 101')
    await copied.waitForLoadState('networkidle')
    const backgroundReads: string[] = []
    copied.on('request', request => {
      const name = rpcName(request.url())
      if (/HistoryGrid_|getSavedDocumentCompositionPage_/.test(name)) backgroundReads.push(name)
    })
    await restored.getByRole('button', { name: 'Картина стыка' }).click()
    await expect(copied).toHaveURL(new RegExp('joint=' + fixture.ids[100] + '(?:&|$)'))
    await expect(copied.getByRole('dialog', { name: /Картина стыка/ })).toBeVisible()
    await copied.goBack()
    await expect(restored).toContainText('Стык 101')
    await copied.waitForLoadState('networkidle')
    expect(backgroundReads).toEqual([])

    await panel.getByRole('button', { name: 'Закрыть' }).click()
    await expect(panel).toHaveCount(0)
    await page.goBack()
    await expect(panel).toContainText('Стык 19')
    await page.goForward()
    await expect(panel).toHaveCount(0)
  } finally {
    await other.close()
    await withLineProgramFixture(async db => {
      await db.query('delete from generated_documents where id=$1', [fixture.doc])
      await db.query('delete from weld_joints where id=any($1::int[])', [fixture.ids])
    })
  }
})

test('Back protects the draft of a new technology card and Forward opens an empty form', async ({ page }) => {
  await page.goto('/references?tab=technologyCards')
  await page.getByRole('button', { name: 'Добавить ТК' }).click()
  await expect(page).toHaveURL(/panel=new-card/)
  const form = page.getByRole('dialog', { name: 'Новая технологическая карта' })
  const name = form.getByRole('textbox', { name: 'Название ТК' })
  await name.fill('Несохранённая карта')
  await page.evaluate(() => history.back())
  await page.getByRole('button', { name: 'Остаться', exact: true }).click()
  await expect(name).toHaveValue('Несохранённая карта')
  await page.evaluate(() => history.back())
  await page.getByRole('button', { name: 'Закрыть без сохранения', exact: true }).click()
  await expect(form).toHaveCount(0)
  await page.goForward()
  await expect(name).toHaveValue('')
})

test('Settings restores the selected rule subsection on direct entry and after Back', async ({ page }) => {
  await page.goto('/settings?tab=rules&section=input')
  const selected = page.locator('#rules-tab-input')
  await expect(selected).toHaveAttribute('aria-selected', 'true')
  await page.locator('#rules-tab-tasks').click()
  await expect(page).toHaveURL(/[?&]section=tasks/)
  await page.goBack()
  await expect(selected).toHaveAttribute('aria-selected', 'true')
})

test('stamp range filters restore both bounds with Back after clearing', async ({ page }) => {
  await page.goto('/references?tab=registry')
  await page.getByRole('button', { name: /Фильтры и поиск/ }).click()
  const from = page.getByRole('textbox', { name: 'Диаметр от' })
  const to = page.getByRole('textbox', { name: 'Диаметр до' })
  await from.fill('57')
  await expect(page).toHaveURL(/diameterFrom=57/)
  await to.fill('159')
  await expect(page).toHaveURL(/diameterTo=159/)
  const applied = page.url()
  await page.getByRole('button', { name: 'Сбросить', exact: true }).click()
  await expect(page).not.toHaveURL(/diameter(?:From|To)=/)
  await page.goBack()
  await expect(page).toHaveURL(applied)
  await expect(from).toHaveValue('57')
  await expect(to).toHaveValue('159')
  await page.goBack()
  await expect(from).toHaveValue('57')
  await expect(to).toHaveValue('')
  await page.goForward()
  await expect(page).toHaveURL(applied)
})
