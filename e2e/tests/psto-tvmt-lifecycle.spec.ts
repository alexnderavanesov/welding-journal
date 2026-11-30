import { filterPstoExceptions } from './psto-exception-helpers'
import { readFile, writeFile } from 'node:fs/promises'
import * as XLSX from 'xlsx'
import { randomUUID } from 'node:crypto'
import { createDocumentTemplateFileStore, resolveDocumentTemplateStorageDirectory } from '../../src/server/document-template-files'
import { lnkRow as lnkGridRow, revealLnkColumn, lnkActionRow } from './lnk-grid-helpers'
import { documentGridRow, openDocumentGridFilter, revealDocumentColumn } from '../document-grid'
import { editJournalJoint, revealJournalColumn } from '../journal-grid'
import { expect, test, type BrowserContext, type Locator, type Page, type Request, type Response } from '@playwright/test'
import { chooseSpecialist } from '../specialist-helpers'
import { confirmLnkResultChanges } from '../lnk-result-confirmation'
import { pstoActionRow, pstoRow, revealPstoColumn } from './psto-grid-helpers'

import { LNK_VISIBLE_FIELD_SECTIONS } from '@/lib/lnk-visible-field-layout'
import { getWeldLineMembershipLockKeys } from '@/server/weld-line-membership-lock'
import { withE2eDatabase } from '../database'
import { deserializeRpcPayload, deserializeRpcResponse, rpcName } from '../rpc'
import { normalizeRequestConclusionSettings } from '../../src/lib/request-conclusion-settings'

const JOINT = 'F1'
const CANCELLED_CYCLE_JOINT = 'F2'
const LATE_ASSIGNMENT_JOINT = 'F3'
const REACTIVATED_JOINT = 'F4'
const LINE_MOVE_JOINT = 'F6'
const STAGE_SYNC_JOINT = 'F8'
const STAGE_SYNC_SOURCE_LINE = 'E2E-L8'
const STAGE_SYNC_TARGET_LINE = 'E2E-L9'
const CONCURRENT_PSTO_PROJECT = 'E2E конкурентная линия'
const CONCURRENT_PSTO_SUBTITLE = 'E2E-010'
const CONCURRENT_PSTO_LINE = 'E2E-L10'
const LNK_REPORT_VIEW_STORAGE_KEY = 'welding-report-view:v1:lnk'
const testSpecialistIds: number[] = []
let originalNaming: { value: string; updated_at: Date } | null | undefined
const historyTemplateStore = createDocumentTemplateFileStore(resolveDocumentTemplateStorageDirectory())
let historyTemplateKey = ''

type AvailabilityMeasurement = {
  started: number
  startedAt: string
  state: 'pending' | 'finished' | 'failed'
  headersMs?: number
  finishedMs?: number
  status?: number
  failure?: string | null
}
const availabilityCaptures = new WeakMap<BrowserContext, {
  requests: Map<Request, AvailabilityMeasurement>
  stop: () => void
}>()

test.beforeEach(({ context }) => {
  const requests = new Map<Request, AvailabilityMeasurement>()
  const onRequest = (request: Request) => {
    if (!request.url().includes('/_serverFn/') || !rpcName(request.url()).startsWith('getPstoWorkflowAvailability_')) return
    requests.set(request, { started: performance.now(), startedAt: new Date().toISOString(), state: 'pending' })
  }
  const onResponse = (response: Response) => {
    const measurement = requests.get(response.request())
    if (measurement) Object.assign(measurement, { headersMs: performance.now() - measurement.started, status: response.status() })
  }
  const settle = (request: Request, state: 'finished' | 'failed') => {
    const measurement = requests.get(request)
    if (measurement) Object.assign(measurement, { state, finishedMs: performance.now() - measurement.started,
      failure: request.failure()?.errorText ?? null })
  }
  const onFinished = (request: Request) => settle(request, 'finished')
  const onFailed = (request: Request) => settle(request, 'failed')
  context.on('request', onRequest)
  context.on('response', onResponse)
  context.on('requestfinished', onFinished)
  context.on('requestfailed', onFailed)
  availabilityCaptures.set(context, { requests, stop: () => {
    context.off('request', onRequest)
    context.off('response', onResponse)
    context.off('requestfinished', onFinished)
    context.off('requestfailed', onFailed)
  } })
})

test.afterEach(async ({ context }, testInfo) => {
  const capture = availabilityCaptures.get(context)
  if (!capture) return
  capture.stop()
  availabilityCaptures.delete(context)
  // Observe only: no retry, extra RPC, waiting for completion or changed timeout.
  // Pending at test end is recorded explicitly rather than treated as a failure
  // or as a completed slow query without evidence.
  const observedAt = performance.now()
  const timingsPath = testInfo.outputPath('psto-availability-network-timings.json')
  await writeFile(timingsPath, JSON.stringify({ status: testInfo.status, expectedStatus: testInfo.expectedStatus,
      requests: [...capture.requests].map(([request, { started, ...measurement }], index) => ({
        sequence: index + 1, ...measurement,
        observedMs: measurement.finishedMs ?? observedAt - started,
        transportTiming: request.timing(),
      })),
    }, null, 2))
  await testInfo.attach('psto-availability-network-timings.json', {
    contentType: 'application/json',
    path: timingsPath,
  })
})

test.afterEach(async () => {
  if (historyTemplateKey) {
    await withE2eDatabase(db => db.query('delete from document_templates where blob_key=$1', [historyTemplateKey]))
    await historyTemplateStore.delete(historyTemplateKey)
    historyTemplateKey = ''
  }
  if (testSpecialistIds.length) await withE2eDatabase(db => db.query('delete from specialists where id=any($1::int[])', [testSpecialistIds.splice(0)]))
  if (originalNaming !== undefined) {
    const saved = originalNaming
    originalNaming = undefined
    await withE2eDatabase(db => saved
      ? db.query("update app_settings set value=$1,updated_at=$2 where key='request-conclusion'", [saved.value, saved.updated_at])
      : db.query("delete from app_settings where key='request-conclusion'"))
  }
})

test('переключение этапа ЛНК сохраняет оболочку окна', async ({ page }) => {
  await page.goto('/lnk')
  await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(JOINT)
  await expect(page.getByText(JOINT, { exact: true }).first()).toBeVisible()

  await runNextAction(page, 'Создать заявку НК до ТО')
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК до ТО' })).toBeVisible()
  const stageWorkflowDialog = page.getByRole('dialog')
  await stageWorkflowDialog.evaluate((dialog) => dialog.setAttribute('data-e2e-stage-shell', 'stable'))
  const stageSwitchButtons = stageWorkflowDialog
    .getByRole('group', { name: 'Этап контроля ЛНК' })
    .getByRole('button')
  await expect(stageSwitchButtons).toHaveText(['НК до ТО', 'НК'])

  await stageWorkflowDialog.getByRole('button', { name: 'НК', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК', exact: true })).toBeVisible()
  await expect(page.locator('[data-e2e-stage-shell="stable"]')).toHaveCount(1)

  await stageWorkflowDialog.getByRole('button', { name: 'НК до ТО', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК до ТО' })).toBeVisible()
  await expect(page.locator('[data-e2e-stage-shell="stable"]')).toHaveCount(1)
})

test('НК до ТО -> ПСТО -> негодная ТВМТ -> повтор -> основной НК -> ремонт -> исправление', async ({ page }) => {
  test.setTimeout(180_000)
  await installHistoryRequestTemplate()
  // Exercise contextual names across every real UI save path, not only the
  // default date/number formula that cannot expose a missing row context.
  await withE2eDatabase(async db => {
    originalNaming = (await db.query("select value,updated_at from app_settings where key='request-conclusion'")).rows[0] ?? null
    const settings = normalizeRequestConclusionSettings(originalNaming ? JSON.parse(originalNaming.value) : {})
    for (const key of ['lnkRequest', 'lnkConclusion', 'pstoRequest', 'pstoConclusion', 'tvmtRequest', 'tvmtConclusion', 'lnkRequestBeforeHeatTreatment', 'lnkConclusionBeforeHeatTreatment'] as const) {
      settings[key].systemPattern += '-{{Проект}}-{{Шифр}}-{{Линия}}'
    }
    await db.query("insert into app_settings(key,value) values('request-conclusion',$1) on conflict(key) do update set value=excluded.value", [JSON.stringify(settings)])
  })
  const [inspector, thermist] = await withE2eDatabase(async db => (await db.query(`insert into specialists(name,kind,certificate,methods) values ('E2E полный цикл дефектоскопист','inspector','ЦИКЛ-НК',array['ВИК','ТВМТ']),('E2E полный цикл термист','thermist','ЦИКЛ-ТО',array[]::text[]) returning id`)).rows.map(row => row.id))
  testSpecialistIds.push(inspector, thermist)
  async function sign(heat = false) {
    await page.getByRole('tab', { name: 'Специалисты', exact: true }).click()
    const common = page.getByRole('group', { name: 'Общая пара', exact: true })
    for (const role of heat ? ['Оператор-термист', 'Руководитель по ТО'] : ['Провёл контроль', 'Выдал заключение']) await chooseSpecialist(common.getByRole('combobox', { name: role, exact: true }), heat ? thermist : inspector)
  }
  async function expectSignature(type: string, date: string, heat = false) {
    const snapshots = await withE2eDatabase(async db => (await db.query(`select d.specialists from generated_documents d join generated_document_weld_joints a on a.document_id=d.id join weld_joints w on w.id=a.weld_joint_id where w.joint=$1 and d.type=$2 and d.period_from=$3`, [JOINT, type, date])).rows)
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0].specialists?.first?.id).toBe(heat ? thermist : inspector)
    expect(snapshots[0].specialists?.second?.id).toBe(heat ? thermist : inspector)
  }

  await page.goto('/lnk')
  await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(JOINT)
  await expect(page.getByText(JOINT, { exact: true }).first()).toBeVisible()

  await runNextAction(page, 'Создать заявку НК до ТО')
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК до ТО' })).toBeVisible()
  await fillDate(page, 'Дата заявки', '2026-08-02')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Создать заявку до ТО' }).click()
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК до ТО' })).toBeHidden()
  await expectDatabaseRow('pre_heat_treatment_controls', {
    method: 'ВИК',
    request_date: '2026-08-02',
  })

  await runNextAction(page, 'Внести результат НК до ТО')
  await expect(page.getByRole('heading', { name: 'Внесение результатов ЛНК до ТО' })).toBeVisible()
  await fillDate(page, 'Дата контроля', '2026-08-03')
  await page.getByRole('dialog').getByRole('group', { name: 'Результат для всех выбранных', exact: true }).getByRole('button', { name: 'годен', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Сохранить результат до ТО' }).click()
  await expect(page.getByRole('heading', { name: 'Внесение результатов ЛНК до ТО' })).toBeHidden()
  await expectDatabaseRow('pre_heat_treatment_controls', {
    result: 'годен',
    conclusion_date: '2026-08-03',
    defect_description: 'ДНО',
  })

  const pstoRowId = await runNextAction(page, 'Создать заявку ПСТО')
  await expectRequestEditor(page, '/psto', pstoRowId)
  await expect(page.getByRole('heading', { name: 'Заявка ПСТО' })).toBeVisible()
  await fillDate(page, 'Дата заявки', '2026-08-04')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Заявка ПСТО' })).toBeHidden()
  await expectWeld({
    psto_request_date: '2026-08-04',
    psto_result: null,
    final_status: 'ожидает НК',
  })
  await expectRequestOnlyHistory(page, 1, '04.08.2026')

  await runNextAction(page, 'Внести результат ПСТО · цикл 1')
  await expect(page.getByRole('heading', { name: 'Внесение результатов ПСТО' })).toBeVisible()
  await fillDate(page, 'Дата ПСТО', '2026-08-05')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await sign(true)
  await page.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(page.getByRole('heading', { name: 'Внесение результатов ПСТО' })).toBeHidden()
  await expectWeld({ psto_date: '2026-08-05', psto_result: 'проведено' })
  await expectSignature('system:pstoConclusion', '2026-08-05', true)

  await runNextAction(page, 'Создать заявку ТВМТ · цикл 1')
  await expect(page.getByRole('heading', { name: 'Заявка ТВМТ' })).toBeVisible()
  await fillDate(page, 'Дата заявки', '2026-08-06')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Заявка ТВМТ' })).toBeHidden()
  await expectWeld({ tvmt_request_date: '2026-08-06', tvmt_result: 'ожидает НК' })

  await runNextAction(page, 'Внести результат ТВМТ · цикл 1')
  await expect(page.getByRole('heading', { name: 'Внесение результатов ТВМТ' })).toBeVisible()
  await fillDate(page, 'Дата ТВМТ', '2026-08-07')
  await chooseOptionByLabel(page, 'Результат для выбранных', 'не годен')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await sign()
  await page.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(page.getByRole('heading', { name: 'Внесение результатов ТВМТ' })).toBeHidden()
  await expectWeld({ tvmt_result: 'не годен', tvmt_conclusion_date: '2026-08-07' })
  await expectSignature('system:tvmtConclusion', '2026-08-07')

  await runNextAction(page, 'Создать заявку повторной ПСТО · цикл 2')
  await expect(page.getByRole('heading', { name: 'Заявка ПСТО' })).toBeVisible()
  await fillDate(page, 'Дата заявки', '2026-08-08')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Заявка ПСТО' })).toBeHidden()
  await expectRepeatCycle({ sequence: 2, psto_request_date: '2026-08-08' })
  await expectRequestOnlyHistory(page, 2, '08.08.2026')

  await runNextAction(page, 'Внести результат ПСТО · цикл 2')
  await expect(page.getByRole('heading', { name: 'Внесение результатов ПСТО' })).toBeVisible()
  await fillDate(page, 'Дата ПСТО', '2026-08-09')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await sign(true)
  await page.getByRole('button', { name: 'Сохранить результат' }).click()
  await expect(page.getByRole('heading', { name: 'Внесение результатов ПСТО' })).toBeHidden()
  await expectRepeatCycle({ sequence: 2, psto_date: '2026-08-09', psto_result: 'проведено' })
  await expectSignature('system:pstoConclusion', '2026-08-09', true)

  await runNextAction(page, 'Создать заявку ТВМТ · цикл 2')
  await fillDate(page, 'Дата заявки', '2026-08-10')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()
  await expectRepeatCycle({ sequence: 2, tvmt_request_date: '2026-08-10' })

  await runNextAction(page, 'Внести результат ТВМТ · цикл 2')
  await fillDate(page, 'Дата ТВМТ', '2026-08-11')
  await chooseOptionByLabel(page, 'Результат для выбранных', 'годен')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await sign()
  await page.getByRole('button', { name: 'Сохранить результат' }).click()
  await expectRepeatCycle({ sequence: 2, tvmt_result: 'годен', tvmt_conclusion_date: '2026-08-11' })
  await expectSignature('system:tvmtConclusion', '2026-08-11')

  const lnkRowId = await runNextAction(page, 'Создать заявку НК')
  await expectRequestEditor(page, '/lnk', lnkRowId, 'primary')
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК' })).toBeVisible()
  await fillDate(page, 'Дата заявки', '2026-08-12')
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()
  await expectWeld({ vik_request_date: '2026-08-12', vik_result: 'ожидает НК' })

  await runNextAction(page, 'Внести результат НК')
  await expect(page.getByRole('heading', { name: 'Внесение результатов ЛНК' })).toBeVisible()
  await chooseOptionByLabel(page, 'Метод контроля', 'ВИК')
  await fillDate(page, 'Дата контроля', '2026-08-13')
  await page.getByRole('dialog').getByRole('group', { name: 'Результат для всех выбранных', exact: true }).getByRole('button', { name: 'ремонт', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Разделение документов', exact: true })).toBeInViewport()
  await expect(page.getByRole('status').filter({ hasText: 'Будет создано: 1' })).toBeVisible()
  await sign()
  await page.getByRole('button', { name: 'Сохранить результат' }).click()
  await expectWeld({
    vik_result: 'ремонт',
    vik_conclusion_date: '2026-08-13',
    vik_defect_description: null,
  })
  await expectRepeatedJointCreateTask(page, JOINT, 'F1R1')
  await expectSignature('system:lnkConclusionVik', '2026-08-13')

  await openHeaderMenuItem(page, 'Результат', 'Все результаты ЛНК')
  await expect(page.getByRole('heading', { name: 'Все результаты ЛНК' })).toBeVisible()
  await page.getByRole('dialog').getByLabel('Вид контроля в реестре', { exact: true }).selectOption('vikRequest')
  await page.getByRole('dialog').getByPlaceholder('Стык, линия, заявка или заключение').fill('E2E-L1')
  await page.getByRole('button', { name: new RegExp(`E2E-L1 · ${JOINT}`) }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Редактировать', exact: true }).click()
  await page.getByRole('dialog').getByRole('group', { name: 'Результат выбранного стыка', exact: true }).getByRole('button', { name: 'годен', exact: true }).click()
  await page.getByRole('button', { name: 'Сохранить изменения' }).click()
  await confirmLnkResultChanges(page)
  await expect(page.getByRole('heading', { name: 'Все результаты ЛНК' })).toBeHidden()
  await expectWeld({
    vik_result: 'годен',
    vik_conclusion_date: '2026-08-13',
    vik_defect_description: 'ДНО',
  })
  await expectRepeatedJointCreateTaskToDisappear(page, 'F1R1')
  await expectSignature('system:lnkConclusionVik', '2026-08-13')

  await page.goto('/psto')
  await openHeaderMenuItem(page, 'Результат', 'История ПСТО и ТВМТ')
  await expect(page.getByRole('heading', { name: 'История ПСТО и ТВМТ' })).toBeVisible()
  await page.getByRole('tab', { name: 'Основной цикл' }).click()
  const primaryTvmtCard = page
    .getByRole('heading', { name: 'Заключение ТВМТ' })
    .locator('xpath=ancestor::article')
  await primaryTvmtCard.getByRole('button', { name: 'Редактировать', exact: true }).click()
  await primaryTvmtCard.getByRole('combobox').selectOption({ label: 'годен' })
  await page.getByRole('button', { name: 'Удалить последующие циклы и сохранить' }).click()
  await expect(page.getByRole('heading', { name: 'Исправить ТВМТ и удалить последующие циклы' })).toBeVisible()
  await expect(page.getByText(/Циклы №2 и связанные с ними документы/)).toBeVisible()
  await page.getByRole('button', { name: 'Удалить циклы и сохранить', exact: true }).click()

  await expect(page.getByRole('tab', { name: 'Повтор #2' })).toBeHidden({ timeout: 15_000 })
  await expectWeld({
    tvmt_result: 'годен',
    tvmt_conclusion_date: '2026-08-07',
    vik_request_date: '2026-08-12',
    vik_result: 'годен',
    vik_conclusion_date: '2026-08-13',
  })
  await expectNoRepeatCycleForJoint(JOINT)
  await expectPstoCycleDocumentPosition(JOINT, 1, true)
  await expectPstoCycleDocumentPosition(JOINT, 2, false)
  await expectSignature('system:pstoConclusion', '2026-08-05', true)
  await expectSignature('system:tvmtConclusion', '2026-08-07')

  await page.goto('/documents')
  await page.getByRole('button', { name: 'Заключения ЛНК', exact: true }).click()
  const stageFilterMenu = await openDocumentGridFilter(page, 'stage', 'Этап')
  const stageFilterMenuBox = await stageFilterMenu.boundingBox()
  const viewport = page.viewportSize()
  expect(stageFilterMenuBox).not.toBeNull()
  expect(viewport).not.toBeNull()
  expect(stageFilterMenuBox!.y).toBeGreaterThanOrEqual(0)
  expect(stageFilterMenuBox!.y + stageFilterMenuBox!.height).toBeLessThanOrEqual(viewport!.height)
  expect(await stageFilterMenu.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return [0.25, 0.5, 0.75].every(fraction => element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height * fraction)))
  })).toBe(true)
  await stageFilterMenu.getByRole('button', { name: 'Закрыть фильтр', exact: true }).click()

  await page.getByRole('button', { name: 'Настроить вид', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Настройка вида документов', exact: true })
  const checkedBefore = await settings.locator('input[type="checkbox"]:checked').count()
  await expect(settings.getByRole('checkbox', { name: 'Этап', exact: true })).toBeChecked()
  await settings.getByRole('checkbox', { name: 'Этап', exact: true }).uncheck()
  await expect(settings.locator('input[type="checkbox"]:checked')).toHaveCount(checkedBefore - 1)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-document-history-grid] .ag-header-cell[col-id="stage"]')).toHaveCount(0)

  await page.reload()
  await page.getByRole('button', { name: 'Заявка ПСТО', exact: true }).click()
  await page.getByRole('button', { name: 'Настроить вид', exact: true }).click()
  await expect(settings.getByRole('checkbox', { name: 'Этап', exact: true })).toBeChecked()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Заключения ЛНК', exact: true }).click()
  await page.getByRole('button', { name: 'Настроить вид', exact: true }).click()
  await expect(settings.getByRole('checkbox', { name: 'Этап', exact: true })).not.toBeChecked()
  await expect(settings.locator('input[type="checkbox"]:checked')).toHaveCount(checkedBefore - 1)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-document-history-grid] .ag-header-cell[col-id="stage"]')).toHaveCount(0)
})

test('отмена будущей программы сохраняет выполненное назначение и необходимый повтор', async ({ page }) => {
  await seedCancelledCycleJoint()
  await page.goto('/psto')
  await expect(page.getByText(CANCELLED_CYCLE_JOINT, { exact: true }).first()).toBeVisible()

  const row = await pstoActionRow(page, CANCELLED_CYCLE_JOINT, '__actions')
  await row.getByRole('button', { name: 'Создать заявку ПСТО на этот стык' }).click()
  await expect(page.getByRole('heading', { name: 'Заявка ПСТО' })).toBeVisible()
  await fillDate(page, 'Дата заявки', '2026-08-08')
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()
  await expectRepeatCycleForJoint(CANCELLED_CYCLE_JOINT, {
    sequence: 2,
    psto_request_date: '2026-08-08',
  })
  await expectPstoCycleDocumentPosition(CANCELLED_CYCLE_JOINT, 2, true)

  await page.locator('header').getByRole('button', { name: 'Программа ПСТО', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Программа ПСТО' })).toBeVisible()
  await filterPstoExceptions(page, 'Линии программы ПСТО', 'line', 'E2E-L2')
  await expect(page.getByRole('dialog').getByText('E2E-L2', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Отменить ПСТО', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Отмена ПСТО' })).toBeVisible()
  await page.getByLabel(/Дата решения об отмене ПСТО/).fill('2026-08-09')
  await page.getByLabel('Основание отмены ПСТО', { exact: true }).fill('E2E техническое решение')
  await expect(page.getByText(/Сохраним выполненные назначения: 1. Отменим невыполненные: 0/)).toBeVisible()
  await page.getByRole('button', { name: 'Отменить ПСТО на линии', exact: true }).click()
  // Every joint remains unchanged here; wait for the policy save itself.
  await expect(page.getByRole('heading', { name: 'Отмена ПСТО', exact: true })).toBeHidden()

  await expectDatabaseWeld(CANCELLED_CYCLE_JOINT, {
    psto_required: 'да',
    psto_cancellation_date: null,
    psto_control_basis: null,
    psto_result: 'проведено',
    tvmt_result: 'не годен',
    final_status: 'ожидает НК',
  })
  expect(await withE2eDatabase(async db => (await db.query("select psto_assignment,psto_cancellation_date::text from line_programs where project_title='E2E отмена' and line='E2E-L2'")).rows))
    .toEqual([{ psto_assignment: 'cancelled', psto_cancellation_date: '2026-08-09' }])
  await expectPreControl(CANCELLED_CYCLE_JOINT, {
    method: 'ВИК',
    result: 'годен',
    conclusion_name: 'Заключение ВИК до ТО E2E-2',
  })
  await expectRepeatCycleForJoint(CANCELLED_CYCLE_JOINT, { sequence: 2, psto_request_date: '2026-08-08' })
  await expectPstoCycleDocumentPosition(CANCELLED_CYCLE_JOINT, 2, true)

  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Программа ПСТО' })).toBeHidden()
  await runNextAction(page, 'Внести результат ПСТО · цикл 2', CANCELLED_CYCLE_JOINT)
  await expect(page.getByRole('heading', { name: 'Внесение результатов ПСТО' })).toBeVisible()
  await page.keyboard.press('Escape')
  await openReport(page, 'Сварочный журнал', '/journal')
  await page.getByRole('button', { name: CANCELLED_CYCLE_JOINT, exact: true }).click()
  const picture = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: `Картина стыка ${CANCELLED_CYCLE_JOINT}`, exact: true }),
  })
  await expect(picture.getByText('Сохранённая заявка; выполнение ПСТО не требуется', { exact: false })).toHaveCount(0)
  const psto = picture.locator('section').filter({ has: page.getByRole('heading', { name: 'ПСТО и ТВМТ', exact: true }) })
  await expect(psto.getByText('Цикл 2', { exact: true })).toBeVisible()
  await expect(psto.getByText('Ожидает ПСТО', { exact: true })).toBeVisible()
  await expect(picture.getByText('ТВМТ: не годен', { exact: false })).toBeVisible()
})

test('новая заявка в другом окне не запрещает снятие: свежий предпросмотр и отмена без изменений', async ({ page }, testInfo) => {
  const joint = 'F-STALE-HISTORY'
  const line = 'E2E-STALE-HISTORY'
  await withE2eDatabase(async client => {
    await client.query(`
      insert into weld_joints (
        weld_date, project_title, subtitle_code, line, isometry, joint, spool,
        officiality, revision_actuality, welding_method, connection_type, material_group,
        d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, has_vik, psto_required, pre_heat_treatment_required,
        welding_updated_at, lnk_created_at, lnk_updated_at, psto_created_at, psto_updated_at
      ) values (
        '2026-08-24', 'E2E устаревшее окно', 'E2E-STALE', $1, 'ISO-STALE', $2, 'S-STALE',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2K1', 'E2K1', 'да', 'да', true,
        now(), now(), now(), now(), now()
      )
    `, [line, joint])
  })
  await openPstoLineProgram(page, line)
  await expect(page.getByRole('button', { name: 'Снять назначение', exact: true })).toBeVisible()
  const other = await page.context().newPage()
  try {
    await other.goto('/lnk')
    await runNextAction(other, 'Создать заявку НК до ТО', joint)
    await fillDate(other, 'Дата заявки', '2026-08-25')
    await other.getByRole('button', { name: 'Создать заявку до ТО', exact: true }).click()
    await expect(other.getByRole('heading', { name: 'Заявка ЛНК до ТО' })).toBeHidden()

    let saves = 0
    page.on('request', request => { if (rpcName(request.url()).startsWith('savePstoLineAssignment_')) saves += 1 })
    const requestId = await withE2eDatabase(async db => (await db.query(`select d.id from generated_documents d
      join generated_document_weld_joints a on a.document_id=d.id join weld_joints w on w.id=a.weld_joint_id
      where w.joint=$1 and d.type='system:lnkRequest'`, [joint])).rows[0]?.id)
    expect(requestId).toBeTruthy()
    await page.getByRole('button', { name: 'Снять назначение', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Снятие назначения ПСТО', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Снять назначение', exact: true })).toBeEnabled()
    await expect(page.getByText(/Удалятся только невыполненные позиции заявок/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Перейти к отмене оставшейся работы', exact: true })).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath('stale-psto-removal.png') })
    await page.getByRole('button', { name: 'Отмена', exact: true }).click()
    expect(saves).toBe(0)
    await expectDatabaseWeld(joint, { psto_required: 'да' })
    await expectPreControl(joint, { method: 'ВИК', request_date: '2026-08-25' })
    expect(await withE2eDatabase(async db => (await db.query('select id from generated_documents where id=$1', [requestId])).rows)).toHaveLength(1)
    await page.getByRole('button', { name: 'Снять назначение', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Снятие назначения ПСТО', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Снять назначение', exact: true }).click()
    await expectDatabaseWeld(joint, { psto_required: null })
    await expectPreControl(joint, { method: 'ВИК', request_name: null, request_date: null, result: null })
    expect(await withE2eDatabase(async db => (await db.query('select id from generated_documents where id=$1', [requestId])).rows)).toEqual([])
    expect(saves).toBe(1)
  } finally {
    await other.close()
  }
})

test('позднее назначение ПСТО сохраняет фактический основной НК для постепенного дозаполнения истории', async ({ page }) => {
  await seedLateAssignmentJoint()
  await page.goto('/psto')
  await page.locator('header').getByRole('button', { name: 'Программа ПСТО', exact: true }).click()
  await filterPstoExceptions(page, 'Линии программы ПСТО', 'line', 'E2E-L3')
  await expect(page.getByText('E2E-L3', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Назначить', exact: true }).click()

  await expect(page.getByRole('heading', { name: 'Назначение ПСТО' })).toBeVisible()
  await expect(page.getByText(/Проверено стыков:/)).toBeVisible()
  const submit = page.getByRole('button', { name: 'Назначить ПСТО', exact: true })
  await expect(page.getByRole('button', { name: /Оставить основной|Перенести основной/ })).toHaveCount(0)
  await expect(submit).toBeEnabled()
  await submit.click()

  await expect(page.getByRole('heading', { name: 'Назначение ПСТО' })).toBeHidden()
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК до ТО' })).toBeHidden()

  await expectDatabaseWeld(LATE_ASSIGNMENT_JOINT, {
    psto_required: 'да',
    vik_request: 'Заявка ВИК основная E2E-3',
    vik_request_date: '2026-08-02',
    vik_result: 'годен',
    vik_conclusion_date: '2026-08-03',
    vik_conclusion: 'Заключение ВИК основное E2E-3',
    final_status: 'ожидает заявку до ТО',
  })
  await expectNoPreControl(LATE_ASSIGNMENT_JOINT)

  await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
  const row = await pstoActionRow(page, LATE_ASSIGNMENT_JOINT, '__actions')
  const historicalRowId = await row.getAttribute('row-id')
  const createPstoRequest = row.getByRole('button', { name: 'Создать заявку ПСТО на этот стык' })
  await expect(createPstoRequest).toBeDisabled()
  await expect(createPstoRequest).toHaveAttribute('title', /НК до ТО: ВИК/)

  // Completed primary controls keep the agreed permissive warning. Backfill
  // previous stages through the SP-06 repair actions, without repeating them.
  async function completeHistoricalStage(label: string, expectedStage: string) {
    await page.getByLabel('Диспетчер задач', { exact: true }).getByRole('button', { name: 'Открыть диспетчер', exact: true }).click()
    const workspace = page.getByRole('dialog', { name: 'Диспетчер задач', exact: true })
    const search = workspace.getByRole('textbox', { name: 'Поиск задач диспетчера' })
    await search.fill(LATE_ASSIGNMENT_JOINT)
    await search.press('Enter')
    const task = workspace.locator('[data-dispatcher-workspace-task-row]').filter({ hasText: 'СП-06' })
    await expect(task).toHaveCount(1)
    // Request and result share the same button label while the drawer refreshes.
    await expect(task).toContainText(`не подтверждено завершение предыдущих этапов: ${expectedStage}.`)
    await task.getByRole('button', { name: label, exact: true }).click()
  }

  await completeHistoricalStage('Создать заявку НК до ТО', 'заявка ВИК до ТО, ожидает заявку ПСТО')
  await expectRequestEditor(page, '/lnk', historicalRowId, 'beforeHeatTreatment')
  await expect(page.getByRole('heading', { name: 'Заявка ЛНК до ТО' })).toBeVisible()
  await fillDate(page, 'Дата заявки', '2026-08-01')
  await page.getByRole('button', { name: 'Создать заявку до ТО' }).click()

  await completeHistoricalStage('Внести результат НК до ТО', 'результат ВИК до ТО, ожидает заявку ПСТО')
  await fillDate(page, 'Дата контроля', '2026-08-01')
  await page.getByRole('dialog').getByRole('group', { name: 'Результат для всех выбранных', exact: true }).getByRole('button', { name: 'годен', exact: true }).click()
  await page.getByRole('button', { name: 'Сохранить результат до ТО' }).click()

  await completeHistoricalStage('Открыть ПСТО', 'ожидает заявку ПСТО')
  await expectRequestEditor(page, '/psto', historicalRowId)
  await fillDate(page, 'Дата заявки', '2026-08-01')
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()

  await completeHistoricalStage('Открыть ПСТО', 'ожидает ПСТО')
  await fillDate(page, 'Дата ПСТО', '2026-08-02')
  await page.getByRole('button', { name: 'Сохранить результат' }).click()

  await completeHistoricalStage('Открыть ТВМТ', 'ожидает заявку ТВМТ')
  await fillDate(page, 'Дата заявки', '2026-08-02')
  await page.getByRole('button', { name: 'Создать заявку', exact: true }).click()

  await completeHistoricalStage('Открыть ТВМТ', 'ожидает ТВМТ')
  await fillDate(page, 'Дата ТВМТ', '2026-08-02')
  await chooseOptionByLabel(page, 'Результат для выбранных', 'годен')
  await page.getByRole('button', { name: 'Сохранить результат' }).click()

  await expectDatabaseWeld(LATE_ASSIGNMENT_JOINT, {
    psto_required: 'да',
    tvmt_result: 'годен',
    vik_request: 'Заявка ВИК основная E2E-3',
    vik_request_date: '2026-08-02',
    vik_result: 'годен',
    vik_conclusion_date: '2026-08-03',
    vik_conclusion: 'Заключение ВИК основное E2E-3',
    final_status: 'годен',
    stamp_1_k: 'E2E-K3', stamp_1_k_fact: 'E2E-K3',
    stamp_1_z: null, stamp_1_z_fact: null,
  })
  await expectPreControl(LATE_ASSIGNMENT_JOINT, {
    method: 'ВИК',
    request_date: '2026-08-01',
    result: 'годен',
    conclusion_date: '2026-08-01',
  })
  const completedRow = await pstoActionRow(page, LATE_ASSIGNMENT_JOINT)
  await expect(completedRow.getByText('Создать заявку НК', { exact: true })).toHaveCount(0)
  await revealPstoColumn(page, 'dispatcherTasks')
  const tasks = completedRow.locator('[col-id="dispatcherTasks"]')
  await expect(tasks).toBeVisible()
  // The first pair is complete and the second unused; removed layer fields
  // no longer create SP-03. Finishing historical stages must also clear SP-06.
  await expect(tasks.getByText(/СП-03|СП-06/)).toHaveCount(0)
  await expect(tasks.getByText('СП-04', { exact: false })).toHaveCount(0)
})

test('возобновление отмененной линии также может сохранить фактический основной НК', async ({ page }) => {
  await seedReactivationLine()
  await page.goto('/psto')
  await page.locator('header').getByRole('button', { name: 'Программа ПСТО', exact: true }).click()
  await filterPstoExceptions(page, 'Линии программы ПСТО', 'line', 'E2E-L4')
  await expect(page.getByRole('dialog').getByText('E2E-L4', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Возобновить', exact: true }).click()

  await expect(page.getByRole('heading', { name: 'Возобновление ПСТО' })).toBeVisible()
  await expect(page.getByText(/Проверено стыков:/)).toBeVisible()
  const submit = page.getByRole('button', { name: 'Возобновить ПСТО', exact: true })
  await expect(page.getByRole('button', { name: /Оставить основной|Перенести основной/ })).toHaveCount(0)
  await submit.click()

  await expectDatabaseWeld(REACTIVATED_JOINT, {
    psto_required: 'да',
    psto_cancellation_date: null,
    psto_control_basis: null,
    vik_request: 'Заявка ВИК основная E2E-4',
    vik_result: 'годен',
    final_status: 'ожидает заявку до ТО',
  })
  await expectNoPreControl(REACTIVATED_JOINT)
  await expectDatabaseWeld('F5', {
    psto_required: 'да',
    psto_cancellation_date: null,
    psto_result: 'проведено',
    tvmt_result: 'годен',
  })
})

test('карточка стыка переносит основной НК на линию с ПСТО без автоматического переноса в «До ТО»', async ({ page }) => {
  await seedLineMoveJoint()
  await page.goto('/journal')

  await editJournalJoint(page, LINE_MOVE_JOINT)

  const editor = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Редактирование стыка' }),
  })
  await expect(editor).toBeVisible()
  const lineInput = editor.getByText('Линия', { exact: true }).locator('..').getByRole('textbox')
  await lineInput.fill('E2E-L6')
  await lineInput.press('Tab')

  await expect(page.getByRole('heading', { name: 'Перенос стыка на другую линию' })).toBeVisible()
  await page.getByRole('button', { name: 'Подтвердить перенос', exact: true }).click()
  await expect(editor.getByText(/Все заявки, результаты, заключения и циклы сохранятся/)).toBeVisible()
  await editor.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(editor).toBeHidden()

  await expectDatabaseWeld(LINE_MOVE_JOINT, {
    line: 'E2E-L6',
    psto_required: 'да',
    vik_request: 'Заявка ВИК основная E2E-6',
    vik_request_date: '2026-08-02',
    vik_result: 'годен',
    vik_conclusion_date: '2026-08-03',
    vik_conclusion: 'Заключение ВИК основное E2E-6',
    final_status: 'ожидает заявку до ТО',
  })
  await expectNoPreControl(LINE_MOVE_JOINT)

  await page.goto('/psto')
  const movedRow = await pstoActionRow(page, LINE_MOVE_JOINT, '__actions')
  const createPstoRequest = movedRow.getByRole('button', { name: 'Создать заявку ПСТО на этот стык' })
  await expect(createPstoRequest).toBeDisabled()
  await expect(createPstoRequest).toHaveAttribute('title', /НК до ТО: ВИК/)
})

test('НК до ТО сохраняет этап и документы при смене линии, назначении, отмене и возобновлении ПСТО', async ({ page }, info) => {
  test.setTimeout(180_000)
  await seedStageSynchronizationLines()
  await showOnlyStageSynchronizationFields(page)
  await openPstoLineProgram(page, STAGE_SYNC_SOURCE_LINE)
  await page.getByRole('button', { name: 'Назначить', exact: true }).click()
  await expect(page.getByRole('button', { name: /Перенести основной/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Назначить ПСТО', exact: true })).toBeEnabled()
  await page.getByRole('dialog').screenshot({ path: info.outputPath('assignment-preserves-stages.png') })
  await page.getByRole('button', { name: 'Назначить ПСТО', exact: true }).click()
  await closePstoLineProgram(page)
  await openReport(page, 'ЛНК', '/lnk')
  await runNextAction(page, 'Создать заявку НК до ТО', STAGE_SYNC_JOINT)
  await fillDate(page, 'Дата заявки', '2026-08-20')
  await page.getByRole('button', { name: 'Создать заявку до ТО', exact: true }).click()
  await runNextAction(page, 'Внести результат НК до ТО', STAGE_SYNC_JOINT)
  await fillDate(page, 'Дата контроля', '2026-08-21')
  await page.getByRole('dialog').getByRole('group', { name: 'Результат для всех выбранных', exact: true }).getByRole('button', { name: 'годен', exact: true }).click()
  await page.getByRole('button', { name: 'Сохранить результат до ТО', exact: true }).click()
  const titles = await loadVikDocumentTitles(STAGE_SYNC_JOINT, true)
  await expectVikStageEverywhere(page, { joint: STAGE_SYNC_JOINT, line: STAGE_SYNC_SOURCE_LINE, stage: 'beforeHeatTreatment', titles, completed: true })
  const documentRow = await openLnkDocumentRow(page, titles.request, 'request')
  await documentRow.click({ button: 'right' })
  await expect(page.getByTestId('context-action-menu')).toBeVisible()
  await expect(page.getByRole('button', { name: /Изменить этап/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  // A plain line correction must retain both generated documents and expose
  // the old stage in the journal, document registry and joint picture.
  await moveStageSyncKeepingHistory(page, STAGE_SYNC_TARGET_LINE, true)
  await expectVikStageEverywhere(page, { joint: STAGE_SYNC_JOINT, line: STAGE_SYNC_TARGET_LINE,
    stage: 'beforeHeatTreatment', titles, pstoRequired: null, completed: true })
  await openReport(page, 'Сварочный журнал', '/journal')
  await page.getByRole('button', { name: STAGE_SYNC_JOINT, exact: true }).click()
  const historyPicture = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: `Картина стыка ${STAGE_SYNC_JOINT}`, exact: true }) })
  await expect(historyPicture.getByText(/На текущей линии этап не предусмотрен/)).toBeVisible()
  await expect(historyPicture.getByRole('button', { name: titles.conclusion, exact: true })).toBeVisible()
  await historyPicture.getByRole('button', { name: 'Закрыть', exact: true }).click()
  // The independent line program survives an empty line. Returning to it must
  // restore its assignment without assigning the line again or moving old NK.
  await moveStageSyncKeepingHistory(page, STAGE_SYNC_SOURCE_LINE, false, false)
  await openPstoLineProgram(page, STAGE_SYNC_SOURCE_LINE)
  await expect(page.getByRole('button', { name: 'Назначить', exact: true })).toHaveCount(0)
  await expect(page.getByText('Назначена', { exact: true })).toBeVisible()
  await closePstoLineProgram(page)
  await expectVikStageEverywhere(page, { joint: STAGE_SYNC_JOINT, line: STAGE_SYNC_SOURCE_LINE,
    stage: 'beforeHeatTreatment', titles, completed: true })


  await moveStageSyncKeepingHistory(page, STAGE_SYNC_TARGET_LINE)
  await openPstoLineProgram(page, STAGE_SYNC_TARGET_LINE)
  await page.getByRole('button', { name: 'Назначить', exact: true }).click()
  await page.getByRole('button', { name: 'Назначить ПСТО', exact: true }).click()
  await closePstoLineProgram(page)
  await openPstoLineProgram(page, STAGE_SYNC_TARGET_LINE)
  await page.getByRole('button', { name: 'Отменить ПСТО', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Отмена ПСТО' })).toBeVisible()
  await expect(page.getByText('НК до ТО: ВИК', { exact: true })).toBeVisible()
  await page.getByLabel(/Дата решения об отмене ПСТО/).fill('2026-08-22')
  await page.getByLabel('Основание отмены ПСТО', { exact: true }).fill('Сквозной E2E-тест этапа')
  await page.getByRole('button', { name: 'Отменить ПСТО на линии', exact: true }).click()
  await closePstoLineProgram(page)
  await expectDatabaseWeld('F9', { psto_required: 'отменен' })
  await expectVikStageEverywhere(page, {
    joint: STAGE_SYNC_JOINT,
    line: STAGE_SYNC_TARGET_LINE,
    stage: 'beforeHeatTreatment',
    titles,
    pstoRequired: 'отменен',
    completed: true,
  })

  await openPstoLineProgram(page, STAGE_SYNC_TARGET_LINE)
  await page.getByRole('button', { name: 'Возобновить', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Возобновление ПСТО' })).toBeVisible()
  await page.getByRole('button', { name: 'Возобновить ПСТО', exact: true }).click()
  await closePstoLineProgram(page)
  await expectDatabaseWeld('F9', { psto_required: 'да' })
  await expectVikStageEverywhere(page, {
    joint: STAGE_SYNC_JOINT,
    line: STAGE_SYNC_TARGET_LINE,
    stage: 'beforeHeatTreatment',
    titles,
    completed: true,
  })
})

test('не назначает ПСТО по устаревшему составу линии при одновременном добавлении стыка', async ({ page }) => {
  test.setTimeout(120_000)
  await seedConcurrentPstoLine()
  await openPstoLineProgram(page, CONCURRENT_PSTO_LINE)
  await page.getByRole('button', { name: 'Назначить', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Назначение ПСТО' })).toBeVisible()

  const [lockKey] = getWeldLineMembershipLockKeys([{
    projectTitle: CONCURRENT_PSTO_PROJECT,
    subtitleCode: CONCURRENT_PSTO_SUBTITLE,
    line: CONCURRENT_PSTO_LINE,
  }])
  expect(lockKey).toBeTruthy()

  await withE2eDatabase(async (client) => {
    let committed = false
    await client.query('begin')
    try {
      await client.query('select pg_advisory_xact_lock(hashtext($1))', [lockKey])
      await client.query(`
        insert into weld_joints (
          weld_date, project_title, subtitle_code, line, isometry, joint, spool,
          officiality, revision_actuality, welding_method, connection_type, material_group,
          d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, final_status,
          welding_updated_at, lnk_created_at, lnk_updated_at, psto_created_at, psto_updated_at
        ) values (
          '2026-08-24', $1, $2, $3, 'ISO-E2E-10-B', 'F10-B', 'E2E-S10',
          'действующий', 'актуальная', 'РД', 'СШ', 'M01',
          108, 108, 4, 4, 0.42, 'E2K10', 'E2K10', 'годен',
          now(), now(), now(), now(), now()
        )
      `, [CONCURRENT_PSTO_PROJECT, CONCURRENT_PSTO_SUBTITLE, CONCURRENT_PSTO_LINE])

      const submit = page.getByRole('button', { name: 'Назначить ПСТО', exact: true })
      await submit.click()
      await expect(submit).toBeDisabled()
      await expect.poll(async () => {
        const result = await client.query(`
          select count(*)::int as count
          from pg_stat_activity
          where datname = current_database()
            and pid <> pg_backend_pid()
            and wait_event_type = 'Lock'
            and wait_event = 'advisory'
        `)
        return Number(result.rows[0]?.count ?? 0)
      }, { timeout: 15_000 }).toBeGreaterThan(0)

      await client.query('commit')
      committed = true
    } finally {
      if (!committed) await client.query('rollback')
    }
  })

  await expect(page.getByRole('status').filter({ hasText: 'Открытые данные устарели' })).toBeVisible()
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query(`
      select joint, psto_required
      from weld_joints
      where project_title = $1 and subtitle_code = $2 and line = $3
      order by joint
    `, [CONCURRENT_PSTO_PROJECT, CONCURRENT_PSTO_SUBTITLE, CONCURRENT_PSTO_LINE])
    return result.rows
  })).toEqual([
    { joint: 'F10-A', psto_required: null },
    { joint: 'F10-B', psto_required: null },
  ])
})

type VikDocumentTitles = {
  request: string
  conclusion: string
}

type ExpectedVikStage = 'primary' | 'beforeHeatTreatment'

async function moveStageSyncKeepingHistory(page: Page, targetLine: string, cancelFirst = false, expectsPreview = true) {
  await openReport(page, 'Сварочный журнал', '/journal')
  await editJournalJoint(page, STAGE_SYNC_JOINT)
  const editor = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Редактирование стыка', exact: true }) })
  const calls: string[] = []
  const listener = (request: import('@playwright/test').Request) => { if (request.url().includes('/_serverFn/')) calls.push(rpcName(request.url())) }
  page.on('request', listener)
  try {
    const input = editor.getByText('Линия', { exact: true }).locator('..').getByRole('textbox')
    await input.fill(targetLine)
    await input.press('Tab')
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Перенос стыка на другую линию', exact: true }) })
    if (expectsPreview) {
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Подтвердить перенос', exact: true })).toBeEnabled()
      await expect(dialog.getByRole('button', { name: /Перенести.*НК|Оставить НК/ })).toHaveCount(0)
    } else {
      await expect.poll(() => calls.filter(name => name.startsWith('getPstoWeldLineMovePreview_')).length).toBe(1)
      await expect(dialog).toHaveCount(0)
    }
    if (cancelFirst) {
      await dialog.getByRole('button', { name: 'Вернуться к форме', exact: true }).click()
      await editor.getByRole('button', { name: 'Отмена', exact: true }).click()
      expect(calls.filter(name => name.startsWith('updateWeldJoint_'))).toHaveLength(0)
    } else {
      if (expectsPreview) await dialog.getByRole('button', { name: 'Подтвердить перенос', exact: true }).click()
      await expect(dialog).toBeHidden()
      await expect(editor.getByRole('button', { name: 'Сохранить', exact: true })).toBeEnabled()
      await editor.getByRole('button', { name: 'Сохранить', exact: true }).click()
      await expect(editor).toBeHidden()
      expect(calls.filter(name => name.startsWith('updateWeldJoint_'))).toHaveLength(1)
    }
    expect(calls.filter(name => name.startsWith('getPstoWeldLineMovePreview_'))).toHaveLength(1)
  } finally { page.off('request', listener) }
  if (cancelFirst) await moveStageSyncKeepingHistory(page, targetLine)
}

async function showOnlyStageSynchronizationFields(page: Page) {
  const visibleFieldKeys = new Set([
    'line',
    'joint',
    'pstoRequired',
    'vikRequest',
    'vikResult',
    'vikConclusion',
    'preVikRequest',
    'preVikResult',
    'preVikConclusion',
  ])
  const hiddenFieldKeys = LNK_VISIBLE_FIELD_SECTIONS
    .flatMap((section) => section.fields.map((field) => field.key))
    .filter((fieldKey) => !visibleFieldKeys.has(fieldKey))

  await page.addInitScript(({ storageKey, hiddenFields }) => {
    window.localStorage.setItem(storageKey, JSON.stringify({
      activePreset: 'custom',
      hiddenFieldKeys: hiddenFields,
      customHiddenFieldKeys: hiddenFields,
      collapsedSections: [],
      savedViews: [],
    }))
  }, { storageKey: LNK_REPORT_VIEW_STORAGE_KEY, hiddenFields: hiddenFieldKeys })
}

async function openReport(page: Page, label: string, path: string) {
  await page.goto(path)
  await expect(page).toHaveURL(url => url.pathname === path)
  await expect(page.locator('header').getByRole('heading', { name: label, exact: true })).toBeVisible()
}

async function openPstoLineProgram(page: Page, line: string) {
  await openReport(page, 'ПСТО и ТВМТ', '/psto')
  await page.locator('header').getByRole('button', { name: 'Программа ПСТО', exact: true }).click()
  const program = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Программа ПСТО' }),
  })
  await expect(program).toBeVisible()
  await filterPstoExceptions(page, 'Линии программы ПСТО', 'line', line)
  await expect(program.getByText(line, { exact: true })).toBeVisible()
}

async function closePstoLineProgram(page: Page) {
  const program = page.getByRole('dialog').filter({
    has: page.getByRole('heading', { name: 'Программа ПСТО' }),
  })
  await expect(program).toBeVisible()
  await program.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await expect(program).toBeHidden()
}

async function openLnkDocumentRow(page: Page, title: string, type: 'request' | 'conclusion') {
  await openReport(page, 'Документы', '/documents')
  await page.getByRole('button', {
    name: type === 'request' ? 'Заявка ЛНК' : 'Заключения ЛНК',
    exact: true,
  }).click()
  const row = await documentGridRow(page, title)
  await revealDocumentColumn(page, 'stage')
  await revealDocumentColumn(page, 'line')
  await expect(row.center).toBeVisible()
  return row.center
}

async function expectVikStageEverywhere(page: Page, {
  joint,
  line,
  stage,
  titles,
  pstoRequired = 'да',
  completed = false,
}: {
  joint: string
  line: string
  stage: ExpectedVikStage
  titles: VikDocumentTitles
  pstoRequired?: string | null
  completed?: boolean
}) {
  await expectStoredVikStage({ joint, line, stage, titles, pstoRequired, completed })
  await expectDocumentStage(joint, titles.request, stage === 'beforeHeatTreatment' ? 'beforeHeatTreatment' : undefined)
  if (completed) {
    await expectDocumentStage(joint, titles.conclusion, stage === 'beforeHeatTreatment' ? 'beforeHeatTreatment' : undefined)
  }

  await openReport(page, 'ЛНК', '/lnk')
  const lnkRow = lnkGridRow(page, joint)
  await expect(lnkRow).toBeVisible()
  await expect(lnkRow.locator('[col-id="line"]')).toHaveText(line)
  await revealLnkColumn(page, 'pstoRequired')
  await expect(lnkRow.locator('[col-id="pstoRequired"]')).toHaveText(pstoRequired ?? '')
  await expectVikCells(page, lnkRow, stage, titles, pstoRequired, completed)

  const documentRow = await openLnkDocumentRow(
    page,
    completed ? titles.conclusion : titles.request,
    completed ? 'conclusion' : 'request',
  )
  await expect(documentRow.getByText(stage === 'primary' ? 'Основной' : 'До ТО', { exact: true })).toBeVisible()
  await expect(documentRow.getByText(line, { exact: true })).toBeVisible()
}

async function expectVikCells(
  page: Page,
  row: Locator,
  stage: ExpectedVikStage,
  titles: VikDocumentTitles,
  pstoRequired: string | null,
  completed: boolean,
) {
  // Neither cancellation nor a line move completes/cancels the assigned main VIK.
  const pendingPrimaryResult = 'ожидает заявку'
  const activeResult = completed ? 'годен' : 'ожидает НК'
  const activeConclusion = completed ? titles.conclusion : ''
  const primaryValues = stage === 'primary'
    ? { vikRequest: titles.request, vikResult: activeResult, vikConclusion: activeConclusion }
    : { vikRequest: '', vikResult: pendingPrimaryResult, vikConclusion: '' }
  const preValues = stage === 'beforeHeatTreatment'
    ? { preVikRequest: titles.request, preVikResult: activeResult, preVikConclusion: activeConclusion }
    : { preVikRequest: '', preVikResult: '', preVikConclusion: '' }

  for (const [fieldKey, expectedValue] of Object.entries({ ...primaryValues, ...preValues })) {
    await revealLnkColumn(page, fieldKey)
    await expect(row.locator(`[col-id="${fieldKey}"]`)).toHaveText(expectedValue)
  }
}

async function expectStoredVikStage({
  joint,
  line,
  stage,
  titles,
  pstoRequired,
  completed,
}: {
  joint: string
  line: string
  stage: ExpectedVikStage
  titles: VikDocumentTitles
  pstoRequired: string | null
  completed: boolean
}) {
  const activeResult = completed ? 'годен' : 'ожидает НК'
  const activeConclusionDate = completed ? '2026-08-21' : null
  const activeConclusion = completed ? titles.conclusion : null
  const activeDefectDescription = completed ? 'ДНО' : null
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const weld = await client.query(`
      select id, line, psto_required, vik_request, vik_request_date, vik_result,
             vik_conclusion_date, vik_conclusion, vik_defect_description
      from weld_joints
      where joint = $1
    `, [joint])
    const controls = await client.query(`
      select method, request_name, request_date, result, conclusion_date,
             conclusion_name, defect_description
      from pre_heat_treatment_controls
      where weld_joint_id = $1 and method = 'ВИК'
      order by id
    `, [weld.rows[0]?.id])
    // Both storage forms mean no actual result; the report must display waiting.
    if (weld.rows[0]?.vik_result === 'ожидает заявку') weld.rows[0].vik_result = null
    return {
      weld: pick(weld.rows[0] ?? {}, [
        'line',
        'psto_required',
        'vik_request',
        'vik_request_date',
        'vik_result',
        'vik_conclusion_date',
        'vik_conclusion',
        'vik_defect_description',
      ]),
      controls: controls.rows.map((control) => pick(control, [
        'method',
        'request_name',
        'request_date',
        'result',
        'conclusion_date',
        'conclusion_name',
        'defect_description',
      ])),
    }
  })).toEqual(stage === 'primary'
    ? {
        weld: {
          line,
          psto_required: pstoRequired,
          vik_request: titles.request,
          vik_request_date: '2026-08-20',
          vik_result: activeResult,
          vik_conclusion_date: activeConclusionDate,
          vik_conclusion: activeConclusion,
          vik_defect_description: activeDefectDescription,
        },
        controls: [],
      }
    : {
        weld: {
          line,
          psto_required: pstoRequired,
          vik_request: null,
          vik_request_date: null,
          vik_result: null,
          vik_conclusion_date: null,
          vik_conclusion: null,
          vik_defect_description: null,
        },
        controls: [{
          method: 'ВИК',
          request_name: titles.request,
          request_date: '2026-08-20',
          result: activeResult,
          conclusion_date: activeConclusionDate,
          conclusion_name: activeConclusion,
          defect_description: activeDefectDescription,
        }],
      })
}

async function loadVikDocumentTitles(joint: string, requireConclusion = false): Promise<VikDocumentTitles> {
  let titles: VikDocumentTitles = { request: '', conclusion: '' }
  await expect.poll(async () => {
    titles = await withE2eDatabase(async (client) => {
      const result = await client.query<{
        vik_request: string | null
        vik_conclusion: string | null
        pre_request: string | null
        pre_conclusion: string | null
      }>(`
        select weld.vik_request, weld.vik_conclusion,
               control.request_name as pre_request,
               control.conclusion_name as pre_conclusion
        from weld_joints weld
        left join pre_heat_treatment_controls control
          on control.weld_joint_id = weld.id and control.method = 'ВИК'
        where weld.joint = $1
      `, [joint])
      return {
        request: result.rows[0]?.vik_request ?? result.rows[0]?.pre_request ?? '',
        conclusion: result.rows[0]?.vik_conclusion ?? result.rows[0]?.pre_conclusion ?? '',
      }
    })
    return Boolean(titles.request && (!requireConclusion || titles.conclusion))
  }).toBe(true)
  return titles
}

async function fillDate(page: Page, label: string, value: string) {
  const input = page.getByLabel(label, { exact: true })
  await expect(input).toBeVisible()
  await input.fill(value)
  await expect(input).toHaveValue(value)
}

async function runNextAction(page: Page, title: string, joint = JOINT) {
  const row = new URL(page.url()).pathname === '/psto'
    ? await pstoActionRow(page, joint)
    : await lnkActionRow(page, joint)
  const button = row.getByRole('button', { name: `Выполнить: ${title}`, exact: true })
  await expect(button).toBeVisible({ timeout: 15_000 })
  // Buffered rows can exist below the visible table. Scroll its document owner
  // before clicking: automatic scrollIntoView moves both AG's inner viewport
  // and the page, racing their scroll-position synchronisation.
  await button.evaluate(element => window.scrollBy({
    top: element.getBoundingClientRect().top - window.innerHeight / 2,
    behavior: 'instant',
  }))
  await expect.poll(() => button.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })).toBe(true)
  const rowId = await row.getAttribute('row-id')
  await button.click()
  return rowId
}

async function expectRequestEditor(page: Page, pathname: '/psto' | '/lnk', rowId: string | null, stage: 'primary' | 'beforeHeatTreatment' | null = null) {
  expect(rowId, 'ID выбранного в таблице стыка').toMatch(/^[1-9]\d*$/)
  await expect(page).toHaveURL(url => url.pathname === pathname
    && url.searchParams.get('panel') === 'request-editor'
    && url.searchParams.get('rowId') === rowId
    && url.searchParams.get('stage') === stage)
}

async function expectRepeatedJointCreateTask(page: Page, sourceJoint: string, targetJoint: string) {
  const panel = page.getByLabel('Диспетчер задач', { exact: true })
  await expect(panel).toBeVisible()
  const expand = panel.getByRole('button', { name: 'Развернуть', exact: true })
  if (await expand.isVisible()) await expand.click()
  const codeGroup = page.locator('details').filter({ hasText: 'СП-09' }).first()
  await expect(codeGroup).toBeVisible({ timeout: 15_000 })
  await openDetails(codeGroup)
  const objectGroup = codeGroup.locator('details[data-dispatcher-hierarchy-level="1"]').filter({
    has: page.locator('summary').getByText(sourceJoint, { exact: true }),
  }).first()
  while (await objectGroup.count() === 0) {
    const loadMore = codeGroup.getByRole('button', { name: 'Показать ещё' }).first()
    if (await loadMore.count() === 0) break
    await loadMore.click()
  }
  await expect(objectGroup).toBeVisible()
  await openDetails(objectGroup)
  await expect(objectGroup.getByRole('button', {
    name: new RegExp(`^Создать повторный стык.*${escapeRegExp(targetJoint)}`),
  }).first()).toBeVisible({ timeout: 15_000 })
}

async function expectRepeatedJointCreateTaskToDisappear(page: Page, targetJoint: string) {
  await expect(page.getByRole('button', { name: `Выполнить: Создать ${targetJoint}` })).toHaveCount(0)
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query<{ count: string }>(`
      select count(*)::text as count
      from dispatcher_row_tasks as tasks
      join weld_joints as joints on joints.id = tasks.weld_joint_id
      where joints.project_title = 'E2E проект' and joints.joint = $1 and tasks.code = 'СП-09'
    `, [JOINT])
    return Number(result.rows[0]?.count ?? -1)
  }), { timeout: 15_000 }).toBe(0)
}

async function openDetails(details: ReturnType<Page['locator']>) {
  if (await details.evaluate((element) => element instanceof HTMLDetailsElement && element.open)) return
  await details.locator('summary').first().click()
  await expect(details).toHaveJSProperty('open', true)
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function chooseOptionByLabel(page: Page, label: string, value: string) {
  const select = page.getByLabel(label, { exact: true })
  await expect(select).toBeVisible()
  await select.selectOption({ label: value })
}

async function openHeaderMenuItem(page: Page, menu: string, item: string) {
  await page.locator('header').getByRole('button', { name: menu, exact: true }).click()
  await page.getByRole('button', { name: item, exact: true }).click()
}

async function expectRequestOnlyHistory(page: Page, sequence: number, date: string) {
  const requestName = await withE2eDatabase(async db => (await db.query(sequence === 1
    ? 'select psto_request from weld_joints where joint=$1'
    : 'select c.psto_request from psto_repeat_cycles c join weld_joints w on w.id=c.weld_joint_id where w.joint=$1 and c.sequence=2', [JOINT])).rows[0].psto_request as string)
  for (const entry of ['row', 'registry'] as const) {
    if (entry === 'row') {
      await page.getByRole('button', { name: JOINT, exact: true }).click({ button: 'right' })
      await page.getByRole('button', { name: 'История циклов ПСТО/ТВМТ', exact: true }).click()
    } else {
      await openHeaderMenuItem(page, 'Результат', 'История ПСТО и ТВМТ')
    }
    const history = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'История ПСТО и ТВМТ', exact: true }) })
    await expect(history.getByRole('tab', { name: sequence === 1 ? 'Основной цикл' : `Повтор #${sequence}`, exact: true })).toHaveAttribute('aria-selected', 'true')
    const request = history.getByRole('article').filter({ has: page.getByRole('heading', { name: 'Заявка ПСТО', exact: true }) })
    await expect(request.getByText(requestName, { exact: true })).toBeVisible()
    await expect(request.getByText(`Дата: ${date}`, { exact: true })).toBeVisible()
    await expect(history.getByRole('heading', { name: 'Результат ПСТО', exact: true })).toHaveCount(0)
    if (entry === 'registry') {
      const loaded = page.waitForResponse(response => {
        if (!rpcName(response.url()).startsWith('listPstoWorkflowRows_')) return false
        const payload = response.request().postData() ?? new URL(response.url()).searchParams.get('payload')
        return payload !== null && (deserializeRpcPayload(payload) as { data?: { search?: string } }).data?.search === requestName
      })
      await history.getByPlaceholder('Стык, линия или документ').fill(requestName)
      // Wait for the server-filtered response, not just the immediate local filter.
      const result = await deserializeRpcResponse(await (await loaded).text()) as { result?: Array<{ joint: string }> }
      expect(result.result?.map(row => row.joint)).toEqual([JOINT])
      await expect(request.getByText(requestName, { exact: true })).toBeVisible()
      await expect(history.getByText('Найдено: 1', { exact: true })).toBeVisible()
    }
    await history.getByRole('button', { name: 'Закрыть', exact: true }).click()
  }
  await expectRequestOnlySurfaces(page, requestName, sequence, date)
}

async function expectRequestOnlySurfaces(page: Page, requestName: string, sequence: number, date: string) {
  // The current-cycle table, preview and Excel must already contain the request,
  // without filling the empty result from an earlier cycle.
  await revealPstoColumn(page, 'pstoCycleSummary')
  await expect(pstoRow(page, JOINT).locator('[col-id="pstoCycleSummary"]')).toHaveText(
    `${sequence === 1 ? 'Основной' : `Повтор #${sequence}`} · ожидает ПСТО`,
  )
  await revealPstoColumn(page, 'pstoRequestDate')
  await expect(pstoRow(page, JOINT).locator('[col-id="pstoRequestDate"]')).toHaveText(date)
  await revealPstoColumn(page, 'pstoRequest')
  await pstoRow(page, JOINT).getByRole('button', { name: requestName, exact: true }).click()
  const documentPreview = page.getByRole('dialog', { name: 'Предпросмотр документа', exact: true })
  await expect(documentPreview.getByText(requestName, { exact: true })).toBeVisible()
  await expectRequestPreview(page, requestName, date)
  await documentPreview.getByRole('button', { name: 'Закрыть предпросмотр', exact: true }).click()
  await openHeaderMenuItem(page, 'Показать', 'Текущая версия')
  const report = page.getByRole('dialog', { name: 'Предпросмотр отчёта', exact: true })
  await expect(report.frameLocator('iframe').getByText(requestName, { exact: true })).toBeVisible()
  const downloading = page.waitForEvent('download')
  await report.getByRole('button', { name: 'Скачать Excel', exact: true }).click()
  const file = await downloading
  expect(await file.failure()).toBeNull()
  const workbook = XLSX.read(await readFile((await file.path())!), { type: 'buffer' })
  const values = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[workbook.SheetNames[0]], { header: 1 }).flat()
  expect(values).toContain(requestName)
  await page.keyboard.press('Escape')

  // Each report opens the same complete picture, even when PSTO columns are
  // intentionally absent from the LNK report's own table.
  for (const route of ['/psto', '/journal', '/lnk']) {
    await page.goto(route)
    await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(JOINT)
    await expect(page.getByText('Найдено: 1', { exact: true })).toBeVisible()
    if (route === '/journal') {
      const primary = await withE2eDatabase(async db => (await db.query('select psto_request from weld_joints where joint=$1', [JOINT])).rows[0].psto_request as string)
      await revealJournalColumn(page, 'pstoRequest')
      await page.getByRole('button', { name: primary, exact: true }).click()
      await expectRequestPreview(page, primary, '04.08.2026')
      await documentPreview.getByRole('button', { name: 'Закрыть предпросмотр', exact: true }).click()
    }
    await page.getByRole('button', { name: JOINT, exact: true }).click()
    const picture = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: `Картина стыка ${JOINT}`, exact: true }) })
    const psto = picture.locator('section').filter({ has: page.getByRole('heading', { name: 'ПСТО и ТВМТ', exact: true }) })
    await expect(psto.getByText(`Цикл ${sequence}`, { exact: true })).toBeVisible()
    await expect(psto.getByText('Ожидает ПСТО', { exact: true })).toBeVisible()
    await psto.getByRole('button', { name: requestName, exact: true }).click()
    await expect(documentPreview.getByText(requestName, { exact: true })).toBeVisible()
    await expectRequestPreview(page, requestName, date)
    await documentPreview.getByRole('button', { name: 'Закрыть предпросмотр', exact: true }).click()
    if (sequence > 1) {
      const primary = await withE2eDatabase(async db => (await db.query('select psto_request from weld_joints where joint=$1', [JOINT])).rows[0].psto_request as string)
      await psto.getByRole('button', { name: primary, exact: true }).click()
      await expectRequestPreview(page, primary, '04.08.2026')
      await documentPreview.getByRole('button', { name: 'Закрыть предпросмотр', exact: true }).click()
    }
    await picture.getByRole('button', { name: 'Закрыть', exact: true }).click()
  }

  await page.goto('/documents')
  await page.getByRole('button', { name: 'Заявка ПСТО', exact: true }).click()
  const document = await documentGridRow(page, requestName)
  await expect(document.titleCell).toHaveText(requestName)
  await document.titleCell.getByRole('button', { name: requestName, exact: true }).click()
  await expectRequestPreview(page, requestName, date)
  await documentPreview.getByRole('button', { name: 'Закрыть предпросмотр', exact: true }).click()
  await expectPstoCycleDocumentPosition(JOINT, sequence, true)
  // Reopening the report must keep the pending request available for the next
  // real result save in the lifecycle, without repeating request creation.
  await page.goto('/psto')
  await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(JOINT)
  await expect(page.getByText('Найдено: 1', { exact: true })).toBeVisible()
}

async function installHistoryRequestTemplate() {
  expect(process.env.DOCUMENT_TEMPLATE_STORAGE_PATH).toContain('welding-e2e-templates-')
  const fields = ['joint', 'pstoRequest', 'pstoRequestDate', 'pstoDate', 'heatTreatmentDiagram', 'pstoResult']
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([fields, fields.map(() => '')]), 'Заявка')
  const data = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  historyTemplateKey = `e2e-request-history/${randomUUID()}.xlsx`
  await historyTemplateStore.set(historyTemplateKey, data)
  await withE2eDatabase(async db => {
    expect((await db.query("select id from document_templates where id='pstoRequest'")).rows).toEqual([])
    await db.query(`insert into document_templates(id,blob_key,file_name,file_type,file_size,metadata,constructor_config)
      values('pstoRequest',$1,'history.xlsx','xlsx',$2,$3,$4)`, [historyTemplateKey, data.byteLength,
      JSON.stringify({ fields: [], markerCount: 0, locations: [], warnings: [] }),
      JSON.stringify({ version: 1, sheetName: 'Заявка', repeatRow: 2,
        bindings: fields.map((field, column) => ({ cell: XLSX.utils.encode_cell({ r: 1, c: column }), mode: 'row', field })) })])
  })
}

async function expectRequestPreview(page: Page, name: string, date: string) {
  const preview = page.getByRole('dialog', { name: 'Предпросмотр документа', exact: true })
  await expect(preview.getByText(name, { exact: true })).toBeVisible()
  await expect(preview.frameLocator('iframe').getByText(name, { exact: true })).toBeVisible()
  const downloading = page.waitForEvent('download')
  await preview.getByRole('button', { name: 'Скачать Excel', exact: true }).click()
  const file = await downloading
  expect(await file.failure()).toBeNull()
  expect(file.suggestedFilename()).toBe(`${name}.xlsx`)
  const book = XLSX.read(await readFile((await file.path())!), { type: 'buffer' })
  const sheet = book.Sheets['Заявка']
  expect([sheet.A2?.v, sheet.B2?.v, sheet.C2?.v]).toEqual([JOINT, name, date])
}

async function expectWeld(expected: Record<string, unknown>) {
  return expectDatabaseWeld(JOINT, expected)
}

async function expectDatabaseWeld(joint: string, expected: Record<string, unknown>) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query('select * from weld_joints where joint = $1', [joint])
    return pick(result.rows[0] ?? {}, Object.keys(expected))
  })).toEqual(expected)
}

async function expectRepeatCycle(expected: Record<string, unknown>) {
  return expectRepeatCycleForJoint(JOINT, expected)
}

async function expectRepeatCycleForJoint(joint: string, expected: Record<string, unknown>) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query(`
      select cycle.*
      from psto_repeat_cycles cycle
      inner join weld_joints weld on weld.id = cycle.weld_joint_id
      where weld.joint = $1 and cycle.sequence = $2
    `, [joint, expected.sequence])
    return pick(result.rows[0] ?? {}, Object.keys(expected))
  })).toEqual(expected)
}

async function expectNoRepeatCycleForJoint(joint: string) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query(`
      select count(*)::int as count
      from psto_repeat_cycles cycle
      inner join weld_joints weld on weld.id = cycle.weld_joint_id
      where weld.joint = $1
    `, [joint])
    return result.rows[0]?.count ?? -1
  })).toBe(0)
}

async function expectPstoCycleDocumentPosition(joint: string, sequence: number, expected: boolean) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const weld = await client.query<{ id: number }>('select id from weld_joints where joint = $1', [joint])
    const weldJointId = weld.rows[0]?.id
    if (!weldJointId) return false
    const documents = await client.query<{ source_metadata: string | null }>(`
      select source_metadata
      from generated_documents
      where source_metadata is not null
    `)
    return documents.rows.some((document) => {
      try {
        const metadata = JSON.parse(document.source_metadata ?? '{}') as {
          sourceKind?: string
          sourcePositions?: Array<{ weldJointId?: number; sequence?: number }>
        }
        return metadata.sourceKind === 'pstoCycle' && metadata.sourcePositions?.some((position) => (
          position.weldJointId === weldJointId && position.sequence === sequence
        ))
      } catch {
        return false
      }
    })
  })).toBe(expected)
}

async function expectDocumentStage(joint: string, title: string, sourceKind: string | undefined) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const documents = await client.query<{ source_metadata: string | null }>(`
      select document.source_metadata
      from generated_documents document
      inner join generated_document_weld_joints assignment on assignment.document_id = document.id
      inner join weld_joints weld on weld.id = assignment.weld_joint_id
      where weld.joint = $1 and document.title = $2
    `, [joint, title])
    return documents.rows.map((document) => {
      try {
        return JSON.parse(document.source_metadata ?? '{}').sourceKind ?? null
      } catch {
        return 'invalid-metadata'
      }
    })
  })).toEqual([sourceKind ?? null])
}

async function expectPreControl(joint: string, expected: Record<string, unknown>) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query(`
      select relation.*
      from pre_heat_treatment_controls relation
      inner join weld_joints weld on weld.id = relation.weld_joint_id
      where weld.joint = $1
    `, [joint])
    return pick(result.rows[0] ?? {}, Object.keys(expected))
  })).toEqual(expected)
}

async function expectNoPreControl(joint: string) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query<{ count: number }>(`
      select count(*)::int as count
      from pre_heat_treatment_controls relation
      inner join weld_joints weld on weld.id = relation.weld_joint_id
      where weld.joint = $1
    `, [joint])
    return result.rows[0]?.count ?? -1
  })).toBe(0)
}

async function seedCancelledCycleJoint() {
  await withE2eDatabase(async (client) => {
    const seed = await client.query<{ id: number }>(`
      insert into weld_joints (
        weld_date, project_title, subtitle_code, line, isometry, joint, spool,
        officiality, revision_actuality, welding_method, connection_type, material_group,
        d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, has_vik,
        vik_control_basis, psto_required, psto_request, psto_request_date,
        psto_date, heat_treatment_diagram, psto_result, tvmt_request,
        tvmt_request_date, tvmt_result, tvmt_conclusion_date, tvmt_conclusion,
        final_status, welding_updated_at, psto_created_at, psto_updated_at,
        lnk_created_at, lnk_updated_at
      ) values (
        '2026-08-01', 'E2E отмена', 'E2E-002', 'E2E-L2', 'ISO-E2E-2', 'F2', 'E2E-S2',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2E-K2', 'E2E-K2', 'да',
        'проект', 'да', 'Заявка ПСТО E2E-2', '2026-08-04',
        '2026-08-05', 'Диаграмма E2E-2', 'проведено', 'Заявка ТВМТ E2E-2',
        '2026-08-06', 'не годен', '2026-08-07', 'Заключение ТВМТ E2E-2',
        'ожидает заявку', now(), now(), now(), now(), now()
      )
      returning id
    `)
    const weldJointId = seed.rows[0]?.id
    if (!weldJointId) throw new Error('E2E cancellation seed was not created')
    await client.query(`
      insert into pre_heat_treatment_controls (
        weld_joint_id, method, request_name, request_date, result, conclusion_date, conclusion_name
      ) values (
        $1, 'ВИК', 'Заявка ВИК до ТО E2E-2', '2026-08-02',
        'годен', '2026-08-03', 'Заключение ВИК до ТО E2E-2'
      )
    `, [weldJointId])
  })
}

async function seedLateAssignmentJoint() {
  // Historical requirement retained through earlier line/program changes.
  await withE2eDatabase(async (client) => {
    await client.query(`
      insert into weld_joints (pre_heat_treatment_required,
        weld_date, project_title, subtitle_code, line, isometry, joint, spool,
        officiality, revision_actuality, welding_method, connection_type, material_group,
        d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, has_vik,
        vik_control_basis, vik_request, vik_request_date, vik_result,
        vik_conclusion_date, vik_conclusion, final_status,
        welding_updated_at, lnk_created_at, lnk_updated_at
      ) values (true,
        '2026-08-01', 'E2E позднее назначение', 'E2E-003', 'E2E-L3', 'ISO-E2E-3', 'F3', 'E2E-S3',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2E-K3', 'E2E-K3', 'да',
        'проект', 'Заявка ВИК основная E2E-3', '2026-08-02', 'годен',
        '2026-08-03', 'Заключение ВИК основное E2E-3', 'годен',
        now(), now(), now()
      )
    `)
  })
}

async function seedReactivationLine() {
  // Historical requirement retained through earlier line/program changes.
  await withE2eDatabase(async (client) => {
    await client.query(`
      insert into weld_joints (pre_heat_treatment_required,
        weld_date, project_title, subtitle_code, line, isometry, joint, spool,
        officiality, revision_actuality, welding_method, connection_type, material_group,
        d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, has_vik,
        vik_control_basis, vik_request, vik_request_date, vik_result,
        vik_conclusion_date, vik_conclusion, psto_required, psto_cancellation_date,
        psto_control_basis, final_status, welding_updated_at, lnk_created_at,
        lnk_updated_at, psto_created_at, psto_updated_at
      ) values (true,
        '2026-08-01', 'E2E возобновление', 'E2E-004', 'E2E-L4', 'ISO-E2E-4', 'F4', 'E2E-S4',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2E-K4', 'E2E-K4', 'да',
        'проект', 'Заявка ВИК основная E2E-4', '2026-08-02', 'годен',
        '2026-08-03', 'Заключение ВИК основное E2E-4', 'отменен', '2026-08-04',
        'E2E отмена', 'годен', now(), now(), now(), now(), now()
      ), (false,
        '2026-08-01', 'E2E возобновление', 'E2E-004', 'E2E-L4', 'ISO-E2E-5', 'F5', 'E2E-S4',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2E-K5', 'E2E-K5', null,
        null, null, null, null,
        null, null, 'отменен', '2026-08-08',
        'E2E отмена', 'годен', now(), now(), now(), now(), now()
      )
    `)
    await client.query(`
      update weld_joints
      set psto_request = 'Заявка ПСТО E2E-5', psto_request_date = '2026-08-04',
          psto_date = '2026-08-05', heat_treatment_diagram = 'Диаграмма E2E-5',
          psto_result = 'проведено', tvmt_request = 'Заявка ТВМТ E2E-5',
          tvmt_request_date = '2026-08-06', tvmt_result = 'годен',
          tvmt_conclusion_date = '2026-08-07', tvmt_conclusion = 'Заключение ТВМТ E2E-5'
      where joint = 'F5'
    `)
  })
}

async function seedLineMoveJoint() {
  // Historical requirement retained through earlier line/program changes.
  await withE2eDatabase(async (client) => {
    await client.query(`
      insert into weld_joints (pre_heat_treatment_required,
        weld_date, project_title, subtitle_code, line, isometry, joint, spool,
        officiality, revision_actuality, welding_method, connection_type, material_group,
        d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, has_vik,
        vik_control_basis, vik_request, vik_request_date, vik_result,
        vik_conclusion_date, vik_conclusion, psto_required, final_status,
        welding_updated_at, lnk_created_at, lnk_updated_at, psto_created_at,
        psto_updated_at
      ) values (true,
        '2026-08-01', 'E2E перенос', 'E2E-006', 'E2E-L5', 'ISO-E2E-6', 'F6', 'E2E-S6',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2K6', 'E2K6', 'да',
        'проект', 'Заявка ВИК основная E2E-6', '2026-08-02', 'годен',
        '2026-08-03', 'Заключение ВИК основное E2E-6', null, 'годен',
        now(), now(), now(), now(), now()
      ), (false,
        '2026-08-01', 'E2E перенос', 'E2E-006', 'E2E-L6', 'ISO-E2E-7', 'F7', 'E2E-S7',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2K6', 'E2K6', null,
        null, null, null, null,
        null, null, 'да', 'ожидает НК',
        now(), now(), now(), now(), now()
      )
    `)
    await client.query(`
      insert into welder_stamps (
        naks_stamp, welder_name, weld_type, material_groups,
        diameter_from, diameter_to, thickness_from, thickness_to,
        valid_from, valid_to, naks_permits
      ) values (
        'E2K6', 'E2E сварщик', 'РД', 'M01',
        '1', '1000', '1', '100', '2026-01-01', '2026-12-31',
        '[{"id":"e2e-naks-6","weldType":"РД","materialGroups":"M01","diameterFrom":"1","diameterTo":"1000","thicknessFrom":"1","thicknessTo":"100","validFrom":"2026-01-01","validTo":"2026-12-31","note":"","archived":false}]'
      )
    `)
  })
}

async function seedStageSynchronizationLines() {
  // Historical requirement retained through earlier line/program changes.
  await withE2eDatabase(async (client) => {
    await client.query(`
      insert into weld_joints (pre_heat_treatment_required,
        weld_date, project_title, subtitle_code, line, isometry, joint, spool,
        officiality, revision_actuality, welding_method, connection_type, material_group,
        d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, has_vik,
        vik_control_basis, psto_required, final_status, welding_updated_at,
        lnk_created_at, lnk_updated_at, psto_created_at, psto_updated_at
      ) values (true,
        '2026-08-19', 'E2E синхронизация этапа', 'E2E-008', $1,
        'ISO-E2E-8', $2, 'E2E-S8', 'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2K8', 'E2K8', 'да', 'проект', null,
        'ожидает заявку', now(), now(), now(), now(), now()
      ), (false,
        '2026-08-19', 'E2E синхронизация этапа', 'E2E-008', $3,
        'ISO-E2E-9', 'F9', 'E2E-S9', 'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2K9', 'E2K9', null, null, null,
        'годен', now(), now(), now(), now(), now()
      )
    `, [STAGE_SYNC_SOURCE_LINE, STAGE_SYNC_JOINT, STAGE_SYNC_TARGET_LINE])
    await client.query(`
      insert into welder_stamps (
        naks_stamp, welder_name, weld_type, material_groups,
        diameter_from, diameter_to, thickness_from, thickness_to,
        valid_from, valid_to, naks_permits
      ) values (
        'E2K8', 'E2E сварщик 8', 'РД', 'M01',
        '1', '1000', '1', '100', '2026-01-01', '2026-12-31',
        '[{"id":"e2e-naks-8","weldType":"РД","materialGroups":"M01","diameterFrom":"1","diameterTo":"1000","thicknessFrom":"1","thicknessTo":"100","validFrom":"2026-01-01","validTo":"2026-12-31","note":"","archived":false}]'
      )
    `)
  })
}

async function seedConcurrentPstoLine() {
  await withE2eDatabase(async (client) => {
    await client.query(`
      insert into weld_joints (
        weld_date, project_title, subtitle_code, line, isometry, joint, spool,
        officiality, revision_actuality, welding_method, connection_type, material_group,
        d1, d2, t1, t2, wdi, stamp_1_k, stamp_1_k_fact, final_status,
        welding_updated_at, lnk_created_at, lnk_updated_at, psto_created_at, psto_updated_at
      ) values (
        '2026-08-24', $1, $2, $3, 'ISO-E2E-10-A', 'F10-A', 'E2E-S10',
        'действующий', 'актуальная', 'РД', 'СШ', 'M01',
        108, 108, 4, 4, 0.42, 'E2K10', 'E2K10', 'годен',
        now(), now(), now(), now(), now()
      )
    `, [CONCURRENT_PSTO_PROJECT, CONCURRENT_PSTO_SUBTITLE, CONCURRENT_PSTO_LINE])
  })
}

async function expectDatabaseRow(table: 'pre_heat_treatment_controls', expected: Record<string, unknown>) {
  await expect.poll(async () => withE2eDatabase(async (client) => {
    const result = await client.query(`
      select relation.*
      from ${table} relation
      inner join weld_joints weld on weld.id = relation.weld_joint_id
      where weld.joint = $1
    `, [JOINT])
    return pick(result.rows[0] ?? {}, Object.keys(expected))
  })).toEqual(expected)
}

function pick(source: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, normalizeDatabaseValue(source[key])]))
}

function normalizeDatabaseValue(value: unknown) {
  if (value instanceof Date) {
    const year = value.getFullYear()
    const month = String(value.getMonth() + 1).padStart(2, '0')
    const day = String(value.getDate()).padStart(2, '0')
    return `${year}-${month}-${day}`
  }
  return value
}
