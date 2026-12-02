import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { requireDb } from '../../src/db'
import { inviteAccount, completeAccountLink } from '../../src/server/account-management'
import { asE2eOwner } from '../with-owner-access'
import { E2E_DATABASE_NAME, withE2eDatabase } from '../database'
import { latestE2eToken, resetE2eAccountFixtureLimits } from '../authentication'
import { rpcName } from '../rpc'

test('a lost response after creating an internal stamp is confirmed from the registry', async ({ page }) => {
  const internalStamp = 'Т-' + randomUUID().slice(0, 8)
  let writes = 0
  await page.route('**/_serverFn/**', async route => {
    if (!rpcName(route.request().url()).startsWith('saveWelderStampRecords_')) return route.continue()
    writes++
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    await route.abort()
  })
  try {
    await page.goto('/welder-stamps')
    const add = { name: 'Добавить клеймо', exact: true } as const
    await page.getByRole('button', add).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Клеймо внутреннее').fill(internalStamp)
    await dialog.getByRole('button', add).click()
    await expect(dialog).toBeHidden()
    expect(writes).toBe(1)
    expect(await withE2eDatabase(async db => {
      expect((await db.query('select current_database() as db')).rows[0].db).toBe(E2E_DATABASE_NAME)
      return (await db.query('select id from welder_stamps where internal_stamp=$1', [internalStamp])).rows
    })).toHaveLength(1)
  } finally {
    await withE2eDatabase(async db => {
      expect((await db.query('select current_database() as db')).rows[0].db).toBe(E2E_DATABASE_NAME)
      await db.query('delete from welder_stamps where internal_stamp=$1', [internalStamp])
    })
  }
})

test('два оператора редактируют одно клеймо: черновик сохраняется, повтор не затирает чужое изменение', async ({ browser, page, baseURL }) => {
  const email = 'welder-edit-' + randomUUID() + '@e2e.test'
  const password = randomUUID()
  const actor = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } })
  let id: number | undefined
  try {
    expect((await requireDb().execute(sql`select current_database() as db`)).rows[0].db).toBe(E2E_DATABASE_NAME)
    id = await withE2eDatabase(async db => {
      expect((await db.query('select current_database() as db')).rows[0].db).toBe(E2E_DATABASE_NAME)
      const permit = [{ id: 'm1', weldType: 'РАД', materialGroups: 'М01', diameterFrom: '1', diameterTo: '500', thicknessFrom: '1',
        thicknessTo: '20', validFrom: '2026-01-01', validTo: '2026-12-31', note: '', archived: false }]
      return (await db.query("insert into welder_stamps(naks_stamp,internal_stamp,welder_name,naks_permits,dls_permits) values ('MUW1','1','Сварщик',$1,'[]') returning id",
        [JSON.stringify(permit)])).rows[0].id as number
    })
    await resetE2eAccountFixtureLimits()
    await asE2eOwner(inviteAccount, 'references.view')({ name: 'Второй редактор', email, title: '', role: 'user',
      permissions: ['references.view', 'references.edit', 'welding.view'] })
    await completeAccountLink({ token: await latestE2eToken(), kind: 'invite', password })
    expect((await actor.request.post('/api/auth/sign-in/email', { data: { email, password }, headers: { origin: baseURL! } })).ok()).toBe(true)
    const second = await actor.newPage()
    const url = '/welder-stamps?tab=registry&stamp=' + id + '&stampView=edit'
    async function openEditor(target: Page) {
      await target.goto(url)
      const dialog = target.getByRole('dialog')
      await expect(dialog.getByLabel('ФИО сварщика')).toHaveValue('Сварщик')
      return dialog
    }
    const [firstDialog, secondDialog] = await Promise.all([openEditor(page), openEditor(second)])
    const save = { name: 'Сохранить клеймо', exact: true } as const
    await secondDialog.getByLabel('Клеймо внутреннее').fill('22')
    await firstDialog.getByLabel('ФИО сварщика').fill('Первый оператор')
    await firstDialog.getByRole('button', save).click()
    await expect(firstDialog).toBeHidden()

    let writes = 0
    second.on('request', request => {
      if (request.url().includes('/_serverFn/') && rpcName(request.url()).startsWith('saveWelderStampRecords_')) writes++
    })
    const refreshed = second.waitForResponse(response => response.url().includes('/_serverFn/') && rpcName(response.url()).startsWith('loadWelderStampRegistrySnapshot_'))
    await secondDialog.getByRole('button', save).click()
    await refreshed
    await expect(secondDialog.getByLabel('Клеймо внутреннее')).toHaveValue('22')
    await secondDialog.getByRole('button', save).click()
    await expect(second.getByText('Карточка клейма изменилась или удалена. Закройте форму и откройте актуальную карточку.', { exact: true }).first()).toBeVisible()
    expect(writes).toBe(1)
    await secondDialog.getByRole('button', { name: 'Закрыть', exact: true }).click()
    await second.getByRole('button', { name: 'Закрыть без сохранения', exact: true }).click()
    await expect(secondDialog).toBeHidden()
    await second.getByRole('button', { name: 'Редактировать', exact: true }).click()
    await expect(secondDialog.getByLabel('ФИО сварщика')).toHaveValue('Первый оператор')
    await secondDialog.getByLabel('Клеймо внутреннее').fill('22')
    await secondDialog.getByRole('button', save).click()
    await expect(secondDialog).toBeHidden()
    expect(writes).toBe(2)
    expect(await withE2eDatabase(async db => (await db.query('select welder_name,internal_stamp from welder_stamps where id=$1', [id])).rows[0]))
      .toEqual({ welder_name: 'Первый оператор', internal_stamp: '22' })
  } finally {
    await actor.close()
    await withE2eDatabase(async db => {
      expect((await db.query('select current_database() as db')).rows[0].db).toBe(E2E_DATABASE_NAME)
      if (id) await db.query('delete from welder_stamps where id=$1', [id])
      await db.query('delete from auth_users where email=$1', [email])
    })
  }
})
