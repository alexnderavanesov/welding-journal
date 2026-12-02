import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import * as XLSX from 'xlsx'
import { createDocumentTemplateFileStore, resolveDocumentTemplateStorageDirectory } from '../../src/server/document-template-files'
import { withE2eDatabase } from '../database'
import { withLineJournalRegistry } from '../line-journal-fixture'
import { documentGridRow } from '../document-grid'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { deserializeRpcResponse, rpcName, serializeRpcData, siblingRpcUrl } from '../rpc'
import { auditSqlCount } from '../audit-sql'

const types = [
  ['checklist', 'Чек-лист'],
  ['zni', 'ЗНИ'],
] as const
const project = 'E2E выбор состава документа'
const day = '2026-08-04'
const narrowLine = 'E2E-FORM-A'
const otherLine = 'E2E-FORM-B'
const spreadsheetFields = ['joint', 'line', 'isometry', 'weldDate'] as const
const scale = process.env.E2E_DOCUMENT_GENERATION_SCALE === '1'
const store = createDocumentTemplateFileStore(resolveDocumentTemplateStorageDirectory())
let templateKey = ''

function generationUrl() {
  return (
    '/documents?' +
    new URLSearchParams({ type: 'checklist', tab: 'generation', from: day, to: '2026-11-30', projects: JSON.stringify([project]) })
  )
}

async function seedSelection(unit: number, includeLabNote = false, includeLineJournal = false) {
  expect(process.env.DOCUMENT_TEMPLATE_STORAGE_PATH).toContain('welding-e2e-templates-')
  const fields = includeLabNote ? [...spreadsheetFields, 'lnkNote'] : [...spreadsheetFields]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([fields, fields.map(() => '')]), 'Бланк')
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
  templateKey = 'selection/' + randomUUID() + '.xlsx'
  await store.set(templateKey, bytes)
  await withLineProgramFixture(async (db) => {
    const templateTypes: string[] = types.map(([type]) => type)
    if (includeLineJournal) templateTypes.push('weldingJournal')
    for (const type of templateTypes) {
      await db.query(
        `insert into document_templates(id,blob_key,file_name,file_type,file_size,metadata,options,constructor_config)
        values ($1,$2,'selection.xlsx','xlsx',$3,$4,$5,$6)`,
        [
          type,
          templateKey,
          bytes.byteLength,
          JSON.stringify({ fields: [], markerCount: 0, locations: [], warnings: [] }),
          JSON.stringify({ [type]: { officialOnly: true, actualOnly: true, splitMode: 'project' } }),
          JSON.stringify({
            version: 1,
            sheetName: 'Бланк',
            repeatRow: 2,
            bindings: fields.map((field, index) => ({ cell: XLSX.utils.encode_cell({ c: index, r: 1 }), mode: 'row', field })),
            nameConfig: {
              parts: type === 'weldingJournal' ? [{ type: 'text', text: 'JSR-' }, { type: 'field', field: 'line' }] : [
                { type: 'text', text: type + '-AUTO-' },
                { type: 'field', field: '__documentNumber' },
              ],
            },
          }),
        ],
      )
    }
    // Each exclusion has its own cause. Selected positions all have stable, unique numbers.
    await db.query(
      `insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,officiality,revision_actuality,isometry)
      select $1,'E2E-FORM',case when n<=5 then $2 else $3 end,'F'||lpad(n::text,6,'0'),
        case when n>19*$4 then date '2026-08-03' else date '2026-08-04' end,
        case when n>18*$4 and n<=19*$4 then 'неофициальный' else 'действующий' end,
        case when n>17*$4 and n<=18*$4 then 'не актуален' else 'актуальная' end,
        'ISO-'||n from generate_series(1,20*$4) n`,
      [project, narrowLine, otherLine, unit],
    )
    if (includeLabNote) await db.query("update weld_joints set lnk_note='LAB-FORM-'||joint where project_title=$1", [project])
    await db.query('analyze weld_joints')
  })
}

test.afterEach(async ({ page }) => {
  await page.close()
  if (templateKey) {
    await withE2eDatabase((db) => db.query('delete from document_templates where blob_key=$1', [templateKey]))
    await cleanupLineProgramProjects([project])
    await store.delete(templateKey)
    templateKey = ''
  }
})

test('both manually generated documents preserve every filtered member in history and Excel beyond the preview', async ({ page }, info) => {
  test.setTimeout(scale ? 900_000 : 120_000)
  const unit = scale ? 1000 : 1
  await seedSelection(unit)
  // Numeric joint names do not necessarily have fixed-width digits.
  const firstLineJoints = ['F2', 'F10', 'F11', 'F20', 'F100']
  await withLineProgramFixture(db => db.query(
    "update weld_joints set joint=($1::text[])[substr(isometry, 5)::int] where project_title=$2 and line=$3",
    [firstLineJoints, project, narrowLine],
  ))
  const expected = Array.from({ length: 17 * unit }, (_, i) => {
    const n = i + 1
    return [firstLineJoints[i] ?? 'F' + String(n).padStart(6, '0'), n <= 5 ? narrowLine : otherLine, 'ISO-' + n, '04.08.2026']
  })
  const measurements = []
  await page.goto(generationUrl())
  for (const [type, label] of types) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await page.getByRole('tab', { name: 'Формирование' }).click()
    await expect(page.getByText('Лист «Бланк»: показаны первые 3 из ' + expected.length, { exact: true })).toBeVisible({ timeout: 90_000 })
    await expect(page.getByText(expected[0][0], { exact: true })).toBeVisible()
    await expect(page.getByText(expected[3][0], { exact: true })).toHaveCount(0)
    const useTemplateName = type === 'checklist'
    const manualName = 'E2E-FORM-' + type
    if (!useTemplateName) await page.getByLabel('Название документа').fill(manualName)
    const start = performance.now()
    const pendingSave = page.waitForResponse((r) => rpcName(r.url()).startsWith('saveDocumentGenerationSelection_'), { timeout: 240_000 })
    await page.getByRole('button', { name: 'Сформировать', exact: true }).click()
    const saved = await pendingSave
    await expect(page.getByText(/сформирован и добавлен в историю\./)).toBeVisible({ timeout: 240_000 })
    expect(saved.status()).toBe(200)
    // No full membership or versions cross the network on this command.
    expect(saved.request().postDataBuffer()!.length).toBeLessThan(12_000)
    const documents = await withE2eDatabase(
      async (db) =>
        (
          await db.query(
            `select distinct d.id,d.title,d.row_count,d.document_number from generated_documents d
      join generated_document_weld_joints r on r.document_id=d.id join weld_joints j on j.id=r.weld_joint_id
      where j.project_title=$1 and d.type=$2`,
            [project, type],
          )
        ).rows,
    )
    expect(documents).toHaveLength(1)
    const doc = documents[0]
    expect(doc.title).toBe(useTemplateName ? type + '-AUTO-' + doc.document_number : manualName)
    expect(doc.row_count).toBe(expected.length)
    const links = await withE2eDatabase(
      async (db) =>
        (
          await db.query(
            "select j.joint,j.line,j.isometry,to_char(j.weld_date,'DD.MM.YYYY') as day from generated_document_weld_joints r join weld_joints j on j.id=r.weld_joint_id where document_id=$1 order by j.id",
            [doc.id],
          )
        ).rows,
    )
    expect(links.map((r) => [r.joint, r.line, r.isometry, r.day])).toEqual(expected)
    const history = await withE2eDatabase(
      async (db) =>
        (
          await db.query(
            `select count(*)::int as recorded,
      count(distinct c.joint_id)::int as joints, count(distinct a.id)::int as operations from audit_changes c
      join audit_operations a on a.id=c.operation_id
      join generated_document_weld_joints r on r.document_id=$1 and r.weld_joint_id=c.joint_id
        and c.entity_id=r.document_id::text||':'||r.weld_joint_id::text
      where a.action='saveDocumentGenerationSelection' and a.actor_name='Владелец E2E'
        and c.kind='create' and c.entity='generated_document_weld_joints'`,
            [doc.id],
          )
        ).rows[0],
    )
    expect(history).toEqual({ recorded: expected.length, joints: expected.length, operations: 1 })
    const saveAndVerificationMs = performance.now() - start
    await page.getByRole('tab', { name: 'История' }).click()
    const row = await documentGridRow(page, doc.title)
    const downloadStart = performance.now()
    const pending = page.waitForEvent('download', { timeout: 240_000 })
    await row.actions.getByTitle('Скачать Excel', { exact: true }).click()
    const download = await pending
    expect(await download.failure()).toBeNull()
    const file = await readFile((await download.path())!)
    const downloadMs = performance.now() - downloadStart
    expect(download.suggestedFilename()).toBe(doc.title + '.xlsx')
    const book = XLSX.read(file, { type: 'buffer' })
    const contents = XLSX.utils.sheet_to_json<string[]>(book.Sheets['Бланк'], { header: 1, blankrows: false })
    expect(contents.slice(1)).toEqual(expected)
    measurements.push({
      type,
      total: expected.length,
      saveAndVerificationMs,
      downloadMs,
      bytes: file.length,
      saveRequestBytes: saved.request().postDataBuffer()!.length,
    })
    await writeFile(info.outputPath('composition.json'), JSON.stringify(measurements, null, 2))
  }
})

test('automatic line journals show the last registry update and download the current composition', async ({ page, baseURL }) => withLineJournalRegistry(async () => {
  await seedSelection(1, false, true)
  const calls: string[] = []
  let registryRpc = ''
  page.on('request', request => {
    const name = rpcName(request.url())
    if (name) calls.push(name)
    if (name.startsWith('listRemoteGeneratedDocumentHistoryGrid_')) registryRpc = request.url()
  })
  await page.goto('/documents?type=weldingJournal&tab=generation')
  await expect(page.getByRole('tab', { name: 'Формирование' })).toHaveCount(0)
  const update = page.getByRole('button', { name: 'Обновить', exact: true })
  const search = page.getByRole('textbox', { name: 'Поиск документов' })
  const refresh = async () => {
    const completed = page.waitForResponse(response => rpcName(response.url()).startsWith('refreshLineWeldingJournals_'))
    await update.click()
    expect((await completed).ok()).toBe(true)
    await expect(update).toBeEnabled()
    await expect(page.locator('.line-welding-journal-refresh time')).toHaveText(/\d{2}:\d{2}:\d{2}/)
    await expect(page.locator('.line-welding-journal-refresh [role="status"]')).toContainText('МСК')
  }
  await expect(update).toBeVisible()
  const box = await update.boundingBox(), searchBox = await search.boundingBox()
  expect(box!.x + box!.width).toBeLessThanOrEqual(searchBox!.x)
  expect(calls.filter(name => /^(refreshLineWeldingJournals|getDocumentGenerationData|getDocumentGenerationScopeOptions)_/.test(name))).toEqual([])
  await refresh()
  const title = 'JSR-' + narrowLine
  const row = await documentGridRow(page, title)
  await expect(row.actions.getByRole('button', { name: 'Удалить документ' })).toHaveCount(0)
  await row.titleCell.click({ button: 'right' })
  await expect(page.getByTestId('context-action-menu')).toBeVisible()
  await expect(page.getByTestId('context-action-menu').getByText(/Удалить документ|Повторить с параметрами/)).toHaveCount(0)
  await page.keyboard.press('Escape')

  const { updated_at: updatedAt, ...copy } = await withE2eDatabase(async db => (await db.query(
    "select id,document_number,updated_at from generated_documents where journal_project=$1 and journal_line=$2", [project, narrowLine])).rows[0])
  // Even an owner using the deletion action of an older client cannot remove a published journal.
  const rejected = await page.request.post(siblingRpcUrl(registryRpc, 'deleteRemoteGeneratedDocument_createServerFn_handler'), {
    data: await serializeRpcData({ id: copy.id, expectedUpdatedAt: updatedAt.toISOString() }),
    headers: { origin: baseURL!, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-tsr-serverFn': 'true' },
  })
  const reply = await deserializeRpcResponse(await rejected.text()) as { error?: Error }
  expect(reply.error?.message).toContain('ЖСР ведётся автоматически')
  // Edits after publication immediately affect opening the line. Registry titles change at refresh.
  await withLineProgramFixture(async db => {
    await db.query("update weld_joints set line='E2E-FORM-C' where project_title=$1 and joint='F000001'", [project])
    await db.query("update weld_joints set isometry='ISO-CURRENT', weld_date='2026-08-01' where project_title=$1 and joint='F000002'", [project])
  })
  const download = page.waitForEvent('download')
  await row.actions.getByTitle('Скачать Excel', { exact: true }).click()
  const workbook = XLSX.read(await readFile((await (await download).path())!), { type: 'buffer' })
  const written = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets['Бланк'], { header: 1, blankrows: false }).slice(1)
  expect(written.map(cells => cells[0])).toEqual(['F000002','F000003','F000004','F000005'])
  expect(written[0].slice(2)).toEqual(['ISO-CURRENT', '01.08.2026'])
  expect(calls.filter(name => name.startsWith('refreshLineWeldingJournals_'))).toHaveLength(1)

  await page.goto('/settings?tab=templates&group=general&template=weldingJournal')
  await expect(page.getByLabel('Разделять по')).toHaveCount(0)
  await page.getByRole('checkbox', { name: /Учет официальных стыков/ }).uncheck()
  await page.getByRole('button', { name: 'Сохранить параметры документа' }).click()
  await expect(page.getByText('Параметры документа сохранены.')).toBeVisible()
  await withE2eDatabase(db => db.query(
    "update document_templates set constructor_config=jsonb_set(constructor_config::jsonb,'{nameConfig,parts,0,text}',to_jsonb('JSR2-'::text))::text where id='weldingJournal' and blob_key=$1", [templateKey]))
  await page.goto('/documents?type=weldingJournal')
  await refresh()
  const refreshed = await documentGridRow(page, 'JSR2-' + narrowLine)
  await expect(refreshed.center.locator('[col-id="period"]')).toHaveText('01.08.2026 - 04.08.2026')
  expect(await withE2eDatabase(async db => (await db.query(
    "select id,document_number,row_count from generated_documents where journal_project=$1 and journal_line=$2", [project,narrowLine])).rows[0]))
    .toEqual({ ...copy, row_count: 4 })
  expect(await withE2eDatabase(async db => (await db.query(
    "select journal_line,row_count from generated_documents where journal_project=$1 and row_count>0 order by journal_line", [project])).rows))
    .toEqual([{ journal_line: narrowLine, row_count: 4 }, { journal_line: otherLine, row_count: 14 }, { journal_line: 'E2E-FORM-C', row_count: 1 }])
  await page.goto('/journal?panel=generate&type=weldingJournal')
  await expect(page).toHaveURL(/\/documents\?type=weldingJournal&tab=history/)
  await expect((await documentGridRow(page, 'JSR2-' + narrowLine)).titleCell).toBeVisible()
  expect(calls.filter(name => /^(getDocumentGenerationData|getDocumentGenerationScopeOptions)_/.test(name))).toHaveLength(0)
}))

test('a template first published by another operator replaces the built-in preview before saving', async ({ page, context }) => {
  await seedSelection(1)
  await withE2eDatabase(db => db.query("delete from document_templates where id='checklist' and blob_key=$1", [templateKey]))
  const settings = await context.newPage()
  const fileName = 'first-publication.xlsx'
  try {
    await page.goto(generationUrl())
    await expect(page.getByText(/показаны первые 3 из 19$/)).toBeVisible()
    await expect(page.getByText('Системная форма', { exact: true })).toBeVisible()
    await page.getByLabel('Название документа').fill('FIRST-PUBLICATION')

    await settings.goto('/settings?tab=templates&group=general&template=checklist')
    const chooser = settings.waitForEvent('filechooser')
    await settings.getByRole('button', { name: 'Загрузить первый шаблон' }).click()
    await (await chooser).setFiles({ name: fileName, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from((await store.get(templateKey))!) })
    await expect(settings.getByText(fileName, { exact: true })).toBeVisible()
    await settings.getByRole('checkbox', { name: /Учет официальных стыков/ }).check()
    await settings.getByLabel('Разделять по').selectOption('line')
    await settings.getByRole('button', { name: 'Сохранить параметры документа' }).click()
    await expect(settings.getByText('Параметры документа сохранены.')).toBeVisible()

    const save = page.getByRole('button', { name: 'Сформировать', exact: true })
    await save.click()
    const conflict = page.getByRole('alert').filter({ hasText: 'Шаблон изменился' })
    await expect(conflict).toBeVisible()
    await expect(save).toBeDisabled()
    expect((await withE2eDatabase(db => db.query("select id from generated_documents where title like 'FIRST-PUBLICATION%'"))).rowCount).toBe(0)
    await conflict.getByRole('button', { name: 'Повторить загрузку' }).click()
    await expect(page.getByText(/показаны первые 3 из 18$/)).toBeVisible()
    await page.getByRole('button', { name: 'Сформировать (2)' }).click()
    await expect(page.getByText(/Сформировано документов «Чек-лист»: 2/)).toBeVisible()
    const documents = await withE2eDatabase(db => db.query(
      "select title, row_count from generated_documents where title like 'FIRST-PUBLICATION%' order by title",
    ))
    expect(documents.rows).toEqual([{ title: 'FIRST-PUBLICATION (1)', row_count: 5 }, { title: 'FIRST-PUBLICATION (2)', row_count: 13 }])
  } finally {
    await settings.close()
    const removed = await withE2eDatabase(db => db.query("delete from document_templates where id='checklist' and file_name=$1 returning blob_key", [fileName]))
    for (const row of removed.rows) await store.delete(row.blob_key)
  }
})

test('failed composition can be retried and narrowed by line or date before any successful preview', async ({ page }) => {
  await seedSelection(1)
  // Real options outside the chosen period still let the operator narrow a failed request.
  await withLineProgramFixture(async (db) => {
    await db.query(
      `insert into weld_joints(project_title,subtitle_code,line,joint,weld_date)
      select $1,'EARLIER','A-OPTION-'||lpad(n::text,3,'0'),'F1',date '2026-01-01' from generate_series(1,150) n`,
      [project],
    )
    await db.query("update weld_joints set line=$1,subtitle_code=$2 where project_title=$3 and joint='F000005'", [
      '\t' + narrowLine + '\u00a0',
      '\u00a0E2E-FORM\t',
      project,
    ])
  })
  let fail = true,
    failures = 0
  await page.route(
    (url) => rpcName(url.href).startsWith('getDocumentGenerationData_'),
    async (route) => {
      if (!fail) return route.continue()
      failures++
      await route.fulfill({ status: 500, contentType: 'text/plain', body: 'Synthetic preview failure' })
    },
  )
  await page.goto(generationUrl())
  const error = page.getByRole('alert').filter({ hasText: 'Не удалось загрузить стыки для документа' })
  await expect(error).toBeVisible()
  await expect(page.getByRole('button', { name: 'Сформировать', exact: true })).toBeDisabled()
  await error.getByRole('button', { name: 'Повторить загрузку' }).click()
  await expect.poll(() => failures).toBe(2)
  await expect(error).toBeVisible()
  const lines = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Линии' }) })
  await lines.locator('summary').click()
  await expect(lines.getByRole('checkbox').first()).toBeVisible()
  expect(await lines.getByRole('checkbox').count()).toBeLessThan(40)
  const viewport = lines.locator('.overflow-auto')
  await viewport.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  await expect(lines.locator('label').filter({ hasText: otherLine })).toBeVisible()
  await lines.getByPlaceholder('Поиск').fill(narrowLine)
  const line = lines.locator('label').filter({ hasText: narrowLine }).getByRole('checkbox')
  await expect(line).toBeVisible()
  fail = false
  await line.check()
  await lines.locator('summary').click()
  await expect(page.getByText(/показаны первые 3 из 5$/)).toBeVisible()
  await expect(error).toHaveCount(0)
  const subtitles = page.locator('details').filter({ has: page.locator('summary').filter({ hasText: 'Шифры' }) })
  await subtitles.locator('summary').click()
  await subtitles.locator('label').filter({ hasText: 'E2E-FORM' }).getByRole('checkbox').check()
  await subtitles.locator('summary').click()
  await expect(page.getByText(/показаны первые 3 из 5$/)).toBeVisible()
  fail = true
  await page.getByLabel('по', { exact: true }).fill('2026-08-05')
  await expect(error).toBeVisible()
  fail = false
  await page.getByLabel('по', { exact: true }).fill(day)
  await expect(page.getByText(/показаны первые 3 из 5$/)).toBeVisible()
  const generate = page.getByRole('button', { name: 'Сформировать', exact: true })
  await expect(generate).toBeEnabled()
  await page.getByLabel('Название документа').fill('E2E-FORM-TRIM')
  await generate.click()
  await expect(page.getByText(/сформирован и добавлен в историю/)).toBeVisible()
  const members = await withE2eDatabase((db) =>
    db.query(`select j.joint from generated_documents d join generated_document_weld_joints r
    on r.document_id=d.id join weld_joints j on j.id=r.weld_joint_id where d.title='E2E-FORM-TRIM' order by j.joint`),
  )
  expect(members.rows.map((row) => row.joint)).toEqual(['F000001', 'F000002', 'F000003', 'F000004', 'F000005'])
})

test('a saved change outside the three preview rows invalidates generation, then the operator can retry', async ({ page, browser, baseURL }) => {
  await seedSelection(1)
  await page.goto(generationUrl())
  await expect(page.getByText(/показаны первые 3 из 17$/)).toBeVisible()
  await page.getByLabel('Название документа').fill('E2E-FORM-CONFLICT')
  const { inviteAccount, completeAccountLink } = await import('../../src/server/account-management')
  const { latestE2eToken, resetE2eAccountFixtureLimits } = await import('../authentication')
  const { asE2eOwner } = await import('../with-owner-access')
  await resetE2eAccountFixtureLimits()
  const email = 'joint-editor-' + randomUUID() + '@e2e.test'
  await asE2eOwner(
    inviteAccount,
    'welding.view',
  )({ name: 'Второй оператор журнала', email, title: '', role: 'user', permissions: ['welding.view', 'welding.edit', 'psto.view', 'lnk.view'] })
  await completeAccountLink({ token: await latestE2eToken(), kind: 'invite', password: 'journal123' })
  const colleague = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  try {
    expect(
      (await colleague.request.post('/api/auth/sign-in/email', { data: { email, password: 'journal123' }, headers: { origin: baseURL! } })).ok(),
    ).toBe(true)
    const journal = await colleague.newPage()
    await journal.goto('/journal')
    await journal.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill('F000017')
    await journal.locator('[data-welding-journal-grid]').getByRole('button', { name: 'F000017', exact: true }).click()
    await journal.getByRole('dialog', { name: 'Картина стыка F000017' }).getByRole('button', { name: 'Редактировать', exact: true }).click()
    const editor = journal.getByRole('dialog', { name: 'Редактирование стыка' })
    await editor
      .getByRole('textbox', { name: /изометри/i })
      .first()
      .fill('ISO-CHANGED')
    await editor.getByRole('button', { name: 'Сохранить', exact: true }).click()
    await expect(editor).toBeHidden()
    expect(
      (await withE2eDatabase((db) => db.query('select isometry from weld_joints where project_title=$1 and joint=$2', [project, 'F000017'])))
        .rows[0].isometry,
    ).toBe('ISO-CHANGED')
  } finally {
    await colleague.close()
    await withE2eDatabase((db) => db.query('delete from auth_users where email=$1', [email]))
  }
  const save = page.getByRole('button', { name: 'Сформировать', exact: true })
  await save.click()
  await expect(page.getByText(/Состав документа изменился после предпросмотра/)).toBeVisible()
  const count = async () =>
    (await withE2eDatabase((db) => db.query("select count(*)::int n from generated_documents where title='E2E-FORM-CONFLICT'"))).rows[0].n
  expect(await count()).toBe(0)
  await expect(save).toBeEnabled()
  await save.click()
  await expect.poll(count).toBe(1)
})

test('restricted Excel omits laboratory facts and revoking generation prevents a subsequent save', async ({ browser, baseURL }) => {
  const { inviteAccount, completeAccountLink, changeAccount } = await import('../../src/server/account-management')
  const { latestE2eToken, resetE2eAccountFixtureLimits } = await import('../authentication')
  const { asE2eOwner } = await import('../with-owner-access')
  await seedSelection(7, true)
  await resetE2eAccountFixtureLimits()
  const email = 'formation-' + randomUUID() + '@e2e.test'
  await asE2eOwner(
    inviteAccount,
    'documents.view',
  )({
    name: 'Оператор документов',
    email,
    title: '',
    role: 'user',
    permissions: ['documents.view', 'documents.generate', 'documents.export', 'welding.view'],
  })
  await completeAccountLink({ token: await latestE2eToken(), kind: 'invite', password: 'formation123' })
  const operator = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  try {
    expect(
      (
        await operator.request.post('/api/auth/sign-in/email', { data: { email, password: 'formation123' }, headers: { origin: baseURL! } })
      ).ok(),
    ).toBe(true)
    const screen = await operator.newPage()
    await screen.goto(generationUrl())
    await expect(screen.getByText(/показаны первые 3 из 119$/)).toBeVisible()
    await expect(screen.getByText(/LAB-FORM-/)).toHaveCount(0)
    const setRights = async (permissions: string[]) => {
      const actor = (await withE2eDatabase((db) => db.query('select id,revision from auth_users where email=$1', [email]))).rows[0]
      await asE2eOwner(changeAccount, 'documents.view')({ id: actor.id, revision: actor.revision, role: 'user', permissions })
    }
    await screen.getByLabel('Название документа').fill('E2E-FORM-NO-WELDING-GRANT')
    await screen.getByRole('button', { name: 'Сформировать', exact: true }).click()
    await expect(screen.getByText('Недостаточно прав для этого действия.', { exact: true })).toBeVisible()
    await setRights(['documents.view', 'documents.generate', 'documents.export', 'welding.view', 'welding.generate'])
    await screen.reload()
    await expect(screen.getByText(/показаны первые 3 из 119$/)).toBeVisible()
    await screen.getByLabel('Название документа').fill('E2E-FORM-ALLOWED')
    await screen.getByRole('button', { name: 'Сформировать', exact: true }).click()
    await expect(screen.getByText(/сформирован и добавлен в историю/)).toBeVisible()
    await screen.getByRole('tab', { name: 'История' }).click()
    const record = await documentGridRow(screen, 'E2E-FORM-ALLOWED')
    const downloading = screen.waitForEvent('download')
    const details = screen.waitForResponse((r) => rpcName(r.url()).startsWith('getRemoteGeneratedDocumentRows_'))
    await record.actions.getByTitle('Скачать Excel', { exact: true }).click()
    expect(await (await details).text()).not.toContain('LAB-FORM-')
    const download = await downloading
    expect(await download.failure()).toBeNull()
    const book = XLSX.read(await readFile((await download.path())!), { type: 'buffer' })
    const contents = XLSX.utils.sheet_to_json<string[]>(book.Sheets['Бланк'], { header: 1 })
    expect(contents.slice(1).map((row) => row[0])).toEqual(Array.from({ length: 119 }, (_, i) => 'F' + String(i + 1).padStart(6, '0')))
    expect(JSON.stringify(contents)).not.toContain('LAB-FORM-')
    await screen.getByRole('tab', { name: 'Формирование' }).click()
    await expect(screen.getByText(/показаны первые 3 из 119$/)).toBeVisible()
    await screen.getByLabel('Название документа').fill('E2E-FORM-REVOKED')
    await setRights(['documents.view', 'documents.export', 'welding.view', 'welding.generate'])
    const denied = screen.waitForResponse((r) => rpcName(r.url()).startsWith('saveDocumentGenerationSelection_'))
    await screen.getByRole('button', { name: 'Сформировать', exact: true }).click()
    const response = await denied
    expect(await response.text()).toContain('Недостаточно прав')
    await screen.reload()
    await expect(screen.getByRole('tab', { name: 'Формирование' })).toBeDisabled()
    expect(
      (
        await withE2eDatabase((db) =>
          db.query("select id from generated_documents where title in ('E2E-FORM-REVOKED','E2E-FORM-NO-WELDING-GRANT')"),
        )
      ).rowCount,
    ).toBe(0)
  } finally {
    await operator.close()
    await withE2eDatabase((db) => db.query('delete from auth_users where email=$1', [email]))
  }
})

test('broad preview stays bounded on a 200000-joint background', async ({ page }, info) => {
  test.skip(!scale, 'Explicit isolated scale profile')
  test.setTimeout(600_000)
  await seedSelection(1000)
  const preview = async () => {
    const rpc = page.waitForResponse((r) => rpcName(r.url()).startsWith('getDocumentGenerationData_'))
    await page.goto(generationUrl())
    const response = await rpc
    await expect(page.getByText(/показаны первые 3 из 17000$/)).toBeVisible({ timeout: 90_000 })
    return { url: response.url(), bytes: (await response.body()).length }
  }
  const first = await preview()
  const before = await auditSqlCount(first.url)
  const backgroundProject = project + ' фон'
  try {
    await withE2eDatabase(async (db) => {
      const current = (await db.query('select count(*)::int n from weld_joints')).rows[0].n
      expect(current).toBeGreaterThanOrEqual(20000)
      expect(current).toBeLessThan(21000)
      await db.query(
        `insert into weld_joints(project_title,subtitle_code,line,joint,weld_date)
        select $1,'BG','BG-'||((n-1)/100+1),'F'||n,date '2026-08-04' from generate_series(1,$2::int) n`,
        [backgroundProject, 200000 - current],
      )
      await db.query('analyze weld_joints')
      expect((await db.query('select count(*)::int n from weld_joints')).rows[0].n).toBe(200000)
    })
    const full = await preview()
    const after = await auditSqlCount(full.url)
    expect(full.bytes).toBe(first.bytes)
    if (before !== undefined && after !== undefined) expect(after - before).toBeLessThan(35)
    await writeFile(
      info.outputPath('200k.json'),
      JSON.stringify({ bytes: full.bytes, queryCount: before === undefined || after === undefined ? null : after - before }),
    )
  } finally {
    await cleanupLineProgramProjects([backgroundProject])
  }
})

test('template good-only spans batches, splits by line and keeps distinct names for both groups', async ({ page }) => {
  await seedSelection(61)
  await withLineProgramFixture(async (db) => {
    await db.query("update document_templates set options=$1 where id='checklist'", [
      JSON.stringify({
        checklist: { officialOnly: true, actualOnly: true, goodOnly: true, splitMode: 'line' },
      }),
    ])
    // Alternate completed and rejected VIK results across the batch boundary.
    await db.query(
      `update weld_joints set has_vik='да',vik_result=case when substring(joint,2)::int%2=1 then 'годен' else 'ремонт' end
      where project_title=$1`,
      [project],
    )
    // Two independently stored good joints tie on date, line and displayed number.
    await db.query("update weld_joints set joint='F000001' where project_title=$1 and joint='F000003'", [project])
    // The last eligible primary VIK is good, but a rejected duplicate excludes it.
    await db.query("insert into duplicate_controls(weld_joint_id,method,result) select id,'РК','ремонт' from weld_joints where project_title=$1 and joint='F001037'", [project])
  })
  const url = new URL(generationUrl(), 'http://localhost')
  url.searchParams.set('subtitles', JSON.stringify(['E2E-FORM']))
  url.searchParams.set('lines', JSON.stringify([narrowLine, otherLine]))
  await page.goto(url.pathname + url.search)
  await expect(page.getByText(/показаны первые 3 из 518$/)).toBeVisible()
  await expect(page.getByRole('cell').filter({ hasText: /^ISO-(1|3)$/ })).toHaveText(['ISO-1', 'ISO-3'])
  await page.getByLabel('Название документа').fill('FORM-GROUP')
  await page.getByRole('button', { name: 'Сформировать (2)', exact: true }).click()
  await expect(page.getByText(/Сформировано документов «Чек-лист»: 2/)).toBeVisible()
  const rows = await withE2eDatabase(
    async (db) =>
      (
        await db.query(
          `select d.title,j.joint from generated_documents d join generated_document_weld_joints r
    on r.document_id=d.id join weld_joints j on j.id=r.weld_joint_id where j.project_title=$1 order by j.joint,j.id`,
          [project],
        )
      ).rows,
  )
  expect(rows).toEqual(
    Array.from({ length: 518 }, (_, i) => ({
      title: i < 3 ? 'FORM-GROUP (1)' : 'FORM-GROUP (2)',
      joint: 'F' + String(i === 1 ? 1 : 2 * i + 1).padStart(6, '0'),
    })),
  )
})

test('two simultaneous kinds keep their independent assignments when one preview needs a retry', async ({ page, context }) => {
  test.setTimeout(120_000)
  await seedSelection(7)
  const second = await context.newPage()
  const forms = [
    { screen: page, type: 'checklist' },
    { screen: second, type: 'zni' },
  ]
  await Promise.all(
    forms.map(async ({ screen, type }) => {
      await screen.goto(generationUrl().replace('type=checklist', 'type=' + type))
      await expect(screen.getByText(/показаны первые 3 из 119$/)).toBeVisible()
      await screen.getByLabel('Название документа').fill('E2E-SIM-' + type)
    }),
  )
  await Promise.all(forms.map(({ screen }) => screen.getByRole('button', { name: 'Сформировать', exact: true }).click()))
  let retryCount = 0
  for (const { screen } of forms) {
    const notice = screen.getByText(/сформирован и добавлен в историю|Состав документа изменился после предпросмотра/)
    await expect(notice).toBeVisible()
    if ((await notice.textContent())?.includes('изменился')) {
      retryCount++
      await screen.getByRole('button', { name: 'Сформировать', exact: true }).click()
      await expect(screen.getByText(/сформирован и добавлен в историю/)).toBeVisible()
    }
  }
  expect(retryCount).toBeLessThanOrEqual(1)
  const result = await withE2eDatabase(
    async (db) =>
      (
        await db.query(`select d.type,d.title,count(*)::int as rows,
    count(distinct r.weld_joint_id)::int as members from generated_documents d join generated_document_weld_joints r on r.document_id=d.id
    where d.title like 'E2E-SIM-%' group by d.id order by d.type`)
      ).rows,
  )
  expect(result).toEqual(forms.map(({ type }) => ({ type, title: 'E2E-SIM-' + type, rows: 119, members: 119 })))
  await second.close()
})

test('independent lines save on the first click while competing for the same checklist counter', async ({ page, context }) => {
  await seedSelection(1)
  const second = await context.newPage()
  const forms = [
    { screen: page, line: narrowLine, total: 5 },
    { screen: second, line: otherLine, total: 12 },
  ]
  await Promise.all(
    forms.map(async ({ screen, line, total }) => {
      await screen.goto(generationUrl() + '&lines=' + encodeURIComponent(JSON.stringify([line])))
      await expect(screen.getByText(new RegExp('показаны первые 3 из ' + total + '$'))).toBeVisible()
    }),
  )
  await withE2eDatabase(async (db) => {
    await db.query('begin')
    try {
      // Release the real counter only after both transactions have already read their previews.
      await db.query("select pg_advisory_xact_lock(hashtext('generated-document-next-number:checklist'))")
      await Promise.all(forms.map(({ screen }) => screen.getByRole('button', { name: 'Сформировать', exact: true }).click()))
      await expect
        .poll(
          async () =>
            (
              await db.query(`select count(*)::int n from pg_locks held join pg_locks waiter
        using(locktype,database,classid,objid,objsubid) where held.pid=pg_backend_pid() and held.locktype='advisory'
        and held.granted and not waiter.granted`)
            ).rows[0].n,
        )
        .toBe(2)
    } finally {
      await db.query('rollback')
    }
  })
  await Promise.all(forms.map(({ screen }) => expect(screen.getByText(/сформирован и добавлен в историю/)).toBeVisible()))
  const records = await withE2eDatabase(
    async (db) =>
      (
        await db.query(
          `select d.title,d.document_number,j.line,count(*)::int n from
    generated_documents d join generated_document_weld_joints r on r.document_id=d.id join weld_joints j on j.id=r.weld_joint_id
    where d.type='checklist' and j.project_title=$1 group by d.id,j.line order by j.line`,
          [project],
        )
      ).rows,
  )
  expect(records.map((r) => [r.line, r.n])).toEqual(forms.map((f) => [f.line, f.total]))
  const numbers = records.map((r) => r.document_number).sort((a, b) => a - b)
  expect(numbers[1]).toBe(numbers[0] + 1)
  expect(records.every((r) => r.title === 'checklist-AUTO-' + r.document_number)).toBe(true)
  await second.close()
})
