import journal from '../../drizzle/meta/_journal.json' with { type: 'json' }

// A data release is explicit maintenance, never a side effect of opening a page.
// A future, different data transition requires a new release key/version.
export const DATA_RELEASE_KEY = 'maintenance:release:line-program:v1'
export const LINE_PROGRAM_TRANSITION_KEY = 'maintenance:line-program:v1'
export const PRE_HEAT_SELECTED_TRANSITION_KEY = 'maintenance:pre-heat-treatment:selected:v1'
export const SYSTEM_DOCUMENT_IDENTITY_TRANSITION_KEY = 'maintenance:system-document-identities:v1'
export const REQUIRED_SCHEMA_TIME = journal.entries.at(-1)!.when
// Written only after the migration runner verifies Drizzle metadata. Runtime
// credentials need access to app_settings, not to the administrator's schema.
export const DATA_RELEASE_VALUE = JSON.stringify({ status: 'complete', schemaTime: REQUIRED_SCHEMA_TIME })

// The first writer of DATA_RELEASE_KEY shipped with schema 0043. Unknown or
// newer markers cannot authorize reapplying a legacy conversion.
export function getPreparedReleaseMigration(value: string) {
  try {
    const marker = JSON.parse(value)
    if (marker?.status === 'complete') {
      const migration = journal.entries.find(entry => entry.when === marker.schemaTime)
      if (migration && migration.idx >= 43) return migration.idx
    }
  } catch { /* Report the same operator error for all unsupported markers. */ }
  throw new Error('Неизвестный маркер подготовленного выпуска. Проверьте версию базы перед повторной подготовкой.')
}

export function isCompletedTransition(value: string | null | undefined) {
  try { return JSON.parse(value ?? '').status === 'complete' } catch { return false }
}
