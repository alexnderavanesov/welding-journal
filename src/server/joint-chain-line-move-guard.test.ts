import { describe, expect, it } from 'vitest'

import type { WeldRow } from '@/lib/dispatcher-types'
import { DEFAULT_SYSTEM_INDEX_SETTINGS } from '@/lib/system-index-settings'
import {
  getJointChainIdentityChangeBlockReason,
  normalizeWeldChainLineMovePlan,
} from '@/server/joint-chain-line-move-guard'

describe('normalizeWeldChainLineMovePlan', () => {
  it('keeps the assigned-line direction and exact specialist confirmation for every chain member', () => {
    const plan = { expectedRowIds: [1], expectedVersions: [{ id: 1, version: 'v1' }],
      decisions: [{ rowId: 1, disposition: 'movePrimaryToPreHeatTreatment', specialistTransferConfirmation: 'snapshot-token' }] }
    expect(normalizeWeldChainLineMovePlan(plan)).toEqual(plan)
  })
  it('accepts per-weld contextual correction without restoring the old general transfers', () => {
    const plan = {
      expectedRowIds: [1, 2], expectedVersions: [{ id: 1, version: '101' }, { id: 2, version: '102' }],
      decisions: [{ rowId: 1, disposition: 'keepPrimary' }, { rowId: 2, disposition: 'movePreHeatTreatmentToPrimary' }],
    }
    expect(normalizeWeldChainLineMovePlan(plan)).toEqual(plan)
  })
  it.each(['promoteBeforeHeatTreatment', 'movePrimaryToBeforeHeatTreatment'])('rejects obsolete stage change %s even in a valid chain plan', disposition => {
    expect(normalizeWeldChainLineMovePlan({
      expectedRowIds: [1], expectedVersions: [{ id: 1, version: '101' }],
      decisions: [{ rowId: 1, disposition }],
    })).toBeNull()
  })
  it('normalizes a bounded plan received from the client', () => {
    expect(normalizeWeldChainLineMovePlan({
      expectedRowIds: ['1', 2],
      expectedVersions: [{ id: '1', version: '101' }, { id: 2, version: '102' }],
      decisions: [{ rowId: '2', disposition: 'keepPrimary' }],
    })).toEqual({
      expectedRowIds: [1, 2],
      expectedVersions: [{ id: 1, version: '101' }, { id: 2, version: '102' }],
      decisions: [{ rowId: 2, disposition: 'keepPrimary' }],
    })
  })

  it.each([
    null,
    {},
    { expectedRowIds: [], decisions: [] },
    { expectedRowIds: [1, 1], decisions: [] },
    { expectedRowIds: [1], expectedVersions: [], decisions: [] },
    { expectedRowIds: [1], expectedVersions: [{ id: 2, version: '101' }], decisions: [] },
    { expectedRowIds: [1], expectedVersions: [{ id: 1, version: '' }], decisions: [] },
    { expectedRowIds: [1], decisions: [{ rowId: 2, disposition: 'deletePrimary' }] },
    { expectedRowIds: [1], expectedVersions: [{ id: 1, version: '101' }], decisions: [{ rowId: 1, disposition: 'deletePrimary' }] },
    { expectedRowIds: [1], decisions: [{ rowId: 1, disposition: 'unknown' }] },
    { expectedRowIds: Array.from({ length: 1_001 }, (_, index) => index + 1), decisions: [] },
  ])('rejects a malformed or unbounded plan', (value) => {
    expect(normalizeWeldChainLineMovePlan(value)).toBeNull()
  })
})

describe('getJointChainIdentityChangeBlockReason', () => {
  const first = row({ id: 11, joint: 'S1', weldDate: '2026-09-11' })
  const second = row({ id: 12, joint: 'S1', weldDate: '2026-09-10' })
  const check = (draft: WeldRow, scope: WeldRow[], destination = scope) =>
    getJointChainIdentityChangeBlockReason(draft, second, scope, DEFAULT_SYSTEM_INDEX_SETTINGS, destination)
  it('lets either independent official S1 be corrected without adopting a destination chain', () => {
    const pair = [first, second]
    expect(check({ ...second, joint: 'S1/1' }, pair)).toBe('')
    expect(check({ ...second, line: 'L2' }, pair)).toBe('')
    for (const joint of ['S1R1', 'S1W1', 'S1Y1']) {
      expect(check({ ...second, line: 'L2' }, pair, [row({ id: 13, joint, line: 'L2' })])).toMatch(/уже есть история цепочки S1/)
    }
  })

  it('refuses to infer a parent by date or ID when namesakes share history; other card edits stay available', () => {
    for (const extra of [row({ id: 13, joint: 'S1R1' }), row({ id: 13, joint: 'S1', officiality: 'неофициальный' }),
      { ...first, pstoExceptionBasis: 'Решение специалиста' }]) {
      const scope = [extra, second, first]
      expect(check({ ...second, line: 'L2' }, scope)).toMatch(/несколько официальных базовых стыков S1/)
      expect(check({ ...second, joint: 'S1/1' }, scope)).toMatch(/несколько официальных базовых стыков S1/)
      expect(check({ ...second, isometry: 'И-42' }, scope)).toBe('')
    }
  })

  it('allows an ordinary line change for a standalone joint', () => {
    const source = row({ id: 1, joint: 'S1' })
    expect(getJointChainIdentityChangeBlockReason(
      { ...source, line: 'L2' },
      source,
      [source],
      DEFAULT_SYSTEM_INDEX_SETTINGS,
    )).toBe('')
  })

  it('blocks moving a base separately from its R/W/Y descendants', () => {
    const source = row({ id: 1, joint: 'S1' })
    const child = row({ id: 2, joint: 'S1Y1' })
    expect(getJointChainIdentityChangeBlockReason(
      { ...source, line: 'L2' },
      source,
      [source, child],
      DEFAULT_SYSTEM_INDEX_SETTINGS,
    )).toMatch(/карточку базового стыка S1.*все R\/W\/Y-стыки/)
  })

  it('distinguishes actual line identities when they differ only by an internal space', () => {
    const source = row({ id: 11, line: 'A B', joint: 'S1' })
    const child = row({ id: 12, line: 'A B', joint: 'S1W1' })
    expect(getJointChainIdentityChangeBlockReason({ ...child, line: 'AB' }, child, [source, child], DEFAULT_SYSTEM_INDEX_SETTINGS))
      .toMatch(/карточку базового стыка S1/)
  })

  it('blocks an orphaned child even when the other chain rows are missing', () => {
    const child = row({ id: 2, joint: 'S1Y1' })
    expect(getJointChainIdentityChangeBlockReason(
      { ...child, line: 'L2' },
      child,
      [child],
      DEFAULT_SYSTEM_INDEX_SETTINGS,
    )).toMatch(/цепочки S1.*базового стыка S1/)
  })

  it('keeps project, subtitle and joint-number edits blocked for a chain', () => {
    const source = row({ id: 1, joint: 'S1' })
    const child = row({ id: 2, joint: 'S1R1' })
    expect(getJointChainIdentityChangeBlockReason(
      { ...source, projectTitle: 'Другой проект' },
      source,
      [source, child],
      DEFAULT_SYSTEM_INDEX_SETTINGS,
    )).toMatch(/нельзя отдельно изменять проект, шифр или номер/)
  })
})

function row(values: Partial<WeldRow>): WeldRow {
  return {
    id: 1,
    projectTitle: 'Проект',
    subtitleCode: 'Шифр',
    line: 'L1',
    joint: 'S1',
    ...values,
  } as WeldRow
}
