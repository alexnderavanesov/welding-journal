/** Opt-in full-system browser fixture. Run from main, with E2E_DATABASE_PROFILE
 * set to scale-500k-template (or scale-500k-pilot for a browser dry run).
 * The private output directory contains synthetic login material. Never copy it into Git. */
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { E2E_DATABASE_NAME, E2E_DATABASE_URL, assertSafeE2eDatabaseUrl, dropE2eDatabase, withE2eDatabase } from './database'

const profile = process.env.E2E_DATABASE_PROFILE
assert.ok(profile === 'scale-500k-template' || profile === 'scale-500k-pilot', 'Use the isolated scale fixture profiles')
assertSafeE2eDatabaseUrl(E2E_DATABASE_URL)
const count = profile === 'scale-500k-template' ? 500000 : 20000
const directory = await mkdtemp(join(tmpdir(), 'wj-system-scale-' + count + '-'))
await chmod(directory, 0o700)
const files = join(directory, 'templates'), schemes = join(directory, 'schemes')
await mkdir(files); await mkdir(schemes)
Object.assign(process.env, { DATABASE_URL: E2E_DATABASE_URL, WELDING_ENV_LOADED: '1',
  E2E_PORT: '3191', LINE_SCHEME_STORAGE_DRIVER: 'local', LINE_SCHEME_STORAGE_PATH: schemes,
  DOCUMENT_TEMPLATE_STORAGE_PATH: files, AUTH_MAIL_MODE: 'local', SMTP_HOST: '127.0.0.1' })
console.log(JSON.stringify({ count, directory, database: E2E_DATABASE_NAME, phase: 'initializing' }))
let closePool: (() => Promise<void>) | undefined
try {
  await (await import('./global-setup')).default()
  const { requireDb, closeDatabase } = await import('../src/db')
  closePool = closeDatabase
  const identity = (await withE2eDatabase(c => c.query<{ name: string; oid: number }>(
    'select current_database() as name,oid from pg_database where datname=current_database()'))).rows[0]
  assert.equal(identity.name, E2E_DATABASE_NAME)
  const appIdentity = (await requireDb().execute(sql`select current_database() as name,oid from pg_database where datname=current_database()`)).rows[0]
  assert.deepEqual(appIdentity, identity)
  await writeFile(join(directory, 'owner.json'), JSON.stringify(identity), { mode: 0o600 })
  console.log(JSON.stringify({ phase: 'filling', count, identity }))
  const { seedAgGridScaleFixture } = await import('./ag-grid-scale-fixture')
  const base = await seedAgGridScaleFixture(count)
  const { addSystemScaleScenarios } = await import('./system-scale-scenarios')
  const scenarios = await addSystemScaleScenarios(count, schemes)
  const { verifySystemScaleSources } = await import('./system-scale-integrity')
  const integrity = await withE2eDatabase(db => verifySystemScaleSources(db, count))
  const { prepareE2eAuthentication } = await import('./authentication')
  await prepareE2eAuthentication(directory)
  closePool = undefined // the authentication helper closed the verified pool
  process.env.E2E_EXPECTED_DB_OID = String(identity.oid)
  const envKeys = ['E2E_DATABASE_PROFILE','E2E_EXPECTED_DB_OID','E2E_PORT','DATABASE_URL','E2E_AUTH_STATE','E2E_AUTH_PASSWORD','BETTER_AUTH_SECRET','BETTER_AUTH_URL','AUTH_MAIL_LOCAL_DIR',
    'AUTH_MAIL_MODE','SMTP_HOST','DOCUMENT_TEMPLATE_STORAGE_PATH','LINE_SCHEME_STORAGE_PATH','LINE_SCHEME_STORAGE_DRIVER']
  await writeFile(join(directory, 'env.json'), JSON.stringify(Object.fromEntries(envKeys.map(k => [k,process.env[k]]))), {mode:0o600})
  await writeFile(join(directory, 'manifest.json'), JSON.stringify({ identity, base, scenarios, integrity },null,2), {mode:0o600})
  console.log(JSON.stringify({ phase: 'ready', directory, count, identity, counts: base.counts, scenarios }))
} catch (error) {
  await closePool?.().catch(() => {})
  await dropE2eDatabase()
  throw error
}
