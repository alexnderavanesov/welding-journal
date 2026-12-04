import { deserializeRpcPayload, rpcName } from '../rpc'
import { filterSchemeProject } from '../line-scheme-grid'
import { expect, test } from '@playwright/test'
import { PDFDocument, PDFName, StandardFonts, rgb, degrees } from 'pdf-lib'
import { withE2eDatabase } from '../database'
import { schemeFixtureCleanup } from '../line-scheme-fixtures'

const trackProject = schemeFixtureCleanup(test)

test('PDF: разметка, сохранение, листы, архив, блокировка второго окна и удаление точки', async ({ page, context }, testInfo) => {
  test.setTimeout(180_000)
  page.setDefaultTimeout(20_000)
  const project = `E2E схемы ${testInfo.project.name}`
  trackProject(testInfo, project)
  await withE2eDatabase(async db => {
    const result = await db.query('insert into line_programs(project_title, subtitle_code, line, psto_assignment) values ($1,$2,$3,$4) returning id', [project, 'SCHEME', 'PDF-01', 'unassigned'])
    const lineId = result.rows[0].id
    await db.query(`insert into weld_joints(line_program_id, project_title, subtitle_code, line, joint, officiality, revision_actuality, connection_type, weld_date, has_vik, psto_required)
      select $1,$2,'SCHEME','PDF-01','S'||n,'действующий','актуальная','С',case when n=1 then date '2026-11-01' else null end,'Да','Нет' from generate_series(1,65) n`, [lineId, project])
    await db.query("update weld_joints set stamp_1_k='K-01',stamp_1_z='Z-02',stamp_1_k_fact='F-01',element_1='Труба',element_2='Отвод',material_1='12Х18Н10Т',material_2='20',d1=57,d2=159,t1=3.5,t2=6,vik_result='годен' where line_program_id=$1 and joint='S1'", [lineId])
    await db.query("update weld_joints set weld_date='2026-11-01',has_vik='Нет',vik_result='годен' where line_program_id=$1 and joint='S3'", [lineId])
    await db.query(`insert into weld_joint_program_states(weld_joint_id, kind, physical_root_id) select id,'primary',id from weld_joints where line_program_id=$1`, [lineId])
  })
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica)
  for (let index = 0; index < 4; index++) { const sheet = pdf.addPage(index === 3 ? [2384, 3370] : [842, 595]); sheet.drawText(`Drawing ${index + 1}`, { x: 50, y: 500, size: 22, font }); sheet.drawLine({ start: { x: 80, y: 300 }, end: { x: 750, y: 300 }, thickness: 3, color: rgb(.2, .3, .4) }) }
  pdf.getPage(1).setRotation(degrees(90))
  pdf.getPage(0).node.set(PDFName.of('Annots'), pdf.context.obj([pdf.context.register(pdf.context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [20, 20, 100, 100], C: [1, 0, 0], BS: { W: 6, S: 'S' }, F: 4 }))]))
  const buffer = Buffer.from(await pdf.save())
  const rpcErrors: string[] = []; page.on('pageerror', error => rpcErrors.push(error.message))
  await page.goto('/line-schemes')
  await filterSchemeProject(page, project)
  expect(await page.evaluate(() => performance.getEntriesByType('resource').map(entry => entry.name).filter(name => /line-scheme-pdf|\.wasm/.test(name)))).toEqual([])
  const chooserPromise = page.waitForEvent('filechooser')
  await page.getByRole('row').filter({ hasText: project }).getByRole('button', { name: 'Загрузить PDF', exact: true }).click()
  const chooser = await chooserPromise
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await chooser.setFiles({ name: 'Broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\nbroken') })
  const files = page.getByRole('dialog', { name: 'Файлы и архив линии PDF-01', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Схема линии PDF-01', exact: true })
  const closePrompt = page.getByRole('dialog', { name: 'Закрыть схему?', exact: true })
  await files.getByRole('button', { name: 'Загрузить PDF', exact: true }).click()
  await expect(files.getByRole('alert')).toContainText('Не удалось прочитать PDF')
  await expect(files.getByLabel('Файл схемы', { exact: true })).toBeEnabled()
  await expect(files.getByRole('button', { name: 'Повторить операцию', exact: true })).not.toBeVisible()
  const uploadStart = Date.now()
  await files.getByLabel('Файл схемы', { exact: true }).setInputFiles({ name: 'Drawing A.pdf', mimeType: 'application/pdf', buffer })
  await files.getByLabel('Номер изменения PDF', { exact: true }).fill('0')
  await expect(files.getByLabel('Номер изменения PDF', { exact: true })).toHaveAttribute('maxlength', '32')
  await page.screenshot({ path: testInfo.outputPath('upload-change-number.png') })
  await files.getByRole('button', { name: 'Загрузить PDF', exact: true }).click()
  const layer = dialog.locator('[data-scheme-point-layer="1"]')
  await expect(layer).toBeVisible({ timeout: 30_000 })
  await expect(dialog.getByLabel('Редакция PDF').getByRole('option', { selected: true })).toContainText('Изм. 0')
  const openMs = Date.now() - uploadStart
  // Existing PDF annotations remain visible, and never become scheme markers.
  await expect.poll(() => dialog.locator('.line-scheme-pdf-stage canvas[data-pdf-rendered="preview"]').evaluateAll(images => images.some(image => {
    const img = image as HTMLCanvasElement
    if (!img.width) return false
    const canvas = document.createElement('canvas'); canvas.width = img.width; canvas.height = img.height
    const context = canvas.getContext('2d')!; context.drawImage(img, 0, 0)
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data
    let red = 0; for (let i = 0; i < data.length; i += 4) if (data[i] > 220 && data[i + 1] < 50 && data[i + 2] < 50) red++
    return red > 100
  }))).toBeTruthy()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  const uploadedRevision = await dialog.getByLabel('Редакция PDF').inputValue()
  expect(await (await page.request.get(`/api/line-scheme-file?revision=${uploadedRevision}`)).body()).toEqual(buffer)
  await expect(dialog.getByRole('button', { name: 'S1', exact: true })).toBeVisible()
  // The diagnostic action must not select a broken joint for placement.
  const problemButton = dialog.getByRole('button', { name: 'Открыть картину стыка S3: проблема состояния', exact: true })
  await expect(problemButton).toBeEnabled()
  await problemButton.click()
  await expect(page.getByRole('heading', { name: 'Картина стыка S3', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть картину', exact: true }).click()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await expect(dialog.getByText('Размещение:', { exact: false })).not.toBeVisible()
  // A control error is diagnostic, not a prohibition on marking its location.
  await dialog.getByRole('button', { name: 'S3', exact: true }).click()
  await layer.click({ position: { x: 210, y: 220 } })
  await dialog.getByRole('button', { name: /^Сохранить/ }).click()
  await expect(dialog.getByRole('button', { name: 'S3 Лист 1', exact: true })).toHaveAttribute('data-scheme-placement', 'saved')
  // The saved marker appears before its refreshed point state is ready for the next edit.
  await expect(dialog.getByRole('button', { name: 'Обновить состояния', exact: true })).toBeEnabled()
  await dialog.locator('[data-scheme-point]').click()
  await page.keyboard.press('Delete')
  await dialog.getByRole('button', { name: /^Сохранить/ }).click()
  await expect(dialog.getByRole('button', { name: 'S3', exact: true })).toHaveAttribute('data-scheme-placement', 'unplaced')
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Закрыть схему', exact: true })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(closePrompt).toContainText('Изменений нет')
  await expect(closePrompt.getByRole('button', { name: 'Закрыть схему', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(closePrompt).not.toBeVisible()
  await expect(dialog).toBeVisible()
  for (const width of [1904, 1280]) {
    await page.setViewportSize({ width, height: 1000 })
    const header = dialog.locator('.line-scheme-heading')
    const bounds = (await header.boundingBox())!
    expect(bounds.height).toBeLessThan(90)
    const closeBounds = (await dialog.getByRole('button', { name: 'Закрыть схему' }).boundingBox())!
    expect(bounds.x + bounds.width - closeBounds.x - closeBounds.width).toBeLessThan(25)
    const toolbar = (await dialog.locator('.line-scheme-pdf-toolbar').boundingBox())!, stage = (await dialog.locator('.line-scheme-pdf-stage').boundingBox())!
    expect(stage.y).toBeCloseTo(bounds.y + bounds.height, 0)
    expect(toolbar.y).toBeGreaterThanOrEqual(stage.y + stage.height)
    for (const control of [dialog.getByLabel('Редакция PDF'), dialog.getByRole('button', { name: 'Закрыть схему' })]) {
      const rect = (await control.boundingBox())!
      expect(rect.x).toBeGreaterThanOrEqual(bounds.x); expect(rect.x + rect.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1)
      expect(rect.y + rect.height).toBeLessThanOrEqual(bounds.y + bounds.height)
    }
    await page.screenshot({ path: testInfo.outputPath(`compact-header-${width}.png`) })
  }
  await page.setViewportSize({ width: 1600, height: 1000 })
  await expect(dialog.getByRole('button', { name: 'Далее', exact: true })).toHaveCount(0)
  const jointList = dialog.getByLabel('Список физических стыков', { exact: true })
  await expect.poll(async () => { await jointList.evaluate(element => { element.scrollTop = element.scrollHeight }); return dialog.getByRole('button', { name: 'S65', exact: true }).isVisible() }).toBeTruthy()
  expect(await jointList.locator('[data-scheme-placement]').count()).toBeLessThan(40)
  await jointList.evaluate(element => { element.scrollTop = 0 })
  const listTop = (await jointList.boundingBox())!.y
  await dialog.getByRole('button', { name: 'S1', exact: true }).click()
  expect((await jointList.boundingBox())!.y).toBe(listTop)
  await layer.click({ position: { x: 180, y: 170 } })
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: 'S1 Лист 1', exact: true })).toHaveAttribute('data-scheme-placement', 'draft')
  const firstMarker = dialog.locator('[data-scheme-point]')
  // Placing the next joint must clear the previous marker and keep rows still.
  expect((await jointList.boundingBox())!.y).toBe(listTop)
  await dialog.getByRole('button', { name: 'S4', exact: true }).click()
  await expect(jointList.locator('.is-selected')).toHaveCount(1)
  await expect(jointList.locator('.is-selected')).toContainText('S4')
  await expect(firstMarker).toHaveAttribute('aria-pressed', 'false')
  expect((await jointList.boundingBox())!.y).toBe(listTop)
  await dialog.getByRole('heading').first().hover()
  await page.keyboard.press('Escape')
  await expect(closePrompt).toContainText('Есть несохранённые изменения разметки')
  // The confirmation owns keyboard input; the selected drawing stays intact.
  await page.keyboard.press('Delete')
  await page.keyboard.press('Backspace')
  await expect(firstMarker).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(closePrompt).not.toBeVisible()
  await dialog.getByRole('button', { name: 'Отменить размещение', exact: true }).click()
  await dialog.getByRole('button', { name: 'S1 Лист 1', exact: true }).click()
  await expect(jointList.locator('.is-selected')).toHaveCount(1)
  await expect(firstMarker).toHaveAttribute('aria-pressed', 'true')
  const tip = page.getByRole('tooltip', { name: 'Сведения о стыке S1' })
  await expect(firstMarker).not.toHaveAttribute('title')
  const requests: string[] = []
  const recordRequest = (request: import('@playwright/test').Request) => { if (/_serverFn|line-scheme-file/.test(request.url())) requests.push(request.url()) }
  page.on('request', recordRequest)
  const visibility = dialog.getByLabel('Видимость чертежа', { exact: true })
  await expect(visibility).toHaveValue('100')
  const beforeVisibility = (await firstMarker.boundingBox())!
  for (const value of [10, 60, 100, 30]) {
    await visibility.click()
    await page.locator('[data-select-listbox]').getByRole('option', { name: `${value}%`, exact: true }).click()
    await expect(visibility).toHaveValue(String(value))
    await expect(dialog.locator('.line-scheme-drawing-content').first()).toHaveCSS('opacity', String(value / 100))
    // Marker and label must remain fully opaque and in the same PDF position.
    const markerOpacity = await firstMarker.locator('[data-scheme-point-label]').evaluate(label => {
      let opacity = 1
      for (let node: Element | null = label; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity)
      return opacity
    })
    expect(markerOpacity).toBe(1)
    const after = (await firstMarker.boundingBox())!
    expect(after.x).toBeCloseTo(beforeVisibility.x, 1); expect(after.y).toBeCloseTo(beforeVisibility.y, 1)
  }
  await page.screenshot({ path: testInfo.outputPath('pdf-visibility-30.png') })
  await firstMarker.hover()
  await expect(tip).toBeVisible()
  await expect(tip).toContainText('01.11.2026')
  await expect(tip.getByRole('columnheader', { name: 'Ø × t, мм', exact: true })).toBeVisible()
  await expect(tip.getByText('Годен', { exact: true })).toBeVisible()
  await expect(tip).not.toContainText(/корень|заполнение|обязательным этапам/)
  await expect(tip.getByRole('row', { name: /Сторона 1/ })).toContainText('12Х18Н10Т')
  await expect(tip.getByRole('row', { name: /Сторона 1/ })).toContainText('Труба')
  await expect(tip.getByRole('row', { name: /Сторона 1/ })).toContainText('Ø 57 × 3,5')
  await expect(tip.getByRole('row', { name: /Сторона 2/ })).toContainText('Отвод')
  await expect(tip.getByRole('row', { name: /Сторона 2/ })).toContainText('Ø 159 × 6')
  await expect(tip.getByRole('row', { name: /Клеймо_1/ })).toContainText('K-01')
  await expect(tip.getByRole('row', { name: /Клеймо_1/ })).toContainText('F-01')
  await expect(tip.getByRole('row', { name: /Клеймо_2/ })).toContainText('Z-02')
  await tip.hover()
  await expect(tip).toBeVisible()
  await dialog.getByRole('heading').first().hover()
  await expect(tip).not.toBeVisible()
  await firstMarker.locator('[data-scheme-point-label]').click()
  await expect(tip).toHaveAttribute('data-pinned', 'true')
  await dialog.getByRole('heading').first().hover()
  await expect(tip).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('point-details.png') })
  await page.keyboard.press('Escape')
  await expect(tip).not.toBeVisible()
  await expect(closePrompt).not.toBeVisible()
  await expect(dialog).toBeVisible()
  await firstMarker.press('Enter')
  await expect(tip).toHaveAttribute('data-pinned', 'true')
  await tip.getByRole('button', { name: 'Закрыть сведения о стыке' }).click()
  await expect(tip).not.toBeVisible()
  page.off('request', recordRequest)
  expect(requests).toEqual([])
  await expect(firstMarker).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('heading', { name: 'Картина стыка S1', exact: true })).not.toBeVisible()
  await dialog.getByRole('button', { name: 'Открыть поиск стыков схемы', exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Поиск стыков схемы' }).fill('S')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Backspace')
  await expect(firstMarker).toHaveCount(1)
  await dialog.getByRole('textbox', { name: 'Поиск стыков схемы' }).fill('')
  // Clicking an existing joint in the list also selects its point for Delete.
  await dialog.getByRole('button', { name: 'S1 Лист 1', exact: true }).click()
  await page.keyboard.press('Delete')
  await expect(firstMarker).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await dialog.getByRole('button', { name: 'S1', exact: true }).click()
  await layer.click({ position: { x: 180, y: 170 } })
  await firstMarker.locator('[data-scheme-point-label]').click()
  await expect(tip).toHaveAttribute('data-pinned', 'true')
  // The key marked Delete on a Mac sends Backspace, including on the label.
  await page.keyboard.press('Backspace')
  await expect(firstMarker).toHaveCount(0)
  await expect(tip).not.toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await dialog.getByRole('button', { name: 'S1', exact: true }).click()
  await layer.click({ position: { x: 180, y: 170 } })
  await firstMarker.click({ button: 'right' })
  const pointMenu = page.getByTestId('context-action-menu')
  await expect(pointMenu.getByRole('button', { name: 'Убрать точку', exact: true })).toBeEnabled()
  await page.screenshot({ path: testInfo.outputPath('point-menu.png') })
  await pointMenu.getByRole('button', { name: 'Открыть картину стыка', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Картина стыка S1', exact: true })).toBeVisible()
  await page.keyboard.press('Delete')
  await page.keyboard.press('Backspace')
  await expect(firstMarker).toHaveCount(1)
  await page.getByRole('button', { name: 'Закрыть картину', exact: true }).click()
  await firstMarker.dblclick()
  await expect(page.getByRole('heading', { name: 'Картина стыка S1', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Закрыть картину', exact: true }).click()
  await expect(dialog.locator('.line-scheme-joints').getByRole('button', { name: 'Убрать точку', exact: true })).toHaveCount(0)
  const expectHorizontalLabels = async () => expect.poll(() => dialog.locator('[data-scheme-point-label]').first().evaluate(label => {
    let matrix = new DOMMatrix()
    for (let node: Element | null = label; node; node = node.parentElement) {
      const transform = getComputedStyle(node).transform
      if (transform !== 'none') matrix = new DOMMatrix(transform).multiply(matrix)
    }
    return Math.abs(matrix.b) < .001 && Math.abs(matrix.c) < .001 && matrix.a > 0 && matrix.d > 0
  })).toBeTruthy()
  await expectHorizontalLabels()
  await jointList.evaluate(element => { element.scrollTop = element.scrollHeight })
  await expect(dialog.getByRole('button', { name: 'S65', exact: true })).toBeVisible()
  const listOffset = await jointList.evaluate(element => element.scrollTop)
  await dialog.getByRole('button', { name: 'Обновить состояния', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Обновить состояния', exact: true })).toBeEnabled()
  expect(await jointList.evaluate(element => element.scrollTop)).toBe(listOffset)
  const saveStart = Date.now()
  await dialog.getByRole('button', { name: /^Сохранить/ }).click()
  await expect(dialog.getByText('Разметка сохранена', { exact: true })).toBeVisible()
  const saveMs = Date.now() - saveStart
  await expect(dialog.getByRole('button', { name: 'Обновить состояния', exact: true })).toBeEnabled()
  expect(await jointList.evaluate(element => element.scrollTop)).toBe(listOffset)
  await expect(dialog.getByRole('button', { name: 'S65', exact: true })).toBeVisible()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Увеличить PDF' }).click()
  await expect(dialog.locator('[data-pdf-current-page]')).toHaveAttribute('data-pdf-current-page', '1')
  await expect(dialog.locator('[data-pdf-flow]')).toHaveAttribute('data-pdf-flow', 'paged')
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  for (let turn = 0; turn < 5; turn++) { await dialog.getByRole('button', { name: 'Повернуть', exact: true }).click(); await expectHorizontalLabels() }
  await expect(dialog.locator('[data-pdf-current-page]')).toHaveAttribute('data-pdf-current-page', '1')
  // At a custom zoom, rotating about the viewport centre can move this corner
  // point outside the viewport. Fit the rotated sheet before dragging it.
  await dialog.getByRole('button', { name: 'Весь лист', exact: true }).click()
  const marker = dialog.locator('[data-scheme-point]'), before = await marker.boundingBox()
  expect(before).not.toBeNull()
  await page.mouse.move(before!.x + 8, before!.y + 8); await page.mouse.down(); await page.mouse.move(before!.x + 50, before!.y + 28, { steps: 6 }); await page.mouse.up()
  await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeEnabled()
  // Lose the response only after the real server has committed the move.
  let responseLost = false
  await page.route('**/*', async route => {
    const request = route.request()
    if (!responseLost && request.method() === 'POST' && request.postData()?.includes('revisionVersion') && request.postData()?.includes('upsert')) {
      responseLost = true
      const response = await route.fetch(); expect(response.ok()).toBeTruthy()
      await route.abort('connectionfailed')
    } else await route.continue()
  })
  await dialog.getByRole('button', { name: /^Сохранить/ }).click()
  await expect(dialog.getByRole('button', { name: 'Повторить операцию', exact: true })).toBeVisible()
  expect(responseLost).toBeTruthy()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  // Simulate a later authorized editor's committed version while the first
  // client has an unacknowledged operation. The old receipt must not regress it.
  await withE2eDatabase(async db => {
    await db.query(`update line_scheme_revisions set version=version+1 where id=(select b.active_revision_id from line_scheme_bundles b join line_programs l on l.id=b.line_program_id where l.project_title=$1)`, [project])
  })
  await dialog.getByRole('button', { name: 'Повторить операцию', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Повторить операцию', exact: true })).not.toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })
  await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  const second = await context.newPage(); await second.goto('/line-schemes'); await filterSchemeProject(second, project); await second.getByRole('row').filter({ hasText: project }).getByRole('button', { name: 'Drawing A', exact: true }).click()
  const secondDialog = second.getByRole('dialog', { name: 'Схема линии PDF-01', exact: true })
  await expect(secondDialog.getByText(/Редактирует:/)).toBeVisible()
  await expect(secondDialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await expect(secondDialog.locator('[data-scheme-point]')).toHaveCount(1)
  const viewerSheet = secondDialog.locator('.line-scheme-pdf-sheet')
  await expect(viewerSheet).toHaveCSS('--scheme-point-rotation', '-90deg')
  await secondDialog.getByRole('button', { name: 'Повернуть', exact: true }).click()
  await expect(viewerSheet).toHaveCSS('--scheme-point-rotation', '-180deg')
  await expect(secondDialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  for (const width of [1904, 1280]) {
    await second.setViewportSize({ width, height: 1000 })
    const header = secondDialog.locator('.line-scheme-heading')
    expect((await header.boundingBox())!.height).toBeLessThan(90)
    const access = (await secondDialog.locator('.line-scheme-heading-access').boundingBox())!
    const action = (await secondDialog.getByRole('button', { name: 'Проверить доступ', exact: true }).boundingBox())!
    expect(action.x + action.width).toBeLessThanOrEqual(access.x + access.width + 1)
    await second.screenshot({ path: testInfo.outputPath(`read-only-header-${width}.png`) })
  }
  await second.keyboard.press('Escape')
  const readOnlyClose = second.getByRole('dialog', { name: 'Закрыть схему?', exact: true })
  await expect(readOnlyClose).toContainText('Изменений нет')
  await second.keyboard.press('Escape')
  await expect(readOnlyClose).not.toBeVisible()
  await expect(secondDialog).toBeVisible()
  const accessRequests: string[] = []
  const trackAccess = (request: import('@playwright/test').Request) => { if (/_serverFn|line-scheme-file/.test(request.url())) accessRequests.push(request.url()) }
  second.on('request', trackAccess)
  await secondDialog.getByRole('button', { name: 'Проверить доступ', exact: true }).click()
  await expect(secondDialog.getByText(/Редактирование пока занято:/)).toBeVisible()
  second.off('request', trackAccess)
  expect(accessRequests).toHaveLength(1)
  await expect(dialog.getByText('Редактирование доступно', { exact: true })).toBeVisible()
  await secondDialog.getByRole('button', { name: /Файлы и архив/ }).click()
  const secondFiles = second.getByRole('dialog', { name: 'Файлы и архив линии PDF-01', exact: true })
  await expect(secondFiles.getByText(/Схема открыта пользователем/)).toBeVisible()
  await secondFiles.getByRole('button', { name: 'Проверить доступ', exact: true }).click()
  await expect(secondFiles.getByText(/Редактирование пока занято:/)).toBeVisible()
  await expect(secondFiles.getByRole('button', { name: 'Удалить PDF', exact: true })).toBeDisabled()
  await second.screenshot({ path: testInfo.outputPath('read-only-files.png') })
  await secondFiles.getByRole('button', { name: 'Открыть', exact: true }).click()
  // Closing the window starts an asynchronous lease release. A check that
  // reaches the server first must still report the current owner.
  async function closeOwner(editor: typeof page, editorDialog: typeof dialog) {
    const [released] = await Promise.all([
      editor.waitForResponse(response => {
        if (!/^keepLineSchemeLease(?:_|$)/.test(rpcName(response.url()))) return false
        const request = deserializeRpcPayload(response.request().postData()!) as { data: { release?: boolean } }
        return request.data.release === true
      }),
      editorDialog.getByRole('button', { name: 'Закрыть схему' }).click(),
    ])
    expect(released.ok()).toBe(true)
  }
  await closeOwner(page, dialog)
  await secondDialog.getByRole('button', { name: 'Проверить доступ', exact: true }).click()
  await expect(secondDialog.getByText('Редактирование доступно', { exact: true })).toBeVisible()
  await closeOwner(second, secondDialog)
  await second.close()
  await page.getByRole('row').filter({ hasText: project }).getByRole('button', { name: 'Drawing A', exact: true }).click()
  await expect(dialog.getByText('Редактирование доступно', { exact: true })).toBeVisible()
  const drawingUrl = page.url()
  await page.reload()
  await expect(page).toHaveURL(drawingUrl)
  await expect(layer).toBeVisible()
  await expect(dialog.getByLabel('Редакция PDF')).toHaveValue(uploadedRevision)
  await expect(dialog.getByRole('button', { name: 'S1 Лист 1', exact: true })).toHaveAttribute('data-scheme-placement', 'saved')
  await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Проверить доступ', exact: true }).click()
  await expect(dialog.getByText('Редактирование доступно', { exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: /S1 Лист 1/, exact: true }).click()
  await dialog.getByLabel('Лист PDF', { exact: true }).click()
  await page.locator('[data-select-listbox]').getByRole('option', { name: '2', exact: true }).click()
  await expect(dialog.locator('[data-scheme-point-layer="2"]')).toBeVisible()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'S2', exact: true }).click()
  // At preserved zoom/rotation the page extends beyond the viewport. Place in
  // its visible intersection, as an operator would, not at an offscreen offset.
  const sheetBounds = (await dialog.locator('[data-scheme-point-layer="2"]').boundingBox())!, viewport = (await dialog.locator('.line-scheme-pdf-stage').boundingBox())!
  await page.mouse.click((Math.max(sheetBounds.x, viewport.x) + Math.min(sheetBounds.x + sheetBounds.width, viewport.x + viewport.width)) / 2,
    (Math.max(sheetBounds.y, viewport.y) + Math.min(sheetBounds.y + sheetBounds.height, viewport.y + viewport.height)) / 2)
  await expect(dialog.locator('[data-scheme-point]')).toHaveAttribute('aria-label', 'Стык S2')
  await expectHorizontalLabels()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCSS('background-color', 'rgb(232, 237, 242)')
  await page.screenshot({ path: testInfo.outputPath('horizontal-label.png') })
  await dialog.locator('[data-scheme-point-label]').click()
  const secondTip = page.getByRole('tooltip', { name: 'Сведения о стыке S2' })
  await expect(secondTip).toContainText('Не указана')
  const tipBounds = (await secondTip.boundingBox())!, screen = page.viewportSize()!
  expect(tipBounds.x).toBeGreaterThanOrEqual(0); expect(tipBounds.y).toBeGreaterThanOrEqual(0)
  expect(tipBounds.x + tipBounds.width).toBeLessThanOrEqual(screen.width)
  expect(tipBounds.y + tipBounds.height).toBeLessThanOrEqual(screen.height)
  await page.keyboard.press('Escape')
  // A draft off the current list still refreshes without losing coordinates.
  await dialog.getByRole('button', { name: 'Открыть поиск стыков схемы', exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Поиск стыков схемы' }).fill('S65')
  await expect(dialog.getByRole('button', { name: 'S65', exact: true })).toBeVisible()
  await withE2eDatabase(db => db.query("update weld_joints set weld_date='2026-11-02' where project_title=$1 and joint='S2'", [project]))
  await dialog.getByRole('button', { name: 'Обновить состояния', exact: true }).click()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCSS('background-color', 'rgb(232, 207, 123)')
  await dialog.locator('[data-scheme-point-label]').click()
  await expect(secondTip).toContainText('02.11.2026')
  await page.keyboard.press('Escape')
  await dialog.getByRole('textbox', { name: 'Поиск стыков схемы' }).fill('')
  await dialog.getByRole('button', { name: /^Сохранить/ }).click(); await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await dialog.getByRole('button', { name: /Файлы и архив/ }).click()
  await expect(files.getByText('Основной PDF', { exact: true })).toBeVisible()
  await files.getByLabel('Файл схемы', { exact: true }).setInputFiles({ name: 'Drawing B.pdf', mimeType: 'application/pdf', buffer })
  await files.getByLabel('Номер изменения PDF', { exact: true }).fill('2.1')
  await expect(files.getByLabel('Замена PDF')).toHaveValue('archive')
  await files.getByRole('button', { name: 'Загрузить новую редакцию', exact: true }).click()
  const originalRow = files.locator('[data-scheme-revision]').filter({ hasText: 'Drawing A.pdf' })
  const newRow = files.locator('[data-scheme-revision]').filter({ hasText: 'Drawing B.pdf' })
  await expect(originalRow.getByText('Архив', { exact: true })).toBeVisible()
  await expect(newRow.getByText('Основной PDF', { exact: true })).toBeVisible()
  await expect(originalRow.getByText('Изм. 0', { exact: true })).toBeVisible()
  await expect(newRow.getByText('Изм. 2.1', { exact: true })).toBeVisible()
  await newRow.getByRole('button', { name: 'Открыть', exact: true }).click()
  await expect(dialog.locator('[data-scheme-point-layer="1"]')).toBeVisible()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  await dialog.getByLabel('Редакция PDF').click()
  await page.locator('[data-select-listbox]').getByRole('option', { name: /Архив.*Drawing A/ }).click()
  await expect(dialog.getByText('Архив · только просмотр', { exact: true })).toBeVisible()
  await dialog.locator('[data-scheme-point]').click(); await page.keyboard.press('Delete')
  await dialog.locator('[data-scheme-point]').click({ button: 'right' })
  await expect(pointMenu.getByRole('button', { name: 'Убрать точку', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  await dialog.getByRole('button', { name: /Файлы и архив/ }).click()
  await originalRow.getByRole('button', { name: 'Сделать основной', exact: true }).click()
  const activation = page.getByRole('dialog', { name: 'Сделать PDF основным?', exact: true })
  await activation.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(originalRow.getByText('Архив', { exact: true })).toBeVisible()
  await originalRow.getByRole('button', { name: 'Сделать основной', exact: true }).click()
  await activation.getByRole('button', { name: 'Сделать основной', exact: true }).click()
  await expect(originalRow.getByText('Основной PDF', { exact: true })).toBeVisible()
  await expect(originalRow.getByText('Изм. 0', { exact: true })).toBeVisible()
  await originalRow.getByRole('button', { name: 'Открыть', exact: true }).click()
  await expect(dialog.getByText('Редактирование доступно', { exact: true })).toBeVisible()
  await dialog.locator('[data-scheme-point]').click({ button: 'right' }); await pointMenu.getByRole('button', { name: 'Убрать точку', exact: true }).click()
  await dialog.getByRole('button', { name: /^Сохранить/ }).click(); await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'S1', exact: true })).toHaveAttribute('data-scheme-placement', 'unplaced')
  await page.screenshot({ path: testInfo.outputPath('line-scheme.png') })
  await dialog.getByRole('button', { name: /Файлы и архив/ }).click()
  await page.screenshot({ path: testInfo.outputPath('line-scheme-files.png') })
  await newRow.getByRole('button', { name: 'Удалить PDF', exact: true }).click()
  const deletion = page.getByRole('dialog', { name: 'Удалить PDF?', exact: true })
  await deletion.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(newRow).toBeVisible()
  await newRow.getByRole('button', { name: 'Удалить PDF', exact: true }).click()
  await deletion.getByRole('button', { name: 'Удалить PDF', exact: true }).click()
  await expect(newRow).not.toBeVisible()
  await expect(originalRow).toBeVisible()
  // Replacement B also uses the application confirmation, and cancellation
  // must keep the old main PDF and its saved points intact.
  await files.getByLabel('Файл схемы', { exact: true }).setInputFiles({ name: 'Drawing C.pdf', mimeType: 'application/pdf', buffer })
  await expect(files.getByLabel('Номер изменения PDF', { exact: true })).toHaveValue('')
  await files.getByLabel('Замена PDF').click()
  await page.locator('[data-select-listbox]').getByRole('option', { name: 'Удалить — ошибочная загрузка', exact: true }).click()
  await files.getByRole('button', { name: 'Загрузить новую редакцию', exact: true }).click()
  const replacement = page.getByRole('dialog', { name: 'Заменить PDF с удалением?', exact: true })
  await expect(replacement.getByText('Drawing A.pdf', { exact: true })).toBeVisible()
  await replacement.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(originalRow.getByText('Основной PDF', { exact: true })).toBeVisible()
  expect(await (await page.request.get(`/api/line-scheme-file?revision=${uploadedRevision}`)).body()).toEqual(buffer)
  await files.getByRole('button', { name: 'Загрузить новую редакцию', exact: true }).click()
  await replacement.getByRole('button', { name: 'Загрузить и удалить прежний', exact: true }).click()
  await expect(originalRow).not.toBeVisible()
  const replacementRow = files.locator('[data-scheme-revision]').filter({ hasText: 'Drawing C.pdf' })
  await expect(replacementRow.getByText('Основной PDF', { exact: true })).toBeVisible()
  // The edit action mentions «Изм.» even when the optional badge is absent.
  await expect(replacementRow.getByText(/^Изм\./)).toHaveCount(0)
  expect((await page.request.get(`/api/line-scheme-file?revision=${uploadedRevision}`)).status()).toBe(404)
  await replacementRow.getByRole('button', { name: 'Открыть', exact: true }).click()
  await expect(dialog.locator('[data-scheme-point-layer="1"]')).toBeVisible()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'S2', exact: true })).toHaveAttribute('data-scheme-placement', 'unplaced')
  const expectSheetAngle = async (angle: number) => expect.poll(() =>
    dialog.locator('.line-scheme-pdf-sheet').evaluate(el => (el as HTMLElement).style.transform),
  ).toContain(`rotate(${angle}deg)`)
  const turn = dialog.getByRole('button', { name: 'Повернуть', exact: true })
  await turn.click()
  await expectSheetAngle(90)

  // Escape always confirms. Enter explicitly discards a draft, while the
  // separate save action persists it before closing.
  await dialog.getByRole('button', { name: 'S2', exact: true }).click()
  await layer.click({ position: { x: 180, y: 170 } })
  await dialog.getByRole('heading').first().hover()
  await page.keyboard.press('Escape')
  await expect(closePrompt).toContainText('они будут потеряны')
  await expect(closePrompt.getByRole('button', { name: 'Закрыть без сохранения', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(closePrompt).not.toBeVisible()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(closePrompt).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(dialog).not.toBeVisible()
  const reopen = () => page.getByRole('row').filter({ hasText: project }).getByRole('button', { name: 'Drawing C', exact: true }).click()
  await reopen()
  await expect(layer).toBeVisible()
  await expectSheetAngle(0)
  for (let n = 0; n < 4; n++) await turn.click()
  await expect(dialog.getByRole('button', { name: /^Сохранить/ })).toBeDisabled()
  await turn.click()
  await dialog.getByRole('button', { name: 'Следующий лист' }).click()
  await expectSheetAngle(90) // Native rotation on sheet 2.
  await turn.click()
  await expectSheetAngle(180)
  await dialog.getByRole('button', { name: 'Предыдущий лист' }).click()
  await expectSheetAngle(90)
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'S2', exact: true }).click()
  await layer.click({ position: { x: 180, y: 170 } })
  await dialog.getByRole('heading').first().hover()
  await page.keyboard.press('Escape')
  await closePrompt.getByRole('button', { name: 'Сохранить и закрыть', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await reopen()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  await expectSheetAngle(90)
  await dialog.getByRole('button', { name: 'Следующий лист' }).click()
  await expectSheetAngle(180)
  await page.keyboard.press('Escape')
  await expect(closePrompt).toContainText('Изменений нет')
  await page.keyboard.press('Enter')
  await expect(dialog).not.toBeVisible()
  // A failed PDF fetch can be retried without closing the scheme, losing its
  // saved points or retaining the previous document's workers.
  await page.route('**/api/line-scheme-file?revision=*', route => route.fulfill({ status: 503, body: 'Unavailable' }), { times: 1 })
  await reopen()
  await expect(dialog.getByRole('alert')).toContainText('Не удалось открыть PDF')
  await dialog.getByRole('button', { name: 'Повторить', exact: true }).click()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Закрыть схему', exact: true }).click()
  await expect.poll(() => page.workers().length).toBe(0)
  // Close while the reader is awaiting its first response. Late cancellation
  // must not leave a worker, an unhandled rejection or a stale next opening.
  for (let cycle = 0; cycle < 3; cycle++) {
    let release!: () => void, requested!: () => void
    const hold = new Promise<void>(resolve => { release = resolve })
    const pending = new Promise<void>(resolve => { requested = resolve })
    await page.route('**/api/line-scheme-file?revision=*', async route => { requested(); await hold; await route.abort('aborted') }, { times: 1 })
    try {
      await reopen(); await pending
      await dialog.getByRole('button', { name: 'Закрыть схему', exact: true }).click()
      await expect(dialog).not.toBeVisible()
    } finally { release() }
    await expect.poll(() => page.workers().length).toBe(0)
  }
  await reopen()
  await expect(dialog.locator('[data-scheme-point]')).toHaveCount(1)
  const revisionId = await dialog.getByLabel('Редакция PDF').inputValue()
  const savedDrawing = () => withE2eDatabase(async db => (await db.query(`
    select r.page_rotations, p.page, p.x, p.y from line_scheme_revisions r
    join line_scheme_points p on p.revision_id=r.id where r.id=$1
  `, [revisionId])).rows[0])
  const previous = await savedDrawing()
  expect(previous.page_rotations).toEqual({ '1': 90, '2': 90 })
  for (let n = 0; n < 3; n++) await turn.click()
  await expectSheetAngle(0)
  await dialog.getByRole('button', { name: /^Сохранить/ }).click()
  await expect(dialog.getByText('Разметка сохранена', { exact: true })).toBeVisible()
  expect(await savedDrawing()).toEqual({ ...previous, page_rotations: { '2': 90 } })
  let releaseRefresh!: () => void
  const refreshGate = new Promise<void>(resolve => { releaseRefresh = resolve })
  await page.route('**/_serverFn/**', async route => {
    if (/^getLineSchemes(?:_|$)/.test(rpcName(route.request().url()))) await refreshGate
    await route.continue()
  })
  try {
    await dialog.getByRole('button', { name: 'Закрыть схему', exact: true }).click()
    await expect(dialog).not.toBeVisible()
    const registry = page.getByRole('region', { name: 'Схемы линий', exact: true })
    await expect(registry.getByRole('button', { name: 'Обновить список' })).toBeDisabled()
    await expect(registry.locator('.ag-overlay-loading-center')).not.toBeVisible()
    await registry.getByRole('button', { name: 'Drawing C', exact: true }).click({ trial: true })
  } finally {
    releaseRefresh()
    await page.unrouteAll({ behavior: 'wait' })
  }
  await expect.poll(() => page.workers().length).toBe(0)
  expect(rpcErrors).toEqual([])
  console.log(JSON.stringify({ lineScheme: { browser: testInfo.project.name, firstUploadAndOpenMs: openMs, firstSaveMs: saveMs } }))
})
