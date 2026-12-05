import { asE2eOwner } from '../with-owner-access'
import { documentGridRow } from '../document-grid'
import { expect, test } from '@playwright/test'
import { inArray } from 'drizzle-orm'
import { requireDb } from '@/db'
import { preHeatTreatmentControls, weldJoints } from '@/db/schema'
import { buildSystemDocumentSummaries } from '@/lib/system-document-types'
import { createWeldJoint as raw_createWeldJoint, deleteWeldJoint as raw_deleteWeldJoint, deleteWeldJoints as raw_deleteWeldJoints } from '@/server/weld-mutations'
import { replaceWeldJoints as raw_replaceWeldJoints } from '@/server/weld-import'
import { loadRemoteGeneratedDocument as raw_loadRemoteGeneratedDocument, loadRemoteGeneratedDocumentRows as raw_loadRemoteGeneratedDocumentRows, loadRemoteGeneratedDocumentHistory as raw_loadRemoteGeneratedDocumentHistory, normalizeGeneratedDocumentHistoryRequest } from '@/server/generated-documents'
import { syncPreHeatTreatmentDocumentsInTransaction } from '@/server/pre-heat-treatment-system-documents'
import { syncSystemDocumentsForWeldChangesInTransaction, upsertSourcedSystemDocumentInTransaction } from '@/server/system-document-index'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { deserializeRpcPayload, rpcName } from '../rpc'
import { readJournalGrid as raw_readJournalGrid } from '@/server/journal-grid'

const project = 'E2E delete and recreate with shared history'
type Target = { id: number; version: string }
let previousDataList: { value: string; updated_at: Date } | undefined
test.beforeAll(async () => withE2eDatabase(async db => {
  previousDataList = (await db.query("select value,updated_at from app_settings where key='data-list'")).rows[0]
  const settings = previousDataList ? JSON.parse(previousDataList.value) : {}
  settings.connectionTypes = [...new Set([...(settings.connectionTypes ?? []), 'СШ'])]
  await db.query(`insert into app_settings(key,value) values ('data-list',$1)
    on conflict(key) do update set value=excluded.value`, [JSON.stringify(settings)])
}))
test.afterAll(async () => withE2eDatabase(async db => {
  if (previousDataList) await db.query("update app_settings set value=$1,updated_at=$2 where key='data-list'", [previousDataList.value, previousDataList.updated_at])
  else await db.query("delete from app_settings where key='data-list'")
}))
test.afterEach(async ({}, info) => {
  await cleanupLineProgramProjects([project])
  if (info.tags.includes('@large-membership-fixture')) {
    // Removing 200000 memberships can leave the next registry query planned
    // for the old table sizes until autovacuum runs on the disposable database.
    await withE2eDatabase(db => db.query('vacuum (analyze) generated_document_weld_joints, weld_joints, generated_documents'))
  }
})

async function seed() {
  const { ids, manualIds } = await withLineProgramFixture(async db => {
    const { rows } = await db.query<{ id: number }>(`insert into weld_joints
      (project_title,subtitle_code,line,joint,weld_date,connection_type,officiality,revision_actuality,
        has_vik,vik_request,vik_request_date,vik_result,vik_conclusion,vik_conclusion_date,
        psto_required,psto_request,psto_request_date,psto_result,psto_date,heat_treatment_diagram,
        tvmt_request,tvmt_request_date,tvmt_result,tvmt_conclusion,tvmt_conclusion_date,wdi)
      select $1,'DOC-DELETE','DOC-DELETE','F20'||n,case when n=1 then '2026-09-01'::date else '2026-09-02'::date end,
        'СШ','действующий','актуальная','да','SHARED-PRIMARY-R','2026-09-06','годен','SHARED-PRIMARY-C','2026-09-07',
        'да','SHARED-PSTO-R','2026-09-03','проведено','2026-09-04','SHARED-PSTO-C',
        'SHARED-TVMT-R','2026-09-05','годен','SHARED-TVMT-C','2026-09-05',n
      from generate_series(1,2) n returning id`, [project])
    const ids = rows.map(row => row.id)
    await db.query(`insert into pre_heat_treatment_controls(weld_joint_id,method,request_name,request_date,result,conclusion_name,conclusion_date)
      select unnest($1::int[]),'ВИК','SHARED-PRE-R','2026-09-02','годен','SHARED-PRE-C','2026-09-02'`, [ids])
    const manualIds: number[] = []
    for (const type of ['weldingJournal', 'checklist', 'zni']) {
      const { rows: [document] } = await db.query(`insert into generated_documents
        (type,title,file_name,mime_type,period_from,period_to,row_count,wdi_total)
        values ($1,$2,'test.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','2026-09-01','2026-09-02',2,3) returning id`,
      [type, `SHARED-${type}`])
      manualIds.push(document.id)
      await db.query('insert into generated_document_weld_joints(document_id,weld_joint_id) select $1,unnest($2::int[])', [document.id, ids])
    }
    return { ids, manualIds }
  })
  await requireDb().transaction(async tx => {
    const rows = await tx.select().from(weldJoints).where(inArray(weldJoints.id, ids))
    const controls = await tx.select().from(preHeatTreatmentControls).where(inArray(preHeatTreatmentControls.weldJointId, ids))
    await syncSystemDocumentsForWeldChangesInTransaction(tx, rows, new Map())
    await syncPreHeatTreatmentDocumentsInTransaction(tx, rows, controls)
    const summary = buildSystemDocumentSummaries(rows, 'pstoRequest')[0]!
    await upsertSourcedSystemDocumentInTransaction({ tx,
      summary: { ...summary, sourceKind: 'pstoCycle', cycleSequences: [1] },
      sourcePositions: ids.map(id => ({ kind: 'pstoCycle', weldJointId: id, relationId: id, sequence: 1 })),
    })
  })
  return { ids, manualIds }
}

for (const mode of ['single', 'bulk', 'import'] as const) test(`${mode}: удаление и новый стык с тем же номером не портят общие документы и не наследуют старую историю`, async ({ page }) => {
  const { ids, manualIds } = await seed()
  const journalQuery = { columnFilters: { search: project }, groupBy: [], route: [], start: 0, end: 100 }
  const before = await readJournalGrid(journalQuery)
  expect(before.rowCount).toBe(2)
  expect((await readJournalGrid({ ...journalQuery, groupBy: ['line'] })).rows[0].journalGroup?.summary.joints).toBe(2)
  // Opening the report may publish freshly calculated statuses. Delete the
  // versions visible after that refresh, as the operator does in the journal.
  const targets = await withE2eDatabase(async db => (await db.query<Target>(
    'select id,xmin::text as version from weld_joints where id=any($1::int[]) order by id', [ids])).rows)
  const otherBefore = await withE2eDatabase(async db => (await db.query('select * from weld_joints where id=$1', [ids[1]])).rows[0])
  if (mode === 'single') await deleteWeldJoint({ data: targets[0] })
  else if (mode === 'bulk') await deleteWeldJoints({ data: { targets: [targets[0]] } })
  else await replaceWeldJoints({ data: { records: [], deleteIds: [ids[0]], expectedVersions: [targets[0]] } })

  await expect(readJournalGrid({ ...journalQuery, revision: before.revision })).rejects.toThrow('Данные журнала изменились')
  const remaining = await readJournalGrid(journalQuery)
  expect(remaining.rowCount).toBe(1)
  expect(remaining.rows.map(row => row.id)).toEqual([ids[1]])
  expect((await readJournalGrid({ ...journalQuery, groupBy: ['line'] })).rows[0].journalGroup?.summary.joints).toBe(1)

  expect(await withE2eDatabase(async db => (await db.query('select * from weld_joints where id=$1', [ids[1]])).rows[0])).toEqual(otherBefore)
  // Replay of an old delete must not affect another ID, including a future namesake.
  await expect(deleteWeldJoint({ data: targets[0] })).rejects.toThrow(/больше не существуют|устарел/)
  const fresh = await createWeldJoint({ data: { projectTitle: project, subtitleCode: 'DOC-DELETE', line: 'DOC-DELETE',
    joint: 'F201', connectionType: 'СШ', officiality: 'действующий' } })
  expect(fresh.id).not.toBe(ids[0])
  expect(fresh.revisionActuality).toBeNull()
  const recreated = await readJournalGrid(journalQuery)
  expect(recreated.rowCount).toBe(2)
  expect(recreated.rows.map(row => row.id).sort((a, b) => a - b)).toEqual([ids[1], fresh.id].sort((a, b) => a - b))
  expect(fresh.vikConclusion).toBeNull()
  expect(fresh.pstoRequest).toBeNull()
  const state = await withE2eDatabase(async db => ({
    links: (await db.query('select * from generated_document_weld_joints where weld_joint_id=any($1::int[])', [[ids[0], fresh.id]])).rows,
    pre: (await db.query('select * from pre_heat_treatment_controls where weld_joint_id=any($1::int[])', [[ids[0], fresh.id]])).rows,
    sourced: (await db.query(`select d.row_count,d.source_metadata from generated_documents d join generated_document_weld_joints a on a.document_id=d.id
      where a.weld_joint_id=$1 and d.source_metadata is not null`, [ids[1]])).rows,
  }))
  expect(state.links).toEqual([])
  expect(state.pre).toEqual([])
  expect(state.sourced.length).toBeGreaterThan(3)
  for (const document of state.sourced) {
    expect(document.row_count).toBe(1)
    const positions = JSON.parse(document.source_metadata).sourcePositions ?? []
    expect(positions.every((position: { weldJointId: number }) => position.weldJointId === ids[1])).toBe(true)
  }
  for (const [index, type] of (['weldingJournal', 'checklist', 'zni'] as const).entries()) {
    const history = await loadRemoteGeneratedDocumentHistory(normalizeGeneratedDocumentHistoryRequest({ type, documentId: manualIds[index] }))
    expect(history.documents[0]).toMatchObject({ rowCount: 1, periodFrom: '2026-09-02', periodTo: '2026-09-02' })
    expect((await loadRemoteGeneratedDocumentRows(manualIds[index])).map(row => row.id)).toEqual([ids[1]])
    expect(await loadRemoteGeneratedDocument(manualIds[index])).toMatchObject({ rowCount: 1, periodFrom: '2026-09-02', periodTo: '2026-09-02' })
  }
  if (mode === 'single') {
    await page.goto('/journal')
    await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(project)
    await page.getByRole('button', { name: 'F201', exact: true }).click()
    const picture = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Картина стыка F201', exact: true }) })
    await expect(picture).toBeVisible()
    await expect(picture.getByText(/SHARED-/)).toHaveCount(0)
  }
})

for (const [documentIndex, label] of [[1, 'Чек-лист'], [2, 'ЗНИ']] as const) test(`${label}: отмена и подтверждение удаления из истории без потери фактов стыков`, async ({ page }) => {
  const { ids, manualIds } = await seed()
  const errors: string[] = []
  const calls: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => { if (request.url().includes('/_serverFn/')) calls.push(rpcName(request.url())) })
  await page.goto('/documents')
  await page.getByRole('button', { name: label, exact: true }).click()
  await page.getByRole('tab', { name: 'История', exact: true }).click()
  const title = `SHARED-${['weldingJournal', 'checklist', 'zni'][documentIndex]}`
  const { actions: row } = await documentGridRow(page, title)
  await expect(row).toBeVisible()
  const historyReads = () => calls.filter(name => name.startsWith('listRemoteGeneratedDocumentHistoryGrid_')).length
  const deleteWrites = () => calls.filter(name => name.startsWith('deleteRemoteGeneratedDocument_')).length
  const initialReads = historyReads()
  await row.getByRole('button', { name: 'Удалить документ', exact: true }).click()
  const confirmation = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Удалить документ', exact: true }) })
  await confirmation.getByRole('button', { name: 'Отмена', exact: true }).click()
  expect(await loadRemoteGeneratedDocument(manualIds[documentIndex])).not.toBeNull()
  expect(deleteWrites()).toBe(0)
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('online')) })
  await row.getByRole('button', { name: 'Удалить документ', exact: true }).click()
  expect(historyReads()).toBe(initialReads)
  await confirmation.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect.poll(() => loadRemoteGeneratedDocument(manualIds[documentIndex])).toBeNull()
  await expect(row).toHaveCount(0)
  expect(deleteWrites()).toBe(1)
  // Purging removes the old row before AG's debounced replacement block starts.
  // Count only after that response has published the empty registry.
  await expect(page.locator('[data-document-history-grid]').getByText('Найдено: 0', { exact: true })).toBeVisible()
  await expect(page.locator('[data-document-history-grid]').getByText('Загрузка…', { exact: true })).toBeHidden()
  expect(historyReads()).toBe(initialReads + 1)
  expect(await withE2eDatabase(async db => (await db.query(
    'select id,vik_conclusion,psto_request from weld_joints where id=any($1::int[]) order by id', [ids])).rows)).toEqual(
    ids.map(id => ({ id, vik_conclusion: 'SHARED-PRIMARY-C', psto_request: 'SHARED-PSTO-R' })),
  )
  expect(errors).toEqual([])
})

test('измененный чек-лист нельзя удалить устаревшим подтверждением; обновление истории позволяет повторить действие', async ({ page }, testInfo) => {
  const { manualIds } = await seed()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/documents?type=checklist')
  const { actions: row } = await documentGridRow(page, 'SHARED-checklist')
  await row.getByRole('button', { name: 'Удалить документ', exact: true }).click()
  // Simulate a committed document revision after the operator saw the old name.
  await withE2eDatabase(db => db.query("update generated_documents set title='SHARED-CHANGED',updated_at=updated_at+interval '1 second' where id=$1", [manualIds[1]]))
  const confirmation = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Удалить документ', exact: true }) })
  await confirmation.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Документ уже изменен')
  await page.screenshot({ path: testInfo.outputPath('document-stale-delete-recovery.png') })
  expect(await loadRemoteGeneratedDocument(manualIds[1])).toMatchObject({ title: 'SHARED-CHANGED', rowCount: 2 })
  await page.getByRole('button', { name: 'Обновить историю', exact: true }).click()
  const { actions: changedRow } = await documentGridRow(page, 'SHARED-CHANGED')
  await expect(changedRow).toBeVisible()
  await changedRow.getByRole('button', { name: 'Удалить документ', exact: true }).click()
  await expect(confirmation).toContainText('SHARED-CHANGED')
  await confirmation.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(changedRow).toHaveCount(0)
  expect(await loadRemoteGeneratedDocument(manualIds[1])).toBeNull()
  expect(errors).toEqual([])
})

test('реквизиты документа на 200000 стыков возвращают одну сводку без выгрузки строк', { tag: '@large-membership-fixture' }, async () => {
  test.setTimeout(120_000)
  const documentId = await withE2eDatabase(async db => {
    await test.step('seed 200000 weld rows', () => db.query(`insert into weld_joints (project_title,subtitle_code,line,joint,weld_date,wdi)
      select $1,'LARGE','LARGE','F'||n,case when n=1 then '2026-09-01'::date else '2026-09-02'::date end,1
      from generate_series(1,200000) n`, [project]))
    const { rows: [record] } = await test.step('seed document metadata', () => db.query(`insert into generated_documents
      (type,title,file_name,mime_type,row_count,period_from,period_to)
      values ('weldingJournal','SHARED-LARGE','large.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',1,'2020-01-01','2020-01-01') returning id`))
    await test.step('seed 200000 document memberships', () => db.query(`insert into generated_document_weld_joints(document_id,weld_joint_id)
      select $1,id from weld_joints where project_title=$2`, [record.id, project]))
    return record.id as number
  })
  const start = performance.now()
  const metadata = await test.step('read aggregated document metadata', () => loadRemoteGeneratedDocument(documentId))
  expect(metadata).toMatchObject({ rowCount: 200_000, periodFrom: '2026-09-01', periodTo: '2026-09-02',
    wdiTotal: 200_000, lines: ['LARGE'], projects: [project] })
  const bytes = Buffer.byteLength(JSON.stringify(metadata))
  expect(bytes).toBeLessThan(2_500)
  console.log(JSON.stringify({ workflow: 'single-document-live-metadata', welds: 200_000,
    elapsedMs: Math.round(performance.now() - start), bytes }))
})

test('повторное формирование, выделение части и обратное объединение чек-листа сохраняют точный состав', async ({ page }) => {
  const { ids, manualIds } = await seed()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/documents?type=checklist')
  await (await documentGridRow(page, 'SHARED-checklist')).actions
    .getByRole('button', { name: 'Повторить с параметрами', exact: true }).click()
  await expect(page.getByText('показаны первые 2 из 2', { exact: true })).toBeVisible()
  await page.getByLabel('Название документа').fill('SHARED-REBUILT')
  await page.getByRole('button', { name: 'Сформировать', exact: true }).click()
  await expect.poll(() => loadRemoteGeneratedDocument(manualIds[1])).toMatchObject({ title: 'SHARED-REBUILT', rowCount: 2 })
  const readAssignments = () => withE2eDatabase(async db => (await db.query(`select d.id,d.title,array_agg(a.weld_joint_id order by a.weld_joint_id) as ids
    from generated_documents d join generated_document_weld_joints a on a.document_id=d.id
    where d.type='checklist' and a.weld_joint_id=any($1::int[]) group by d.id order by d.id`, [ids])).rows)
  expect(await readAssignments()).toEqual([{ id: manualIds[1], title: 'SHARED-REBUILT', ids }])

  await page.getByLabel('Период с', { exact: true }).fill('2026-09-02')
  await expect(page.getByText('показаны первые 1 из 1', { exact: true })).toBeVisible()
  await page.getByLabel('Название документа').fill('SHARED-PART')
  await page.getByRole('button', { name: 'Сформировать', exact: true }).click()
  await expect.poll(readAssignments).toEqual([
    { id: manualIds[1], title: 'SHARED-REBUILT', ids: [ids[0]] },
    { id: expect.any(Number), title: 'SHARED-PART', ids: [ids[1]] },
  ])
  expect(await loadRemoteGeneratedDocument(manualIds[1])).toMatchObject({ rowCount: 1, periodFrom: '2026-09-01', periodTo: '2026-09-01' })

  await page.getByLabel('Период с', { exact: true }).fill('2026-09-01')
  await expect(page.getByText('показаны первые 2 из 2', { exact: true })).toBeVisible()
  await page.getByLabel('Название документа').fill('SHARED-MERGED')
  await page.getByRole('button', { name: 'Сформировать', exact: true }).click()
  await expect.poll(readAssignments).toEqual([{ id: expect.any(Number), title: 'SHARED-MERGED', ids }])
  expect(await loadRemoteGeneratedDocument(manualIds[1])).toBeNull()
  for (const id of [manualIds[0], manualIds[2]]) expect(await loadRemoteGeneratedDocument(id)).toMatchObject({ rowCount: 2 })
  expect(errors).toEqual([])
})

const createWeldJoint = asE2eOwner(raw_createWeldJoint, 'welding.edit')
const deleteWeldJoint = asE2eOwner(raw_deleteWeldJoint, 'welding.delete')
const deleteWeldJoints = asE2eOwner(raw_deleteWeldJoints, 'welding.delete')
const replaceWeldJoints = asE2eOwner(raw_replaceWeldJoints, 'welding.import')
const readJournalGrid = asE2eOwner(raw_readJournalGrid, 'welding.view')
const loadRemoteGeneratedDocument = asE2eOwner(raw_loadRemoteGeneratedDocument, 'documents.export')
const loadRemoteGeneratedDocumentRows = asE2eOwner(raw_loadRemoteGeneratedDocumentRows, 'documents.view')
const loadRemoteGeneratedDocumentHistory = asE2eOwner(raw_loadRemoteGeneratedDocumentHistory, 'documents.view')

test('ЗНИ: ПКМ удаляет весь выбор, а архив и счётчик исключают уже удалённые документы', async ({ page }) => {
  const { rows } = await withLineProgramFixture(async db => {
    const { rows: joints } = await db.query<{ id: number }>(`insert into weld_joints(project_title,subtitle_code,line,joint)
      select $1,'BULK','BULK','F'||n from generate_series(1,4) n returning id`, [project])
    const documents = await db.query<{ id: number; title: string }>(`insert into generated_documents(type,title,file_name,mime_type,row_count)
      select 'zni','BULK-ZNI-'||n,'document.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',1
      from generate_series(1,4) n returning id,title`)
    await db.query('insert into generated_document_weld_joints(document_id,weld_joint_id) select * from unnest($1::int[],$2::int[])',
      [documents.rows.map(row => row.id), joints.map(row => row.id)])
    return documents
  })
  await page.goto('/documents?type=zni')
  await page.getByRole('button', { name: 'ЗНИ', exact: true }).click()
  const counts = async (count: number) => {
    await expect(page.locator('.document-grid-footer')).toContainText(`Выбрано: ${count}`)
    await expect(page.getByRole('button', { name: `Архив (${count})`, exact: true })).toBeVisible()
  }
  for (const row of rows.slice(0, 3)) await (await documentGridRow(page, row.title)).checkbox.check()
  await counts(3)
  await withE2eDatabase(db => db.query('delete from generated_documents where id=$1', [rows[2].id]))
  await page.reload()
  await counts(2)
  const menu = page.getByTestId('context-action-menu')
  await (await documentGridRow(page, rows[3].title)).titleCell.click({ button: 'right' })
  await expect(menu.getByText('Удалить', { exact: true })).toBeVisible()
  await expect(menu.getByText(/Удалить выбранные/)).toHaveCount(0)
  await page.keyboard.press('Escape')

  const confirm = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Удалить выбранные документы' }) })
  const previews: unknown[] = []
  page.on('request', request => {
    if (rpcName(request.url()).startsWith('previewGeneratedDocumentDeletion_')) {
      previews.push(deserializeRpcPayload(request.postData()!))
    }
  })
  const openDeletion = async () => {
    const before = previews.length
    await (await documentGridRow(page, rows[0].title)).titleCell.click({ button: 'right' })
    await menu.getByText('Удалить выбранные (2)', { exact: true }).click()
    await expect(confirm).toContainText(rows[1].title)
    expect(previews.slice(before)).toEqual([expect.objectContaining({ data: { type: 'zni', ids: rows.slice(0, 2).map(row => row.id) } })])
  }
  await openDeletion()
  await confirm.getByRole('button', { name: 'Отмена', exact: true }).click()
  await counts(2)
  await openDeletion()
  await withE2eDatabase(db => db.query("update generated_documents set updated_at=updated_at+interval '1 second' where id=$1", [rows[1].id]))
  await confirm.getByRole('button', { name: 'Удалить', exact: true }).click()
  await expect(page.getByText(/Документ уже изменен другим пользователем/)).toBeVisible()
  const surviving = () => withE2eDatabase(async db => (await db.query<{ id: number }>(
    'select id from generated_documents where id=any($1::int[]) order by id',[rows.map(row => row.id)])).rows.map(row => row.id))
  expect(await surviving()).toEqual([rows[0].id, rows[1].id, rows[3].id])
  await page.reload()
  await openDeletion()
  const writes: string[] = []
  page.on('request', request => { if (rpcName(request.url()).startsWith('deleteRemoteGeneratedDocument_')) writes.push(request.url()) })
  await confirm.getByRole('button', { name: 'Удалить', exact: true }).click()
  await counts(0)
  expect(writes).toHaveLength(1)
  expect(await surviving()).toEqual([rows[3].id])
  await expect((await documentGridRow(page, rows[3].title)).checkbox).not.toBeChecked()
})
