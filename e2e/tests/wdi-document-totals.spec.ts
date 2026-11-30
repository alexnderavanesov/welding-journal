import { expect, test } from '@playwright/test'
import { drizzle } from 'drizzle-orm/node-postgres'
import { assertSafeE2eDatabaseUrl, E2E_DATABASE_NAME, withE2eDatabase } from '../database'

test('manual WDI reconciles shared, unrelated and empty documents and leaves correct records untouched', async () => {
  await withE2eDatabase(async client => {
    assertSafeE2eDatabaseUrl(process.env.DATABASE_URL ?? '')
    expect((await client.query('select current_database() as name')).rows[0].name).toBe(E2E_DATABASE_NAME)
    const { reconcileDocumentWdiTotals } = await import('../../src/server/wdi-recalculation')
    await client.query('begin')
    try {
      // The global operation sees only these session-local fixture tables.
      await client.query(`
        create temporary table weld_joints(id integer primary key, wdi numeric) on commit drop;
        create temporary table generated_documents(id integer primary key, wdi_total numeric, updated_at timestamptz) on commit drop;
        create temporary table generated_document_weld_joints(document_id integer, weld_joint_id integer) on commit drop;
        insert into weld_joints values (7, 10.125), (8, 2.500), (9, null);
        insert into generated_documents values (1, 0, null), (2, 700, null), (3, null, null), (4, 2.500, null), (5, null, null);
        insert into generated_document_weld_joints values (1, 7), (1, 8), (2, 8), (4, 8), (5, 9);
      `)
      const tx = drizzle(client)
      await reconcileDocumentWdiTotals(tx)
      const saved = await client.query('select wdi_total::float8 as total, updated_at is not null as changed from generated_documents order by id')
      expect(saved.rows.map(row => [row.total, row.changed])).toEqual([
        [12.625, true], [2.5, true], [0, true], [2.5, false], [0, true],
      ])

      await client.query('update generated_documents set updated_at = null')
      await reconcileDocumentWdiTotals(tx)
      expect((await client.query('select id from generated_documents where updated_at is not null')).rows).toEqual([])

      await client.query('update generated_documents set wdi_total = null')
      await reconcileDocumentWdiTotals(tx)
      const allChanged = await client.query('select wdi_total::float8 as total from generated_documents where updated_at is not null order by id')
      expect(allChanged.rows.map(row => row.total)).toEqual([12.625, 2.5, 0, 2.5, 0])
    } finally {
      await client.query('rollback')
    }
  })
})
