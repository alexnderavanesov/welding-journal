import { withE2eDatabase } from './database'

// Refresh reconciles every eligible line, including preseeded lines outside the test project.
// Keep the original registry and its two cursors for subsequent scenarios on the same E2E database.
export function withLineJournalRegistry<T>(run: () => Promise<T>) {
  return withE2eDatabase(async db => {
    const keys = ['generated-document-next-number:weldingJournal', 'maintenance:line-welding-journals:updated-at']
    await db.query("create temporary table original_line_journals as select * from generated_documents where journal_project is not null")
    await db.query('create temporary table original_journal_settings as select * from app_settings where key=any($1::text[])', [keys])
    try {
      return await run()
    } finally {
      await db.query('begin')
      try {
        await db.query('select pg_advisory_xact_lock(hashtext($1))', [keys[0]])
        await db.query(`delete from generated_documents d where journal_project is not null
          and not exists(select 1 from original_line_journals s where s.id=d.id)`)
        await db.query(`update generated_documents d set
          (title,file_name,journal_project,journal_subtitle,journal_line,journal_options,period_from,period_to,row_count,wdi_total,updated_at)
          = (s.title,s.file_name,s.journal_project,s.journal_subtitle,s.journal_line,s.journal_options,s.period_from,s.period_to,s.row_count,s.wdi_total,s.updated_at)
          from original_line_journals s where s.id=d.id and s.updated_at<>d.updated_at`)
        await db.query('delete from app_settings where key=any($1::text[])', [keys])
        await db.query('insert into app_settings select * from original_journal_settings')
        await db.query('commit')
      } catch (error) {
        await db.query('rollback')
        throw error
      }
    }
  })
}
