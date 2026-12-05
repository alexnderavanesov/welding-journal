import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { assertAppSettingVersion, legacyDlsSettingChangeAffectsDispatcher } from '@/server/app-settings'

describe('app setting concurrency', () => {
  it('checks data-list changes and current usage under the validation lock before a direct settings write', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/server/app-settings.ts'), 'utf8')
    const normalization = source.indexOf('prepareAppSettingValue(await prepareDataListSettingsChangeInTransaction(')
    expect(normalization).toBeGreaterThan(source.indexOf("await lockWeldValidationSettings(tx, 'exclusive')"))
    expect(normalization).toBeGreaterThan(source.indexOf('assertAppSettingVersion(current?.updatedAt.toISOString() ?? null, expectedUpdatedAt)'))
    expect(normalization).toBeLessThan(source.indexOf('.insert(appSettings)'))
  })
  it('checks immutable index letters under the validation lock and before writing the setting', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/server/app-settings.ts'), 'utf8')
    const guard = source.indexOf('await prepareSystemIndexSettingsChange(tx,')
    expect(guard).toBeGreaterThan(source.indexOf("await lockWeldValidationSettings(tx, 'exclusive')"))
    expect(guard).toBeLessThan(source.indexOf('.insert(appSettings)'))
  })
  it('accepts the revision that was loaded by the editor', () => {
    expect(() => assertAppSettingVersion('current', 'current')).not.toThrow()
    expect(() => assertAppSettingVersion(null, null)).not.toThrow()
  })

  it('rejects stale and missing revisions', () => {
    expect(() => assertAppSettingVersion('current', 'stale')).toThrow(/изменена другим пользователем/i)
    expect(() => assertAppSettingVersion('current', undefined)).toThrow(/изменена другим пользователем/i)
    expect(() => assertAppSettingVersion(null, undefined)).toThrow(/изменена другим пользователем/i)
  })
})

describe('legacy DLS dispatcher invalidation', () => {
  it.each([undefined, null, {}, { officialDls: 'false' }, { officialDls: null }])('invalidates an effective fallback change with legacy %j', saveCheck => {
    expect(legacyDlsSettingChangeAffectsDispatcher(undefined, { requireDlsForOfficialStamps: true }, saveCheck)).toBe(true)
    expect(legacyDlsSettingChangeAffectsDispatcher({ requireDlsForOfficialStamps: true }, {}, saveCheck)).toBe(true)
  })
  it.each([false, true])('preserves an explicit officialDls=%s and ignores unrelated changes', officialDls => {
    expect(legacyDlsSettingChangeAffectsDispatcher({}, { requireDlsForOfficialStamps: true }, { officialDls })).toBe(false)
    expect(legacyDlsSettingChangeAffectsDispatcher({ requireDlsForOfficialStamps: true, wdi: 1 },
      { requireDlsForOfficialStamps: true, wdi: 2 }, {})).toBe(false)
  })
})
