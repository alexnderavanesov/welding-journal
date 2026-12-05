import { expect, test, type Page } from '@playwright/test'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { rpcName } from '../rpc'
import { asE2eOwner } from '../with-owner-access'
import { createWeldJoint } from '@/server/weld-mutations'
import { DuplicateWeldError } from '@/server/weld-create-duplicate'
import { completeAccountLink, inviteAccount } from '@/server/account-management'
import { latestE2eToken, resetE2eAccountFixtureLimits } from '../authentication'
import { randomUUID } from 'node:crypto'

const project = 'E2E предупреждение о дубле'
const line = 'AG-7050001_TK1'
const joint = 'S1'
const peerEmail = 'namesake-operator@e2e.test'
const readRows = () => withE2eDatabase(async db => (await db.query<{ id: number; isometry: string }>(
  'select id,isometry from weld_joints where project_title=$1 and subtitle_code=$2 and line=$3 and joint=$4 order by id',
  [project, 'TK1', line, joint],
)).rows)

test.afterEach(async () => {
  await cleanupLineProgramProjects([project])
  await withE2eDatabase(db => db.query('delete from auth_users where email=$1', [peerEmail]))
})

test('два оператора одновременно вводят S1: сверка с сохранённой записью, возврат к черновику и подтверждение', async ({ browser, baseURL, page }) => {
  await withLineProgramFixture(db => db.query(`insert into line_programs
    (project_title,subtitle_code,line,category,group_name,weld_control_percent,pvk_control_percent)
    values ($1,'TK1',$2,'II','Б(а)',10,10)`, [project, line]))
  await resetE2eAccountFixtureLimits()
  await asE2eOwner(inviteAccount, 'welding.view')({ name: 'Второй оператор', email: peerEmail, role: 'user', title: '',
    permissions: ['welding.view', 'welding.edit'] })
  const password = randomUUID()
  await completeAccountLink({ kind: 'invite', token: await latestE2eToken(), password })
  const second = await browser.newPage({ baseURL, storageState: { cookies: [], origins: [] } })
  const login = await second.request.post('/api/auth/sign-in/email', { data: { email: peerEmail, password }, headers: { origin: baseURL! } })
  expect(login.ok()).toBe(true)
  const input = async (operator: Page, isometry: string) => {
    await operator.goto('/journal')
    await operator.getByRole('button', { name: 'Новый стык', exact: true }).click()
    const form = operator.getByRole('dialog', { name: 'Новый стык', exact: true })
    await form.getByLabel('Линия', { exact: true }).fill(line)
    await form.getByRole('button', { name: `${line} Проект: ${project} · Шифр: TK1`, exact: true }).click()
    await form.getByLabel('Стык', { exact: true }).fill(joint)
    await form.getByLabel('Изометрия', { exact: true }).fill(isometry)
    return form
  }
  const forms = await Promise.all([input(page, 'ISO-A'), input(second, 'ISO-B')])
  const requests: string[] = []
  for (const tab of [page, second]) tab.on('request', request => {
    if (rpcName(request.url()).startsWith('createWeldJoint_')) requests.push(request.url())
  })
  await Promise.all(forms.map(form => form.getByRole('button', { name: 'Сохранить', exact: true }).click()))
  const warning = (operator: Page) => operator.getByRole('dialog', { name: 'Стык S1 уже есть на этой линии' })
  const operator = await Promise.race([page, second].map(async tab => {
    await warning(tab).waitFor()
    return tab
  }))
  const other = operator === second ? page : second
  const form = forms[operator === second ? 1 : 0]
  await expect(other.getByRole('dialog', { name: 'Новый стык', exact: true })).toBeHidden()
  const firstSave = await readRows()
  expect(firstSave).toHaveLength(1)
  const [existing] = firstSave
  expect(requests).toHaveLength(2)
  const popupPromise = operator.waitForEvent('popup')
  await warning(operator).getByRole('link', { name: /Открыть существующий стык/ }).click()
  const popup = await popupPromise
  await expect(popup).toHaveURL(new RegExp(`editor=${existing.id}(?:&|$)`))
  await expect(popup.getByRole('dialog').getByLabel('Изометрия', { exact: true })).toHaveValue(existing.isometry)
  await popup.close()
  await warning(operator).getByRole('button', { name: 'Вернуться к вводу' }).click()
  await expect(form.getByLabel('Изометрия', { exact: true })).toHaveValue(operator === second ? 'ISO-B' : 'ISO-A')
  expect(await readRows()).toHaveLength(1)
  await form.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await warning(operator).getByRole('button', { name: 'Создать дубль', exact: true }).click()
  await expect(form).toBeHidden()
  const rows = await readRows()
  expect(rows.map(row => row.isometry).sort()).toEqual(['ISO-A', 'ISO-B'])
  expect(rows[0]).toEqual(existing)
  expect(requests).toHaveLength(4)
  await second.close()
})

test('предупреждение учитывает полный номер, линию, официальность и изменение состава во время сверки', async () => {
  const create = asE2eOwner(createWeldJoint, 'welding.edit')
  const data = { projectTitle: project, subtitleCode: 'TK1', line, joint }
  await withLineProgramFixture(db => db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,officiality,vik_result)
    values ($1,'TK1',$2,$3,'неофициальный','не годен'), ($1,'TK1',$2,'S1/1','действующий',null),
    ($1,'TK2',$2,$3,'действующий',null), ($1,'TK1','Другая линия',$3,'действующий',null)`, [project, line, joint]))
  const first = await create({ data })
  const warning = async (token?: string) => {
    try { await create({ data: { ...data, duplicateReview: token ? { token } : undefined } }) }
    catch (error) {
      if (error instanceof DuplicateWeldError) return error.notice
      throw error
    }
    throw new Error('Создан дубль без актуального подтверждения')
  }
  const original = await warning()
  expect(original).toMatchObject({ count: 1, existingId: first.id })
  await create({ data: { ...data, duplicateReview: { token: original.token } } })
  const updated = await warning(original.token)
  expect(updated).toMatchObject({ count: 2, existingId: first.id })
  expect(updated.token).not.toBe(original.token)
  expect(await readRows()).toHaveLength(3) // Historical unofficial row and two official rows.
})
