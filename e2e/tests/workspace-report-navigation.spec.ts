import { expect, test } from '@playwright/test'
import { rpcName } from '../rpc'

test('картина стыка по ID сохраняет исходный отчет, вкладку и историю', async ({ page, context }) => {
  await page.goto('/journal')
  await page.getByRole('button', { name: 'F1', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Картина стыка F1', exact: true })
  const actions = dialog.getByRole('tab', { name: /^Требует действия/ })
  await expect(actions).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.get('joint')).toMatch(/^\d+$/)
  const id = new URL(page.url()).searchParams.get('joint')!
  await page.waitForLoadState('networkidle')
  const parentReads: string[] = []
  page.on('request', request => {
    const name = rpcName(request.url())
    if (/^(readJournalGrid|listJournalReportRows|getWeldJointById)_/.test(name)) parentReads.push(name)
  })
  await actions.click()
  await expect(actions).toHaveAttribute('aria-selected', 'true')
  await page.goBack()
  await expect(dialog.getByRole('tab', { name: 'Стык', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.goForward()
  await expect(actions).toHaveAttribute('aria-selected', 'true')
  expect(parentReads).toEqual([])
  const colleague = await context.newPage()
  try {
    await colleague.goto('/lnk?joint=' + id + '&jointTab=line')
    const picture = colleague.getByRole('dialog', { name: 'Картина стыка F1', exact: true })
    await expect(picture.getByRole('tab', { name: /^Картина линии/ })).toHaveAttribute('aria-selected', 'true')
    await colleague.reload()
    await expect(picture.getByRole('tab', { name: /^Картина линии/ })).toHaveAttribute('aria-selected', 'true')
  } finally { await colleague.close() }
})

test('отказ при возврате из редактора сохраняет введённое поле и запись истории', async ({ page }) => {
  await page.goto('/journal')
  await page.getByRole('button', { name: 'F1', exact: true }).click()
  const picture = page.getByRole('dialog', { name: 'Картина стыка F1', exact: true })
  await picture.getByRole('button', { name: 'Редактировать', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Редактирование стыка', exact: true })
  const isometry = editor.getByRole('textbox', { name: /изометри/i }).first()
  await isometry.fill('Несохранённая локальная правка')
  await expect.poll(() => new URL(page.url()).searchParams.get('editor')).toMatch(/^\d+$/)
  const original = page.url()
  const denied = page.waitForEvent('dialog').then(async dialog => {
    expect(dialog.type()).toBe('confirm')
    await dialog.dismiss()
  })
  await page.evaluate(() => history.back())
  await denied
  await expect(isometry).toHaveValue('Несохранённая локальная правка')
  await expect(page).toHaveURL(original)
  const accepted = page.waitForEvent('dialog').then(dialog => dialog.accept())
  await page.evaluate(() => history.back())
  await accepted
  await expect(editor).toHaveCount(0)
})

test('отказ от ухода из заявки сохраняет введённую дату, подтверждение и Вперёд открывают чистую форму', async ({ page }) => {
  await page.goto('/lnk')
  await page.locator('header').getByRole('button', { name: 'Заявка', exact: true }).click()
  await page.locator('[data-workflow-menu]').getByRole('button', { name: 'Новая заявка', exact: true }).click()
  const date = page.getByLabel('Дата заявки', { exact: true })
  await expect(date).toBeVisible()
  await expect(page).toHaveURL(url => url.searchParams.get('panel') === 'request-editor')
  const original = await date.inputValue()
  const changed = original === '2026-01-12' ? '2026-01-13' : '2026-01-12'
  await date.fill(changed)
  const formUrl = page.url()
  const denied = page.waitForEvent('dialog').then(async dialog => {
    expect(dialog.type()).toBe('confirm')
    await dialog.dismiss()
  })
  await page.evaluate(() => history.back())
  await denied
  await expect(page).toHaveURL(formUrl)
  await expect(date).toHaveValue(changed)
  const accepted = page.waitForEvent('dialog').then(dialog => dialog.accept())
  await page.evaluate(() => history.back())
  await accepted
  await expect(date).toHaveCount(0)
  await page.goForward()
  await expect(page).toHaveURL(formUrl)
  await expect(date).toHaveValue(original)
})

test('рабочие вкладки НК и программы ПСТО доступны по ссылке и через историю', async ({ page }) => {
  await page.goto('/lnk?panel=requests&stage=primary&workTab=documents')
  const documents = page.getByRole('tab', { name: 'Документы', exact: true })
  const joints = page.getByRole('tab', { name: 'Стыки', exact: true })
  await expect(documents).toHaveAttribute('aria-selected', 'true')
  await joints.click()
  await expect(joints).toHaveAttribute('aria-selected', 'true')
  await page.goBack()
  await expect(documents).toHaveAttribute('aria-selected', 'true')
  await page.goForward()
  await expect(joints).toHaveAttribute('aria-selected', 'true')
  await page.goto('/psto?panel=program&programTab=exceptions')
  await expect(page.getByText('Действующие исключения', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Линии', exact: true }).click()
  await expect.poll(() => new URL(page.url()).searchParams.get('programTab')).toBe('lines')
  await page.goBack()
  await expect(page.getByText('Действующие исключения', { exact: true })).toBeVisible()
})

test('запоздалое чтение по прямой ссылке не открывает стык после возврата', async ({ page }) => {
  await page.goto('/journal')
  await page.getByRole('button', { name: 'F1', exact: true }).click()
  const picture = page.getByRole('dialog', { name: 'Картина стыка F1', exact: true })
  await expect(picture).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.get('joint')).toMatch(/^\d+$/)
  await page.goBack()
  await expect(picture).toHaveCount(0)
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  let started!: () => void
  const pending = new Promise<void>(resolve => { started = resolve })
  await page.route(url => rpcName(url.href).startsWith('getWeldJointById_'), async route => {
    const result = await route.fetch()
    started()
    await gate
    await route.fulfill({ response: result }).catch(() => {})
  })
  try {
    await page.goForward()
    await pending
    await expect(picture).toHaveCount(0)
    await page.goBack()
    await expect.poll(() => new URL(page.url()).searchParams.get('joint')).toBeNull()
  } finally { release() }
  await page.waitForLoadState('networkidle')
  await expect(picture).toHaveCount(0)
})

test('Назад во время первой загрузки окна оставляет таблицу, Вперёд открывает стык', async ({ page }) => {
  const modulePath = /\/report-chain-dialog(?:-[\w-]+\.js|\.tsx)$/
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  let moduleRequests = 0
  await page.route(url => modulePath.test(url.pathname), async route => {
    moduleRequests++
    await gate
    await route.continue()
  })
  await page.goto('/lnk')
  const cell = page.getByRole('button', { name: 'F1', exact: true })
  const picture = page.getByRole('dialog', { name: 'Картина стыка F1', exact: true })
  try {
    await cell.click()
    await expect.poll(() => moduleRequests).toBe(1)
    await expect(page).toHaveURL(url => url.searchParams.has('joint'))
    await page.goBack()
    await expect(page).toHaveURL(url => !url.searchParams.has('joint'))
    await expect(cell).toBeVisible()
  } finally { resume() }
  await page.waitForLoadState('networkidle')
  await expect(picture).toHaveCount(0)
  await page.goForward()
  await expect(picture.getByRole('tab', { name: 'Стык', exact: true })).toBeVisible()
  expect(moduleRequests).toBe(1)
})
