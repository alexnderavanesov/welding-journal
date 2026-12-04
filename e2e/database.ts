import pg from 'pg'

const profiles: Record<string, string> = {
  'scale-document-identity': 'welding_tracker_scale_document_identity_e2e',
  'scale-stat-small': 'welding_tracker_stat_small_e2e',
  'scale-stat-medium': 'welding_tracker_stat_medium_e2e',
  'scale-stat-edge': 'welding_tracker_stat_edge_e2e',
  'scale-stat-edge-large': 'welding_tracker_stat_edge_large_e2e',
  'audit-file-restore': 'welding_tracker_audit_restore_target_20261008',
  'scale-500k-pilot': 'welding_tracker_500k_pilot_e2e',
  'scale-500k-template': 'welding_tracker_500k_template_e2e',
  'scale-500k-cold': 'welding_tracker_500k_cold_e2e',
  'scale-500k-mixed': 'welding_tracker_500k_mixed_e2e',
  'scale-500k-mixed-candidate': 'welding_tracker_500k_mixed_candidate_e2e',
  'scale-500k-mixed-previous': 'welding_tracker_500k_mixed_previous_e2e',
  'scale-500k-mixed-memory-previous': 'welding_tracker_500k_mixed_memory_previous_e2e',
  'scale-500k-mixed-reference': 'welding_tracker_500k_mixed_reference_e2e',
  'scale-500k-candidate': 'welding_tracker_500k_candidate_e2e',
  'scale-500k-previous': 'welding_tracker_500k_previous_e2e',
  'scale-500k-reference': 'welding_tracker_500k_reference_e2e',
  'precommit-workflows': 'welding_tracker_precommit_workflows_e2e',
  'precommit-performance': 'welding_tracker_precommit_perf_e2e',
  'release-access': 'welding_tracker_release_access_e2e',
  'line-scheme-s3': 'welding_tracker_s3_e2e_20261111',
  'line-scheme-s3-manual': 'welding_tracker_s3_manual_20261111',
  'line-scheme-s3-backup': 'welding_tracker_s3_backup_20261111',
  'line-scheme-s3-restore': 'welding_tracker_s3_restore_20261111',
}
if (process.env.E2E_DATABASE_PROFILE && !Object.hasOwn(profiles, process.env.E2E_DATABASE_PROFILE)) throw new Error('Unknown disposable database profile')
export const E2E_DATABASE_NAME = process.env.E2E_DATABASE_PROFILE ? profiles[process.env.E2E_DATABASE_PROFILE] : 'welding_tracker_e2e'
const E2E_DATABASE_HOST = '127.0.0.1'
let ownedDatabaseOid: number | undefined
const mixedDocumentLoad = process.env.AUDIT_MIXED_LOAD === '1' || process.env.MULTIUSER_SCALE === '1'

export const E2E_ADMIN_DATABASE_URL =
  `postgresql://welding:welding@${E2E_DATABASE_HOST}:5432/postgres`
export const E2E_DATABASE_URL =
  `postgresql://welding:welding@${E2E_DATABASE_HOST}:5432/${E2E_DATABASE_NAME}`

export function assertSafeE2eDatabaseUrl(url: string) {
  const parsed = new URL(url)
  if (parsed.hostname !== E2E_DATABASE_HOST || parsed.pathname !== `/${E2E_DATABASE_NAME}`) {
    throw new Error(`E2E refused unsafe database URL: ${parsed.hostname}${parsed.pathname}`)
  }
}

export async function createE2eDatabase() {
  assertSafeE2eDatabaseUrl(E2E_DATABASE_URL)
  if (ownedDatabaseOid !== undefined) throw new Error('This process already owns an E2E database.')
  const client = new pg.Client({ connectionString: E2E_ADMIN_DATABASE_URL })
  await client.connect()
  try {
    const existing = await client.query('select oid from pg_database where datname=$1', [E2E_DATABASE_NAME])
    if (existing.rows.length) throw new Error('E2E database already exists. Refusing to replace another run or its diagnostic data.')
    await client.query(`create database ${E2E_DATABASE_NAME}`)
    const created = await client.query('select oid from pg_database where datname=$1', [E2E_DATABASE_NAME])
    if (!created.rows[0]?.oid) throw new Error('Cannot verify ownership of the new E2E database; preserving it.')
    ownedDatabaseOid = created.rows[0].oid
    await withE2eDatabase(async database => {
      const identity = await database.query("select current_database() as name, (select count(*)::int from information_schema.tables where table_schema='public') as tables")
      if (identity.rows[0]?.name !== E2E_DATABASE_NAME || identity.rows[0]?.tables !== 0) {
        throw new Error('E2E setup requires the exact empty disposable database.')
      }
    })
    if (mixedDocumentLoad) process.env.E2E_EXPECTED_DB_OID = String(ownedDatabaseOid)
  } finally {
    await client.end()
  }
}

export async function dropE2eDatabase() {
  assertSafeE2eDatabaseUrl(E2E_DATABASE_URL)
  // The runner calls this even if setup failed. Never remove a pre-existing DB.
  if (ownedDatabaseOid === undefined) return
  const client = new pg.Client({ connectionString: E2E_ADMIN_DATABASE_URL })
  await client.connect()
  try {
    const current = await client.query('select oid from pg_database where datname=$1', [E2E_DATABASE_NAME])
    if (current.rows.length && current.rows[0].oid !== ownedDatabaseOid) {
      throw new Error('E2E database was replaced externally. Refusing to delete it.')
    }
    if (current.rows.length) await client.query(`drop database ${E2E_DATABASE_NAME} with (force)`)
    if (mixedDocumentLoad && process.env.E2E_EXPECTED_DB_OID === String(ownedDatabaseOid)) delete process.env.E2E_EXPECTED_DB_OID
    ownedDatabaseOid = undefined
  } finally {
    await client.end()
  }
}

export async function withE2eDatabase<T>(run: (client: pg.Client) => Promise<T>) {
  assertSafeE2eDatabaseUrl(E2E_DATABASE_URL)
  const client = new pg.Client({ connectionString: E2E_DATABASE_URL })
  await client.connect()
  try {
    if (mixedDocumentLoad || process.env.E2E_DATABASE_PROFILE === 'audit-file-restore' || process.env.E2E_DATABASE_PROFILE?.startsWith('scale-')) {
      const identity = await client.query('select current_database() as name, oid from pg_database where datname=current_database()')
      const expectedOid = ownedDatabaseOid ?? Number(process.env.E2E_EXPECTED_DB_OID)
      if (identity.rows[0]?.name !== E2E_DATABASE_NAME || identity.rows[0].oid !== expectedOid) {
        throw new Error('Fixture connection does not match its isolated database')
      }
    }
    return await run(client)
  } finally {
    await client.end()
  }
}
