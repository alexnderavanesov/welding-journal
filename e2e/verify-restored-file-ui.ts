/** Optional local UI leg, invoked after the archive/row comparison and both
 * idempotent migrations in scripts/verify-local-backup-restore.ts. */
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { chromium, webkit, expect } from '@playwright/test'
import { sql } from 'drizzle-orm'
import { E2E_DATABASE_NAME, E2E_DATABASE_URL, withE2eDatabase } from './database'
import { prepareE2eAuthentication } from './authentication'

const files = await realpath(process.env.E2E_FILE_RESTORE_DIRECTORY!)
assert.equal(basename(files), 'restored-files')
assert.match(basename(dirname(files)),/^welding-synthetic-backup-[a-zA-Z0-9]+$/)
assert.equal(dirname(dirname(files)),await realpath(tmpdir()))
assert.equal(process.env.E2E_DATABASE_PROFILE,'audit-file-restore')
assert.equal(E2E_DATABASE_NAME,'welding_tracker_audit_restore_target_20261008')
assert.equal(process.env.DATABASE_URL,E2E_DATABASE_URL)
const bindCheck = createServer()
await new Promise<void>((resolve,reject)=>{
  bindCheck.once('error',reject)
  bindCheck.listen(3192,'127.0.0.1',()=>bindCheck.close(error=>error?reject(error):resolve()))
})
const counts = await mkdtemp(join(tmpdir(),'welding-e2e-sql-'))
const privateAuth = await mkdtemp(join(tmpdir(),'welding-restored-auth-'))
const origin = 'http://127.0.0.1:3192'
Object.assign(process.env,{ E2E_PORT:'3192',PORT:'3192',HOST:'127.0.0.1',NITRO_HOST:'127.0.0.1',NITRO_PORT:'3192',
  E2E_USE_PRODUCTION_BUILD:'1',E2E_AUDIT_OUTPUT_DIR:process.env.E2E_FILE_RESTORE_BROWSER_BUNDLE,
  WELDING_ENV_LOADED:'1',DOCUMENT_TEMPLATE_STORAGE_PATH:join(files,'templates'),LINE_SCHEME_STORAGE_DRIVER:'local',
  LINE_SCHEME_STORAGE_PATH:join(files,'schemes'),AUTH_MAIL_MODE:'local',SMTP_HOST:'127.0.0.1',
  AUDIT_SQL_COUNTS_FILE:join(counts,'counts.json') })
const identity = await withE2eDatabase(async client=>(await client.query('select current_database() as name,oid from pg_database where datname=current_database()')).rows[0])
const {requireDb} = await import('../src/db')
assert.deepEqual((await requireDb().execute(sql`select current_database() as name,oid from pg_database where datname=current_database()`)).rows[0],identity)
execFileSync('pnpm',['db:prepare-release-local'],{env:process.env,stdio:'pipe'})
await prepareE2eAuthentication(privateAuth)
const server = spawn(process.execPath,['e2e/audit-server.mjs'],{ env:process.env,stdio:'inherit' })
const closed = once(server,'exit')
const stopServer = () => {
  if (server.exitCode===null && server.signalCode===null) server.kill('SIGTERM')
}
process.once('SIGTERM',stopServer)
process.once('SIGINT',stopServer)
try {
  await expect.poll(async () => {
    assert.equal(server.exitCode,null)
    return fetch(origin+'/api/auth/get-session').then(r=>r.status).catch(()=>0)
  },{timeout:25000}).toBe(200)
  for (const engine of [chromium,webkit]) {
    const browser = await engine.launch(engine===chromium?{channel:'chrome'}:{})
    try {
      const page = await browser.newPage({baseURL:origin,storageState:process.env.E2E_AUTH_STATE,acceptDownloads:true})
      const errors: string[]=[]
      page.on('pageerror',error=>errors.push(error.message))
      await page.goto('/line-schemes')
      await page.getByRole('row').filter({hasText:'SYNTHETIC'}).getByRole('button',{name:'Схема действующая',exact:true}).click()
      const dialog = page.getByRole('dialog',{name:'Схема линии L1',exact:true})
      for (const archive of [false,true]) {
        if (archive) {
          await dialog.getByLabel('Редакция PDF').click()
          await page.locator('[data-select-listbox]').getByRole('option',{name:/Архив/}).click()
          await expect(dialog.getByText('Архив · только просмотр',{exact:true})).toBeVisible()
        }
        await expect(dialog.locator('canvas[data-pdf-rendered="preview"]')).toBeVisible()
        await expect(dialog.locator('[data-scheme-point]')).toHaveCount(2)
        await expect(dialog.locator('[data-scheme-dimension]')).toContainText(archive?/1[\s\u00a0\u202f]?875/:/1[\s\u00a0\u202f]?234/)
        await expect(dialog.locator('[data-scheme-annotation]')).toHaveAttribute('aria-label',archive?'Обозначение Архив С2':'Обозначение Опора С1')
      }
      await dialog.getByRole('button',{name:'Закрыть схему',exact:true}).click()
      await page.goto('/settings')
      await page.getByLabel('Управление файлом шаблона').click()
      const [download] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:/Скачать шаблон/}).click()])
      const path = await download.path()
      assert.ok(path)
      assert.deepEqual(await readFile(path),await readFile(join(files,'templates','weldingJournal','restore.xlsx')))
      assert.deepEqual(errors,[])
      console.log(JSON.stringify({browser:engine.name(),revisions:2,points:4,annotations:2,dimensions:2,downloadedTemplate:true,pageErrors:errors}))
    } finally { await browser.close() }
  }
} finally {
  stopServer()
  if (!await Promise.race([closed.then(()=>true),setTimeout(5000,false,{ref:false})])) { server.kill('SIGKILL'); await closed }
  process.off('SIGINT',stopServer)
  process.off('SIGTERM',stopServer)
  await rm(privateAuth,{recursive:true,force:true})
  await rm(counts,{recursive:true,force:true})
}
