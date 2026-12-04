// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import type { Pool } from 'pg'

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks() })

it('handles idle pool errors and logs only the event and a recognised code', async () => {
  vi.stubEnv('WELDING_ENV_LOADED', '1')
  vi.stubEnv('DATABASE_URL', 'postgres://127.0.0.1:1/pool_error_logging_e2e')
  const { requireDb, closeDatabase } = await import('./index')
  const pool = (requireDb() as ReturnType<typeof requireDb> & { $client: Pool }).$client
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const client = { connectionParameters: { password: 'synthetic-private-value' } }
  try {
    for (const code of ['57P01', 'ECONNRESET', 'synthetic-private-value']) {
      // pg-pool both attaches the client to the error and passes it as a second argument.
      pool.emit('error', Object.assign(new Error('private database details'), { code, client }), client)
    }
    expect(log.mock.calls).toEqual([
      [JSON.stringify({ event: 'database-pool-idle-error', code: '57P01' })],
      [JSON.stringify({ event: 'database-pool-idle-error', code: 'ECONNRESET' })],
      [JSON.stringify({ event: 'database-pool-idle-error' })],
    ])
  } finally {
    await closeDatabase()
  }
})
