import { expect, test, type Locator, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import * as XLSX from 'xlsx'
import {
  loadRemoteGeneratedDocumentHistoryFilterOptions,
  loadRemoteGeneratedDocumentHistoryGrid,
  normalizeGeneratedDocumentHistoryFilterOptionsRequest,
  normalizeGeneratedDocumentHistoryGridRequest,
} from '../../src/server/generated-documents'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'

const registries = [['weldingJournal', 'ЖСР'], ['checklist', 'Чек-лист'], ['zni', 'ЗНИ']] as const
type Registry = typeof registries[number][0]
const needle = 'HIST%_Q'
const project = 'E2E history candidate search'
const matchingProject = project + ' ' + needle

async function seed(type: Registry) {
  return withLineProgramFixture(async db => {
    const members = await db.query<{ id: number }>(`
      insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,wdi)
      values ($1,'S','L1','F1','1984-06-19',13.37),
             ($2,$3,'L2','F2','1984-06-19',13.37),
             ($2,'S',$3,'F3','1984-06-19',13.37),
             ($2,'S','L4','F4','1984-06-20',41)
      returning id`, [matchingProject, project, needle])
    const documents = await db.query<{ id: number; title: string }>(`
      insert into generated_documents(type,title,file_name,mime_type,specialists)
      select $1,'E2E-'||lpad(n::text,3,'0')||'-'||case
        when n <= 107 then $2 when n = 115 then 'HISTxxxQ' else 'history' end,
        case when n=114 then $2 else 'ordinary' end||'.xlsx','application/octet-stream',
        case when n=108 then jsonb_build_object('first',jsonb_build_object('id',1,'name',$2::text))
             when n=109 then jsonb_build_object('second',jsonb_build_object('id',2,'name',$2::text)) end
      from generate_series(1,115) n order by n returning id,title`, [type, needle])
    const ids = documents.rows.map(row => row.id)
    const joints = members.rows.map(row => row.id)
    const ordinary = await db.query<{ id: number }>(`
      insert into weld_joints(project_title,subtitle_code,line,joint,weld_date,wdi)
      select $1,'S','ordinary','F'||n,'2026-10-18',1 from generate_series(2,107) n order by n returning id`, [project])
    await db.query(`insert into generated_document_weld_joints(document_id,weld_joint_id)
      select * from unnest($1::int[],$2::int[])`, [ids.slice(1, 107), ordinary.rows.map(row => row.id)])
    // One matching joint must retain the other joint in the document totals and export.
    await db.query(`insert into generated_document_weld_joints(document_id,weld_joint_id)
      select * from unnest($1::int[],$2::int[])`, [
      [ids[109], ids[110], ids[111], ids[112], ids[112]], [joints[0], joints[1], joints[2], joints[2], joints[3]],
    ])
    // The registry needs more than one 500-row block. Exercise both selective
    // searches and searches matching over a block of titles or linked joints.
    const background = await db.query<{ id: number }>(`
      insert into generated_documents(type,title,file_name,mime_type)
      select $1,'archive-title-'||n,'archive.xlsx','application/octet-stream'
      from generate_series(1,520) n order by n returning id`, [type])
    const archivedJoints = await db.query<{ id: number }>(`
      insert into weld_joints(project_title,subtitle_code,line,joint,weld_date)
      select $1,'S','archived-line','F'||n,'2026-10-18' from generate_series(1,520) n order by n returning id`, [project])
    const backgroundIds = background.rows.map(row => row.id)
    await db.query(`insert into generated_document_weld_joints(document_id,weld_joint_id)
      select * from unnest($1::int[],$2::int[])`, [backgroundIds, archivedJoints.rows.map(row => row.id)])
    return { ids, joints, backgroundIds, titles: documents.rows.map(row => row.title) }
  })
}

async function downloadHistory(page: Page, dialog: Locator) {
  const downloading = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Скачать Excel', exact: true }).click()
  const download = await downloading
  expect(await download.failure()).toBeNull()
  const book = XLSX.read(await readFile((await download.path())!))
  const [headers, ...rows] = XLSX.utils.sheet_to_json<Array<string | number>>(book.Sheets[book.SheetNames[0]], { header: 1 })
  return { headers, rows, titles: rows.map(row => row[headers.indexOf('Документ')]) }
}

for (const [type, label] of registries) test(`generated history searches all current fields and exports every match: ${type}`, async ({ page }) => {
  const { ids, joints, backgroundIds, titles } = await seed(type)
  try {
    const request = normalizeGeneratedDocumentHistoryGridRequest({ type, search: needle.toLowerCase(), startRow: 0, endRow: 2,
      rowGroupCols: [], groupKeys: [], sortModel: [{ colId: 'title', sort: 'asc' }], selectedIds: ids.slice(109) })
    const before = await loadRemoteGeneratedDocumentHistoryGrid(request)
    expect(before.rows.map(row => row.id)).toEqual(ids.slice(0, 2))
    expect(before.total).toBe(113)
    expect(before.matchingSelectedIds).toEqual(ids.slice(109, 113))
    const all = await loadRemoteGeneratedDocumentHistoryGrid({ ...request, idsOnly: true, revision: before.revision })
    expect(all.ids).toEqual(ids.slice(0, 113))
    for (const search of ['archive-title-', 'archived-line']) {
      const wide = await loadRemoteGeneratedDocumentHistoryGrid({ ...request, search, idsOnly: true })
      expect(wide.total).toBe(520)
      expect(wide.ids).toEqual(backgroundIds)
    }
    const facets = await loadRemoteGeneratedDocumentHistoryFilterOptions(normalizeGeneratedDocumentHistoryFilterOptionsRequest({
      type, fieldKey: 'line', gridSearch: needle.toLowerCase(),
    }))
    expect(facets.options).toContainEqual({ value: 'L4', label: 'L4', count: 1 })
    expect(facets.options).toContainEqual({ value: 'ordinary', label: 'ordinary', count: 106 })
    for (const [search, matched] of [['1984', ids.slice(109, 113)], ['19.06.1984', ids.slice(109, 113)], ['54,37', [ids[112]]]] as const) {
      const { matchingSelectedIds } = await loadRemoteGeneratedDocumentHistoryGrid({ ...request, search, selectedIds: ids })
      expect(matchingSelectedIds).toEqual(matched)
    }

    await page.goto('/documents')
    if (type !== 'weldingJournal') await page.locator('[data-documents-navigation]').getByRole('button', { name: label, exact: true }).click()
    const grid = page.locator(`[data-document-history-grid="generated:${type}"]`)
    await grid.getByRole('textbox', { name: 'Поиск документов', exact: true }).fill(needle.toLowerCase())
    await expect(grid.getByText('Найдено: 113', { exact: true })).toBeVisible()
    await grid.locator('.ag-header-cell[col-id="title"] .ag-header-cell-label').click()
    await expect(grid.getByRole('gridcell', { name: titles[0], exact: true })).toBeVisible()
    await grid.getByRole('button', { name: 'Показать', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Предпросмотр отчёта', exact: true })
    await expect(dialog.frameLocator('iframe').getByText(titles[0], { exact: true })).toBeVisible()
    const { headers, rows, titles: exported } = await downloadHistory(page, dialog)
    expect(exported).toEqual(titles.slice(0, 113))
    expect(rows[112][headers.indexOf('Стыков')]).toBe(2)
    expect(String(rows[112][headers.indexOf('Линия')]).split(', ').sort()).toEqual([needle, 'L4'].sort())

    await withE2eDatabase(db => db.query('update weld_joints set line=$1 where id=$2', ['renamed', joints[2]]))
    const after = await loadRemoteGeneratedDocumentHistoryGrid(request)
    expect(after.total).toBe(111)
    expect(after.rows).toEqual(before.rows)
    expect(after.matchingSelectedIds).toEqual(ids.slice(109, 111))
    await expect(loadRemoteGeneratedDocumentHistoryGrid({ ...request, idsOnly: true, revision: before.revision }))
      .rejects.toThrow('Данные реестра изменились')
    expect((await downloadHistory(page, dialog)).titles).toEqual(titles.slice(0, 111))
    await dialog.getByRole('button', { name: 'Далее', exact: true }).click()
    await expect(dialog.frameLocator('iframe').getByText(titles[112], { exact: true })).toBeVisible()
  } finally {
    // Include title and specialist matches that have no joint to cascade from.
    await withE2eDatabase(db => db.query('delete from generated_documents where id = any($1::int[])', [ids]))
    await cleanupLineProgramProjects([matchingProject, project])
  }
})

test('generated history report checks current export permission for each registry', async ({ browser, baseURL }) => {
  const { inviteAccount, completeAccountLink, changeAccount } = await import('../../src/server/account-management')
  const { latestE2eToken, resetE2eAccountFixtureLimits } = await import('../authentication')
  const { asE2eOwner } = await import('../with-owner-access')
  await resetE2eAccountFixtureLimits()
  const email = 'history-search-' + randomUUID() + '@e2e.test'
  const password = 'history-search-test-password'
  await asE2eOwner(inviteAccount, 'documents.view')({ name: 'Оператор истории', email, title: '', role: 'user', permissions: ['documents.view'] })
  const operator = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  try {
    await completeAccountLink({ token: await latestE2eToken(), kind: 'invite', password })
    const report = (type: Registry) => operator.request.post('/api/document-history-report', { data: {
      format: 'excel', title: 'История', columns: [{ key: 'title', label: 'Документ' }], search: needle,
      rowGroupCols: [], sortModel: [], source: { kind: 'generated', types: [type], columnFilters: {} },
    } })
    expect((await report('weldingJournal')).status()).toBe(401)
    expect((await operator.request.post('/api/auth/sign-in/email', { data: { email, password }, headers: { origin: baseURL! } })).ok()).toBe(true)
    const setRights = async (permissions: string[]) => {
      const actor = (await withE2eDatabase(db => db.query('select id,revision from auth_users where email=$1', [email]))).rows[0]
      await asE2eOwner(changeAccount, 'documents.view')({ id: actor.id, revision: actor.revision, role: 'user', permissions })
    }
    for (const expected of [403, 200, 403]) {
      await setRights(expected === 200 ? ['documents.view','documents.export'] : ['documents.view'])
      for (const [type] of registries) expect((await report(type)).status()).toBe(expected)
    }
  } finally {
    await operator.close()
    await withE2eDatabase(db => db.query('delete from auth_users where email=$1', [email]))
  }
})
