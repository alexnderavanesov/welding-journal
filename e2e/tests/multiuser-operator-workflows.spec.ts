import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { hashPassword } from 'better-auth/crypto'
import { withE2eDatabase } from '../database'
import { cleanupLineProgramProjects, withLineProgramFixture } from '../line-program-fixtures'
import { assertMixedDatabase, cleanupMixedDocumentProfile, seedMixedDocumentProfile, verifyMixedDocumentProfile, type MixedDocumentProfile } from '../mixed-document-profile'
import { deserializeRpcResponse, rpcName, serializeRpcData, siblingRpcUrl } from '../rpc'

const scopes = ['welding', 'welding', 'lnk', 'psto', 'lnk'] as const
const fields = { welding: 'weldingJournalNote', lnk: 'lnkNote', psto: 'pstoNote' } as const
const routes = { welding: '/journal', lnk: '/lnk', psto: '/psto' } as const

async function openJoint(page: Page, joint: string) {
  await page.getByRole('searchbox', { name: 'Быстрый поиск по отчету' }).fill(joint)
  const grid = page.locator('.journal-grid-frame')
  await expect(grid.getByRole('button', { name: joint, exact: true })).toBeVisible()
  await expect(grid).toHaveAttribute('aria-busy', 'false')
  await grid.getByRole('button', { name: joint, exact: true }).click({ button: 'right' })
  await page.getByRole('button', { name: 'Редактировать стык', exact: true }).click()
  const editor = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Редактирование стыка' }) })
  await editor.getByRole('button', { name: 'Стык', exact: true }).first().click()
  return editor
}

test('five signed-in operators save in three sections and two open cards cannot overwrite each other', async ({ browser, baseURL }, info) => {
  test.skip(process.env.E2E_USE_PRODUCTION_BUILD !== '1', 'Uses the compiled RPC manifest')
  const scale = process.env.MULTIUSER_SCALE === '1'
  const size = scale ? 200000 : 100
  const sharedDocumentMembers = scale ? 10000 : size
  test.setTimeout(size > 100 ? 420000 : 120000)
  const project = 'MU-' + randomUUID(), joint = 'F700000', password = randomUUID()
  const users = Array.from({ length: 30 }, () => ({ id: randomUUID(), email: `${randomUUID()}@e2e.test` }))
  const contexts: BrowserContext[] = []
  let documentProfile: MixedDocumentProfile | undefined
  try {
    const hash = await hashPassword(password)
    const ids = await withLineProgramFixture(async db => {
      await assertMixedDatabase(db)
      await db.query(`insert into weld_joints(project_title,subtitle_code,line,joint,connection_type,material_group,welding_method,d1,d2,t1,t2,psto_required)
        select $1,'MU','L-'||((n-1)%1000),'F'||(699999+n),'С17','М01','РД',57,57,3,3,
          case when n=4 then 'отменен' end from generate_series(1,$2::int) n`, [project, size])
      await db.query(`with docs as (
        insert into generated_documents(type,title,file_name,mime_type,document_number,row_count)
        select $3,$1,$4,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',n+1,5
        from generate_series(0,$2::int/5-1) n returning id,document_number
      ) insert into generated_document_weld_joints(document_id,weld_joint_id)
        select docs.id,j.id from (select id,(row_number() over(order by id)-1)/5 as batch from weld_joints where project_title=$1) j
        join docs on docs.document_number=j.batch+1`,
      [project, sharedDocumentMembers, scale ? 'weldingJournal' : 'system:lnkConclusionVik', scale ? 'journal.xlsx' : 'lnk.xlsx'])
      for (const table of ['weld_joints', 'generated_documents', 'generated_document_weld_joints']) await db.query('analyze ' + table)
      for (const [i, user] of users.entries()) {
        const scope = scopes[i % scopes.length]
        const permissions = ['welding.view', 'lnk.view', 'psto.view', 'lines.view', 'references.view', `${scope}.edit`]
        await db.query(`insert into auth_users(id,name,email,email_verified,status,role,permissions) values($1,$2,$3,true,'active','user',$4::jsonb)`, [user.id, `Оператор ${i + 1}`, user.email, JSON.stringify(permissions)])
        await db.query(`insert into auth_accounts(id,account_id,provider_id,user_id,password) values($1,$2,'credential',$2,$3)`, [randomUUID(), user.id, hash])
      }
      return (await db.query('select id from weld_joints where project_title=$1 order by id limit 5', [project])).rows.map(r => Number(r.id))
    })
    if (scale) documentProfile = await seedMixedDocumentProfile('journals')
    for (const _ of scopes) contexts.push(await browser.newContext({ baseURL, viewport: { width: 1600, height: 1000 } }))
    const clients = await Promise.all(contexts.map(async (context, i) => {
      const login = await context.request.post('/api/auth/sign-in/email', { data: { email: users[i].email, password }, headers: { origin: baseURL! } })
      expect(login.ok()).toBe(true)
      const page = await context.newPage(), scope = scopes[i]
      const request = page.waitForRequest(r => r.url().includes('/_serverFn/'))
      await page.goto(routes[scope]); const observed = (await request).url()
      await expect(page.locator('.journal-grid-frame')).toHaveAttribute('aria-busy', 'false', { timeout: 120000 })
      const call = async (name: string, data: unknown, method: 'GET' | 'POST', timeout = 30000) => {
        const url = new URL(siblingRpcUrl(observed, name + '_createServerFn_handler'))
        const encoded = await serializeRpcData(data)
        if (method === 'GET') url.searchParams.set('payload', encoded)
        const response = await context.request.fetch(url.toString(), {
          timeout, method, ...(method === 'POST' ? { data: encoded } : {}),
          headers: { origin: baseURL!, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-tsr-serverFn': 'true' }
        })
        expect(response.ok()).toBe(true)
        const body = await deserializeRpcResponse(await response.text()) as { result: Record<string, unknown>; error?: Error }
        if (body.error) throw body.error
        return body.result
      }
      return { page, scope, call }
    }))
    // Ordinary operator work follows the scheduled calculation. Exclude fixture
    // preparation and its first dispatcher publication from the save timings.
    expect((await clients[0].call('refreshDispatcherTaskSnapshot', {}, 'POST', 180000)).isFresh).toBe(true)
    const rounds: number[][] = []
    for (let round = 0; round < 3; round++) {
      const opened = await Promise.all(clients.map((c, i) => c.call('getWeldJointById', { id: ids[i] }, 'GET')))
      rounds.push(await Promise.all(clients.map(async (c, i) => {
        const field = fields[c.scope], value = `Оператор ${i + 1}, правка ${round + 1}`, start = performance.now()
        await c.call('updateWeldJoint', { id: ids[i], expectedVersion: opened[i].rowVersion, mutationScope: c.scope, [field]: value }, 'POST')
        const elapsed = Math.round(performance.now() - start)
        expect((await c.call('getWeldJointById', { id: ids[i] }, 'GET'))[field]).toBe(value)
        return elapsed
      })))
    }
    const editors = await Promise.all(clients.slice(0, 2).map(c => openJoint(c.page, joint)))
    const values = ['ISO-оператор-А', 'ISO-оператор-Б']
    await Promise.all(editors.map((editor, i) => editor.getByLabel('Изометрия', { exact: true }).fill(values[i])))
    const save = async (i: number) => {
      const response = clients[i].page.waitForResponse(r => rpcName(r.url()).startsWith('updateWeldJoint_'))
      await editors[i].getByRole('button', { name: 'Сохранить', exact: true }).click()
      return await deserializeRpcResponse(await (await response).text()) as { error?: Error }
    }
    const replies = await Promise.all([save(0), save(1)])
    expect(replies.filter(r => !r.error)).toHaveLength(1)
    const winner = replies.findIndex(r => !r.error), loser = 1 - winner
    expect(replies[loser].error?.message).toContain('изменен другим пользователем')
    await expect(clients[loser].page.getByText(/уже изменен другим пользователем/).first()).toBeVisible()
    await expect(editors[winner]).toBeHidden()
    await expect(editors[loser].getByLabel('Изометрия', { exact: true })).toHaveValue(values[loser])
    expect((await save(loser)).error?.message).toContain('изменен другим пользователем')
    expect((await clients[loser].call('getWeldJointById', { id: ids[0] }, 'GET')).isometry).toBe(values[winner])
    const losingPage = clients[loser].page
    const discard = losingPage.waitForEvent('dialog').then(dialog => dialog.accept())
    await Promise.all([discard, editors[loser].getByRole('button', { name: 'Отмена', exact: true }).click()])
    await losingPage.reload()
    editors[loser] = await openJoint(losingPage, joint)
    const reviewed = editors[loser].getByLabel('Изометрия', { exact: true })
    await expect(reviewed).toHaveValue(values[winner])
    await reviewed.fill('ISO-после-сверки')
    const started = performance.now()
    expect((await save(loser)).error).toBeUndefined()
    await expect(editors[loser]).toBeHidden()
    const reviewedCardSaveToCloseMs = Math.round(performance.now() - started)
    expect((await clients[winner].call('getWeldJointById', { id: ids[0] }, 'GET')).isometry).toBe('ISO-после-сверки')
    const facts = await withE2eDatabase(async db => ({
      history: (await db.query(`select o.actor_id, c.joint_id, f.key, f.value->>'after' as value
        from audit_operations o join audit_changes c on c.operation_id=o.id
        cross join lateral jsonb_each(c.changes) f where o.action='updateWeldJoint' and o.actor_id=any($1::text[])
        and c.entity='weld_joints' and f.key=any($2::text[])`, [users.map(u => u.id), [...Object.values(fields), 'isometry']])).rows,
      links: (await db.query(`with joints as (
          select id,(row_number() over(order by id)-1)/5 as batch from weld_joints where project_title=$1
        ) select count(*)::int as n,count(distinct d.id)::int as docs,count(distinct j.id)::int as welds,
          count(*) filter(where j.batch+1 is distinct from d.document_number)::int as mismatches
        from generated_documents d join generated_document_weld_joints a on a.document_id=d.id
        left join joints j on j.id=a.weld_joint_id where d.title=$1`, [project])).rows[0],
    }))
    expect(facts.history).toHaveLength(17)
    for (const [i, scope] of scopes.entries()) {
      for (let round = 1; round <= 3; round++) {
        expect(facts.history).toContainEqual({ actor_id: users[i].id, joint_id: ids[i], key: fields[scope], value: `Оператор ${i + 1}, правка ${round}` })
      }
    }
    expect(facts.history).toContainEqual({ actor_id: users[winner].id, joint_id: ids[0], key: 'isometry', value: values[winner] })
    expect(facts.history).toContainEqual({ actor_id: users[loser].id, joint_id: ids[0], key: 'isometry', value: 'ISO-после-сверки' })
    expect(facts.links).toEqual({ n: sharedDocumentMembers, docs: sharedDocumentMembers / 5, welds: sharedDocumentMembers, mismatches: 0 })
    if (documentProfile) await verifyMixedDocumentProfile(documentProfile)
    await info.attach('operator-saves', { contentType: 'application/json', body: JSON.stringify({ joints: size, accounts: 30, active: 5, saveRpcMs: rounds, reviewedCardSaveToCloseMs }) })
  } finally {
    await Promise.all(contexts.map(c => c.close()))
    if (documentProfile) await cleanupMixedDocumentProfile(documentProfile)
    await cleanupLineProgramProjects([project])
    await withE2eDatabase(db => db.query('delete from auth_users where id=any($1::text[])', [users.map(u => u.id)]))
  }
})
