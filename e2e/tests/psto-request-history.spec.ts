import { requireDb } from '@/db'
import { rebuildSystemDocumentIndexInTransaction } from '@/server/system-document-index'
import { expect, test } from '@playwright/test'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { deserializeRpcPayload, deserializeRpcResponse, rpcName } from '../rpc'
import { WORKFLOW_REGISTRY_PAGE_SIZE } from '../../src/server/weld-contracts'
import { managePstoRequestDocument } from '../../src/server/weld-mutations'
import { asE2eOwner } from '../with-owner-access'

import { randomUUID } from 'node:crypto'
import { completeAccountLink, inviteAccount } from '../../src/server/account-management'
import { latestE2eToken } from '../authentication'
import { ensureDispatcherTaskIndexFresh } from '../../src/server/dispatcher-task-index'

const project = 'E2E request-only PSTO history'
const size = WORKFLOW_REGISTRY_PAGE_SIZE

test.afterEach(async ({ page }) => {
  await page.close()
  await cleanupLineProgramProjects([project])
})

for (const stage of ['ожидание', 'результат', 'повтор'] as const) test(`удаление общей заявки ПСТО сверяет все позиции: ${stage}`, async ({ page }) => {
  const requestName = 'HISTORY-DELETE-REQUEST'
  const requestDate = '2026-09-02'
  await withLineProgramFixture(async db => {
    const rows = (await db.query(`insert into weld_joints
      (project_title,line,joint,weld_date,connection_type,officiality,revision_actuality,psto_required,psto_request,psto_request_date,psto_result)
      select $1,'PSTO-DELETE','F'||n,'2026-09-01','С17','действующий','актуальная','да',$2,$3,'ожидает'
      from generate_series(1,2) n returning id`, [project, requestName, requestDate])).rows
    const id = rows[1].id
    if (stage === 'результат') await db.query("update weld_joints set psto_date='2026-09-03',psto_result='проведено',heat_treatment_diagram='H-01' where id=$1", [id])
    if (stage === 'повтор') await db.query(`insert into psto_repeat_cycles(weld_joint_id,sequence,psto_request,psto_request_date)
      values($1,2,'HISTORY-REPEAT-02','2026-09-04')`, [id])
  })
  const state = () => withE2eDatabase(async db => ({
    rows: (await db.query('select w.id,xmin::text version,to_jsonb(w) facts from weld_joints w where project_title=$1 order by id', [project])).rows,
    repeats: (await db.query(`select c.* from psto_repeat_cycles c join weld_joints w on w.id=c.weld_joint_id
      where w.project_title=$1 order by c.id`, [project])).rows,
  }))
  const before = await state()
  const remove = asE2eOwner(managePstoRequestDocument, 'psto.delete')
  const action = remove({ data: { requestName, requestDate, action: 'delete', expectedVersions: before.rows.map(({ id, version }) => ({ id, version })) } })
  if (stage === 'ожидание') {
    await action
    const after = await state()
    expect(after.rows.map(({ facts }) => [facts.joint, facts.psto_request, facts.psto_request_date, facts.psto_result]))
      .toEqual([['F1', null, null, 'ожидает заявку'], ['F2', null, null, 'ожидает заявку']])
  } else {
    await expect(action).rejects.toThrow(stage === 'результат' ? 'Результат ПСТО' : 'последующие повторные циклы')
    expect(await state()).toEqual(before)
  }
  if (stage === 'повтор') {
    await page.goto('/psto')
    await page.locator('header').getByRole('button', { name: 'Заявка', exact: true }).click()
    await page.getByRole('button', { name: 'История ПСТО и ТВМТ', exact: true }).click()
    const history = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'История ПСТО и ТВМТ', exact: true }) })
    await history.getByPlaceholder('Стык, линия или документ').fill('HISTORY-REPEAT-02')
    await history.getByRole('button', { name: /PSTO-DELETE.*F2/ }).click()
    await history.getByRole('tab', { name: 'Основной цикл', exact: true }).click()
    const request = history.locator('[data-cycle-stage="pstoRequest"]')
    await expect(request).toContainText(requestName)
    await request.getByRole('button', { name: 'Редактировать', exact: true }).click()
    await expect(request.getByRole('button', { name: 'Удалить этап', exact: true })).toBeDisabled()
    await expect(request.getByText(/Сначала удалите последующие повторные циклы/)).toBeVisible()
  }
})

test('СП-04 открывает общую первичную заявку для явного удаления без права редактирования', async ({ browser, baseURL }) => {
  const requestName = 'HISTORY-DELETE-SP04'
  const email = `psto-delete-${randomUUID()}@e2e.test`
  await asE2eOwner(inviteAccount, 'welding.view')({ name: 'Удаление ПСТО', email, title: '', role: 'user',
    permissions: ['welding.view', 'lnk.view', 'psto.view', 'psto.delete'] })
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  try {
    await completeAccountLink({ token: await latestE2eToken(), kind: 'invite', password: 'audit123!' })
    expect((await context.request.post('/api/auth/sign-in/email', {
      data: { email, password: 'audit123!' }, headers: { origin: baseURL! },
    })).ok()).toBe(true)
    await withLineProgramFixture(async db => {
      const line = (await db.query("insert into line_programs(project_title,line,psto_assignment) values($1,'SP04-PSTO','assigned') returning id", [project])).rows[0].id
      await db.query(`insert into weld_joints
        (project_title,line,line_program_id,joint,weld_date,connection_type,officiality,revision_actuality,
         psto_required,psto_request,psto_request_date,psto_result,psto_note)
        select $1,'SP04-PSTO',$2,'F8930'||n,case when n=1 then '2026-09-03'::date else '2026-09-01'::date end,
          'С17','действующий','актуальная','да',case when n<3 then $3 else 'HISTORY-OTHER' end,
          '2026-09-02','ожидает','Заметка '||n from generate_series(1,3) n`, [project, line, requestName])
    })
    await ensureDispatcherTaskIndexFresh()
    const facts = () => withE2eDatabase(async db => (await db.query(`select joint,psto_request,psto_request_date::text,
      psto_result,psto_note from weld_joints where project_title=$1 order by joint`, [project])).rows)
    const before = await facts()
    const page = await context.newPage()
    let writes = 0
    page.on('request', req => { if (rpcName(req.url()).startsWith('managePstoRequestDocument_')) writes++ })
    await page.goto('/psto')
    const panel = page.getByLabel('Диспетчер задач', { exact: true })
    await panel.getByRole('button', { name: 'Открыть диспетчер', exact: true }).click()
    const workspace = page.getByRole('dialog', { name: 'Диспетчер задач', exact: true })
    const search = workspace.getByRole('textbox', { name: 'Поиск задач диспетчера' })
    await search.fill('F89301')
    await search.press('Enter')
    await workspace.locator('[data-dispatcher-workspace-task-row]').filter({ hasText: 'СП-04' })
      .getByRole('button', { name: 'Исправить дату заявки ПСТО', exact: true }).click()
    const manager = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Все заявки ПСТО', exact: true }) })
    await manager.getByRole('tab', { name: 'Стыки', exact: true }).click()
    await expect(manager).toContainText('Стыков: 2')
    const remove = manager.getByRole('button', { name: 'Удалить выбранную заявку', exact: true })
    if (!await remove.isVisible()) await manager.getByRole('button', { name: 'Редактировать', exact: true }).click()
    await remove.click()
    const confirm = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Удалить заявку ПСТО', exact: true }) })
    await expect(confirm).toContainText('Название и дата заявки ПСТО будут очищены у всех стыков этой заявки.')
    await confirm.getByRole('button', { name: 'Отмена', exact: true }).click()
    expect(writes).toBe(0)
    expect(await facts()).toEqual(before)
    await remove.click()
    await confirm.getByRole('button', { name: 'Удалить', exact: true }).click()
    const expected = before.map((row, index) => index < 2
      ? { ...row, psto_request: null, psto_request_date: null, psto_result: 'ожидает заявку' } : row)
    await expect.poll(facts).toEqual(expected)
    expect(writes).toBe(1)
  } finally {
    await context.close()
    await withE2eDatabase(db => db.query('delete from auth_users where email=$1', [email]))
  }
})

test('history searches beyond its first batch and keeps unperformed primary/repeat requests', async ({ page }, info) => {
  const rows = await withLineProgramFixture(async db => {
    const result = await db.query(`insert into weld_joints
      (project_title,subtitle_code,line,joint,weld_date,connection_type,officiality,revision_actuality,psto_required,psto_request,psto_request_date)
      select $1,'HISTORY','HISTORY-L','F89'||lpad(n::text,5,'0'),'2026-09-01','С17','действующий','актуальная',
        case when n=$2+2 then null when n=$2+3 then 'отменен' else 'да' end,
        case when n in ($2+2,$2+4) then null else 'HISTORY-REQ-'||lpad(n::text,5,'0') end,
        case when n in ($2+2,$2+4) then null else '2026-09-02'::date end
      from generate_series(1,$2::int+4) n returning id,joint,psto_request`, [project, size])
    const repeat = result.rows[size + 1]
    await db.query(`insert into psto_repeat_cycles(weld_joint_id,sequence,psto_request,psto_request_date)
      values($1,2,'HISTORY-REPEAT-ONLY','2026-09-03')`, [repeat.id])
    return result.rows as Array<{ id: number; joint: string; psto_request: string | null }>
  })
  // Direct SQL fixtures bypass the normal document creation workflow. Populate
  // the disposable registry before checking its independent document pages.
  await requireDb().transaction(tx => rebuildSystemDocumentIndexInTransaction(tx, 'pstoRequest'))
  const calls: string[] = [], errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    const name = rpcName(request.url())
    if (name.startsWith('listPstoWorkflowRows_')) calls.push(name)
  })
  const loaded = (search = '', limit = size) => page.waitForResponse(response => {
    if (!rpcName(response.url()).startsWith('listPstoWorkflowRows_')) return false
    const data = (deserializeRpcPayload(response.request().postData()!) as { data: { scope: string; search?: string; limit?: number } }).data
    return data.scope === 'resultRegistry' && (data.search ?? '') === search && data.limit === limit
  }).then(async response => (await deserializeRpcResponse(await response.text()) as { result: Array<{ id: number }> }).result)

  await page.goto('/psto')
  await expect(page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' })).toBeVisible()
  await page.locator('header').getByRole('button', { name: 'Результат', exact: true }).click()
  const initial = loaded()
  await page.getByRole('button', { name: 'История ПСТО и ТВМТ', exact: true }).click()
  const batch = await initial
  expect(batch).toHaveLength(size)
  const history = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'История ПСТО и ТВМТ', exact: true }) })
  await expect(history.getByText(`Стыков в области: ${size}`, { exact: true })).toBeVisible()
  const outside = rows.find(row => row.psto_request && !batch.some(item => item.id === row.id))!
  expect(outside).toBeTruthy()
  const search = history.getByPlaceholder('Стык, линия или документ')
  const foundOutside = loaded(outside.psto_request!)
  await search.fill(outside.psto_request!)
  expect((await foundOutside).map(row => row.id)).toEqual([outside.id])
  await expect(history.getByText(outside.psto_request!, { exact: true }).last()).toBeVisible()
  await expect(history.getByRole('textbox', { name: 'Наименование заявки только этого стыка', exact: true })).toHaveCount(0)

  await search.clear()
  await expect(history.getByText(`Стыков в области: ${size}`, { exact: true })).toBeVisible()
  const more = loaded('', size * 2)
  await history.getByRole('button', { name: 'Загрузить ещё стыки', exact: true }).click()
  const all = await more
  expect(all.map(row => row.id).sort((a, b) => a - b)).toEqual(rows.slice(0, -1).map(row => row.id).sort((a, b) => a - b))
  await expect(history.getByText(`Стыков в области: ${size + 3}`, { exact: true })).toBeVisible()

  const repeat = loaded('HISTORY-REPEAT-ONLY')
  await search.fill('HISTORY-REPEAT-ONLY')
  expect((await repeat).map(row => row.id)).toEqual([rows[size + 1].id])
  await expect(history.getByRole('tab', { name: 'Повтор #2', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(history.getByText('HISTORY-REPEAT-ONLY', { exact: true }).last()).toBeVisible()
  await history.screenshot({ path: info.outputPath('request-without-result.png') })
  expect(calls.length).toBeLessThanOrEqual(6)
  expect(errors).toEqual([])
  // The Documents tab searches the full document registry, independently of
  // the last joint search (which currently contains only the repeat request).
  const documentReads: Array<{ startRow: number; endRow: number; search?: string }> = []
  page.on('request', request => {
    if (rpcName(request.url()).startsWith('listWorkflowDocumentHistoryGrid_')) documentReads.push((deserializeRpcPayload(request.postData()!) as { data: { startRow: number; endRow: number; search?: string } }).data)
  })
  await history.getByRole('tab', { name: 'Документы', exact: true }).click()
  const documents = history.getByRole('tabpanel', { name: 'Документы', exact: true })
  await expect(documents.getByRole('button', { name: 'Следующая страница документов' })).toBeEnabled()
  await documents.getByPlaceholder('Поиск документов').fill(outside.psto_request!)
  await expect(documents.getByRole('complementary').getByRole('button', { name: new RegExp(outside.psto_request!) })).toBeVisible()
  await documents.getByRole('complementary').getByRole('button', { name: new RegExp(outside.psto_request!) }).click()
  await expect(documents.getByRole('region', { name: 'Полный состав документа' })).toContainText(outside.joint)
  expect(documentReads.length).toBeGreaterThan(0)
  expect(documentReads.length).toBeLessThanOrEqual(2)
  expect(documentReads.every(request => request.endRow - request.startRow === 50)).toBe(true)
  expect(errors).toEqual([])
  // Viewing history must not manufacture a result or a date of execution.
  const facts = await withE2eDatabase(async db => (await db.query(`select count(*)::int as executed from weld_joints
    where project_title=$1 and (psto_date is not null or heat_treatment_diagram is not null or psto_result in ('проведено','да'))`, [project])).rows[0])
  expect(facts.executed).toBe(0)
})
