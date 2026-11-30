import { describe, expect, it } from 'vitest'
import { createEmptyWelderStampFilters, filterWelderStampRecords } from './welder-stamp-filters'
import { createEmptyWelderStampDraft } from './welder-stamp-registry'
import { groupWelderStampRecordsByStatus } from './welder-stamp-registry-summary'

function createRecord(id: number, validTo: string) {
  const record = createEmptyWelderStampDraft()
  return {
    ...record,
    id,
    naksStamp: `K${id}`,
    welderName: `Сварщик ${id}`,
    naksPermits: [{
      ...record.naksPermits[0],
      id: `permit-${id}`,
      weldType: 'РД',
      materialGroups: 'M01',
      diameterFrom: '1',
      thicknessFrom: '1',
      validFrom: '2026-01-01',
      validTo,
    }],
  }
}

describe('welder stamp registry summary', () => {
  it('separates active, expiring, expired, archived, suspended and incomplete records', () => {
    const active = createRecord(1, '2026-12-31')
    const soon = createRecord(2, '2026-08-30')
    const expired = createRecord(3, '2026-07-31')
    const archived = { ...createRecord(4, '2026-12-31'), archived: true, archivedAt: '2026-08-01' }
    const suspended = createRecord(5, '2026-12-31')
    const incomplete = { ...createRecord(6, '2026-12-31'), naksPermits: [] }
    const suspensions = [{ id: 1, naksStamp: 'K5', suspendedFrom: '2026-08-01', suspendedTo: '2026-08-31' }]

    const records = [active, soon, expired, archived, suspended, incomplete]
    const groups = groupWelderStampRecordsByStatus(records, { suspensions, today: '2026-08-24' })
    expect(groups).toEqual({ all: records, active: [active], soon: [soon], expired: [expired],
      archived: [archived], suspended: [suspended], incomplete: [incomplete] })
  })

  it('keeps inclusive 30-day and suspension boundaries, overlapping statuses and input order', () => {
    const first = createRecord(1, '2026-09-23'), last = createRecord(2, '2026-08-24')
    const later = createRecord(3, '2026-09-24')
    const incomplete = { ...createRecord(4, ''), naksPermits: [] }
    const archived = { ...incomplete, id: 5, archived: true }
    const records = [later, archived, last, incomplete, first]
    const groups = groupWelderStampRecordsByStatus(records, { today: '2026-08-24', suspensions: [
      { id: 1, naksStamp: 'k4', suspendedFrom: '2026-08-24', suspendedTo: '2026-08-24' },
      { id: 2, naksStamp: 'k3', suspendedFrom: '2026-08-01', suspendedTo: '2026-08-23' },
    ] })
    expect(groups).toEqual({ all: records, active: [later], soon: [last, first], expired: [],
      archived: [archived], incomplete: [incomplete], suspended: [incomplete] })
  })
})

it('allows separate permits to match search, diameter, thickness and validity', () => {
  const stamp = createRecord(1, '2026-09-30'), permit = stamp.naksPermits[0]
  stamp.naksPermits = [
    { ...permit, diameterFrom: '100', diameterTo: '110', thicknessFrom: '2', thicknessTo: '4' },
    { ...permit, id: 'other', diameterFrom: '20', diameterTo: '30', thicknessFrom: '8', thicknessTo: '10',
      validTo: '2026-12-31', note: 'особая отметка' },
  ]
  const filters = { ...createEmptyWelderStampFilters(), diameterFrom: '105', thicknessFrom: '9', validFrom: '2026-12-01' }
  expect(filterWelderStampRecords([stamp], 'особая отметка', filters)).toEqual([stamp])
  expect(filterWelderStampRecords([stamp], 'особая отметка', { ...filters, diameterFrom: '111' })).toEqual([])
})
