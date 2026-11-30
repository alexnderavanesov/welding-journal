import { describe, expect, it } from 'vitest'

import type { WeldRow } from '@/lib/dispatcher-types'
import { buildWelderStatisticsSummary, createWelderStatisticsAccumulator } from '@/lib/welder-statistics-summary'
import type { WelderStampRecord } from '@/lib/welder-stamp-types'

describe('buildWelderStatisticsSummary', () => {
  it('combines aliases, shared stamp pairs and daily drilldowns across disjoint batches', () => {
    const registry = [welderStamp({ naksStamp: 'A111', internalStamp: 'OLD-A', welderName: 'Иванов' })]
    const rows: WeldRow[] = [
      { id: 90, joint: 'F2', weldDate: '2026-07-01', wdi: '6', stamp1KFact: 'OLD-A', stamp1ZFact: 'a111',
        hasVik: 'да', vikResult: 'годен', materialGroup: 'M01' },
      { id: 10, joint: 'S2', weldDate: '2026-07-01', wdi: '4', stamp1KFact: 'old-a', stamp1ZFact: 'beta',
        hasRk: 'да', rkResult: 'ремонт', materialGroup: 'M05' },
      { id: 14, joint: 'S3', weldDate: '2026-07-02', wdi: '2', stamp1KFact: 'BETA',
        hasVik: 'да', vikRequest: 'ВИК', materialGroup: 'M01' },
      { id: 8, joint: 'S2', stamp1KFact: 'OLD-A', wdi: '9' },
      { id: 9, joint: 'S2', weldDate: '2026-06-30', stamp1KFact: 'OLD-A', wdi: '9', officiality: 'неофициальный',
        hasRk: 'да', rkResult: 'вырез' },
    ]
    for (const unit of ['joints', 'wdi'] as const) {
      const first = unit === 'joints' ? 1 : 6, half = unit === 'joints' ? 0.5 : 2, third = unit === 'joints' ? 1 : 2
      const accumulator = createWelderStatisticsAccumulator(registry, '2026-07-01', '2026-07-02', unit)
      accumulator.add(rows.slice(0, 1))
      accumulator.add([])
      accumulator.add(rows.slice(1))
      const summary = accumulator.finish()
      expect(summary).toEqual(buildWelderStatisticsSummary(rows, registry, '2026-07-01', '2026-07-02', unit))
      expect(summary).toMatchObject({ totalWelders: 2, total: first + 2 * half + third, good: first, rejected: 2 * half,
        waitingControl: third, fGood: first, sRejected: 2 * half })
      expect(summary.rows.find(row => row.stamp === 'A111')).toMatchObject({
        welderName: 'Иванов', searchStamps: ['A111', 'OLD-A'], total: first + half,
        goodRowIds: [90], rejectedRowIds: [10], rowIds: [10, 90], defectPercent: 100 * (half / (first + half)),
        daily: [{ date: '2026-07-01', total: first + half, joints: 2, rowIds: [10, 90] }],
        materialGroups: [{ key: 'M01', good: first }, { key: 'M05', rejected: half }],
      })
      expect(summary.rows.find(row => row.stamp === 'beta')).toMatchObject({
        searchStamps: ['beta'], rowIds: [10, 14], waitingControlRowIds: [14], rejectedRowIds: [10],
        daily: [{ date: '2026-07-01', total: half, rowIds: [10] }, { date: '2026-07-02', total: third, rowIds: [14] }],
      })
    }
  })

  it('uses one factual identity across rows and pairs regardless of stamp case', () => {
    const rows = [
      { id: 1, stamp1KFact: ' abc ' },
      { id: 2, stamp1KFact: 'ABC', stamp1ZFact: 'OTHER' },
      { id: 3, stamp1KFact: 'AbC', stamp1ZFact: 'abc' },
    ].map(row => ({ ...row, weldDate: '2026-07-01', wdi: '3', hasVik: 'да', vikResult: 'годен' })) as WeldRow[]

    for (const [unit, factor] of [['joints', 1], ['wdi', 3]] as const) {
      const summary = buildWelderStatisticsSummary(rows, [], '', '', unit)
      expect(summary.totalWelders).toBe(2)
      expect(summary.total).toBe(3 * factor)
      expect(summary.rows.find(row => row.stamp === 'abc')).toMatchObject({
        total: 2.5 * factor, good: 2.5 * factor, rowIds: [1, 2, 3],
        daily: [{ total: 2.5 * factor, joints: 3, rowIds: [1, 2, 3] }],
      })
      expect(summary.rows.find(row => row.stamp === 'OTHER')?.total).toBe(0.5 * factor)
    }
  })
  it('splits historical WDI equally between two distinct factual stamps', () => {
    const rows = [
      {
        id: 1,
        weldDate: '2026-07-01',
        wdi: '10',
        stamp1KFact: 'ROOT',
        stamp1ZFact: 'FILL',

        hasVik: 'да',
        vikResult: 'годен',
      },
    ] as WeldRow[]

    const summary = buildWelderStatisticsSummary(rows, [], '2026-07-01', '2026-07-31', 'wdi')

    expect(summary.rows.find((row) => row.stamp === 'ROOT')?.total).toBe(5)
    expect(summary.rows.find((row) => row.stamp === 'FILL')?.total).toBe(5)
    expect(summary.good).toBe(10)
  })

  it('preserves total rejected WDI and defect denominator with two welders', () => {
    const rows = [
      {
        id: 1,
        weldDate: '2026-07-01',
        wdi: '10',
        stamp1KFact: 'A111',
        stamp1ZFact: 'B222',

        hasRk: 'да',
        rkResult: 'вырез',
      },
    ] as WeldRow[]

    const summary = buildWelderStatisticsSummary(rows, [], '2026-07-01', '2026-07-31', 'wdi')

    expect(summary.rows.find((row) => row.stamp === 'A111')?.total).toBe(5)
    expect(summary.rows.find((row) => row.stamp === 'B222')?.total).toBe(5)
    expect(summary.rejected).toBe(10)
    expect(summary.defectPercent).toBe(100)
  })

  it('uses NAKS stamp when a fact internal stamp belongs to a registry record with NAKS', () => {
    const rows = [
      {
        id: 1,
        weldDate: '2026-07-01',
        stamp1KFact: '1111',
        stamp1ZFact: '1111',

        hasVik: 'да',
        vikRequest: 'Заявка-001',
      },
    ] as WeldRow[]
    const welderStamps = [welderStamp({ naksStamp: 'ABC1', internalStamp: '1111', welderName: 'Иванов И.И.' })]

    const summary = buildWelderStatisticsSummary(rows, welderStamps, '2026-07-01', '2026-07-31', 'joints')

    expect(summary.rows).toHaveLength(1)
    expect(summary.rows[0]).toMatchObject({
      stamp: 'ABC1',
      welderName: 'Иванов И.И.',
      searchStamps: ['1111', 'ABC1'],
      total: 1,
      waitingControl: 1,
    })
  })

  it('uses internal stamp when the registry record has no NAKS stamp', () => {
    const rows = [
      {
        id: 1,
        weldDate: '2026-07-01',
        stamp1KFact: '7777',
        stamp1ZFact: '7777',

        hasVik: 'да',
      },
    ] as WeldRow[]
    const welderStamps = [welderStamp({ naksStamp: '', internalStamp: '7777' })]

    const summary = buildWelderStatisticsSummary(rows, welderStamps, '2026-07-01', '2026-07-31', 'joints')

    expect(summary.rows[0]).toMatchObject({
      stamp: '7777',
      total: 1,
      waitingRequest: 1,
    })
  })

  it('prefers exact NAKS stamp over another welder internal stamp alias', () => {
    const rows = [
      {
        id: 1,
        weldDate: '2026-07-01',
        stamp1KFact: 'ARCH',
        stamp1ZFact: 'ARCH',

        hasVik: 'да',
      },
    ] as WeldRow[]
    const welderStamps = [
      welderStamp({ naksStamp: 'ABC1', internalStamp: 'ARCH', welderName: 'Петров Владислав' }),
      welderStamp({ naksStamp: 'ARCH', internalStamp: '', welderName: 'Иванов Иван' }),
    ]

    const summary = buildWelderStatisticsSummary(rows, welderStamps, '2026-07-01', '2026-07-31', 'joints')

    expect(summary.rows[0]).toMatchObject({
      stamp: 'ARCH',
      welderName: 'Иванов Иван',
      total: 1,
    })
  })

  it('tracks F/S totals and can filter welders by joint type', () => {
    const rows = [
      {
        id: 1,
        joint: 'S1',
        weldDate: '2026-07-01',
        stamp1KFact: 'ABC1',
        stamp1ZFact: 'ABC1',

        hasVik: 'да',
        vikResult: 'годен',
      },
      {
        id: 2,
        joint: 'F2W1',
        weldDate: '2026-07-02',
        stamp1KFact: 'ABC1',
        stamp1ZFact: 'ABC1',

        hasRk: 'да',
        rkResult: 'вырез',
      },
    ] as WeldRow[]

    const all = buildWelderStatisticsSummary(rows, [], '2026-07-01', '2026-07-31', 'joints')
    const onlyF = buildWelderStatisticsSummary(rows, [], '2026-07-01', '2026-07-31', 'joints', 'f')
    const onlyS = buildWelderStatisticsSummary(rows, [], '2026-07-01', '2026-07-31', 'joints', 's')

    expect(all.rows[0]).toMatchObject({ stamp: 'ABC1', total: 2, fTotal: 1, sTotal: 1, good: 1, rejected: 1 })
    expect(onlyF.rows[0]).toMatchObject({ stamp: 'ABC1', total: 1, fTotal: 1, sTotal: 0, rejected: 1 })
    expect(onlyS.rows[0]).toMatchObject({ stamp: 'ABC1', total: 1, fTotal: 0, sTotal: 1, good: 1 })
  })

  it('builds expandable details by day and material group for fact stamps', () => {
    const rows = [
      {
        id: 1,
        joint: 'S1',
        weldDate: '2026-07-01',
        materialGroup: 'M01',
        stamp1KFact: 'ABC1',
        stamp1ZFact: 'ABC1',

        hasVik: 'да',
        vikResult: 'годен',
      },
      {
        id: 2,
        joint: 'S2',
        weldDate: '2026-07-02',
        materialGroup: 'M05',
        stamp1KFact: 'ABC1',
        stamp1ZFact: 'ABC1',

        hasRk: 'да',
        rkResult: 'ремонт',
      },
    ] as WeldRow[]

    const summary = buildWelderStatisticsSummary(rows, [], '2026-07-01', '2026-07-31', 'joints')
    const row = summary.rows.find((item) => item.stamp === 'ABC1')

    expect(row?.daily).toEqual([
      { date: '2026-07-01', total: 1, joints: 1, rowIds: [1] },
      { date: '2026-07-02', total: 1, joints: 1, rowIds: [2] },
    ])
    expect(row).toMatchObject({
      rowIds: [1, 2],
      goodRowIds: [1],
      rejectedRowIds: [2],
      waitingRequestRowIds: [],
      waitingControlRowIds: [],
    })
    expect(row?.materialGroups).toEqual([
      { key: 'M01', total: 1, good: 1, waitingRequest: 0, waitingControl: 0, rejected: 0 },
      { key: 'M05', total: 1, good: 0, waitingRequest: 0, waitingControl: 0, rejected: 1 },
    ])
  })
})

function welderStamp(value: Partial<WelderStampRecord>): WelderStampRecord {
  return {
    id: 1,
    naksStamp: '',
    welderName: '',
    internalStamp: '',
    weldType: 'РАД',
    materialGroups: '',
    diameterFrom: '1',
    diameterTo: '1000',
    thicknessFrom: '',
    thicknessTo: '',
    validFrom: '2026-01-01',
    validTo: '2026-12-31',
    naksPermits: [],
    dlsPermits: [],
    archived: false,
    ...value,
  }
}
