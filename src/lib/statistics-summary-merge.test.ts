import { describe, expect, it } from 'vitest'
import type { WeldRow } from '@/lib/dispatcher-types'
import {
  buildStatisticsSummary,
  createStatisticsFinalStatusReader,
  type StatisticsControlDynamicsScaleSetting,
} from '@/lib/statistics-summary'
import { createStatisticsSummaryAccumulator } from '@/lib/statistics-summary-merge'

const rows: WeldRow[] = [
  { id: 81, joint: 'S1', weldDate: '2025-12-31', wdi: '2,5', hasVik: 'да', hasRk: 'да',
    vikRequest: 'ВИК', vikRequestDate: '2025-12-31', vikConclusionDate: '2026-01-01', vikResult: 'годен',
    rkRequest: 'РК', rkRequestDate: '2026-01-01', rkResult: 'вырез', rkConclusionDate: '2026-01-02',
    pstoRequired: 'да', pstoRequest: 'ПСТО', pstoRequestDate: '2026-01-01', pstoDate: '2026-01-02',
    pstoResult: 'проведено', tvmtRequest: 'ТВМТ', tvmtRequestDate: '2026-01-02',
    tvmtConclusionDate: '2026-01-02', tvmtResult: 'не годен' },
  { id: 45, joint: 'S3', weldDate: '2026-01-02', wdi: '0', hasRk: 'да',
    rkRequest: 'РК', rkRequestDate: '2026-01-01', rkResult: 'ремонт', rkConclusionDate: '2026-01-02' },
  { id: 2, joint: 'S2', weldDate: '2026-01-01', wdi: '0.25', hasVik: 'да', hasRk: 'да',
    vikRequest: 'ВИК', vikRequestDate: '2026-01-01', vikConclusionDate: '2026-07-01', vikResult: 'годен',
    pstoRequired: 'да', pstoResult: 'проведено', pstoDate: '2026-01-01',
    tvmtConclusionDate: '2026-01-02', tvmtResult: 'годен' },
  { id: 21, joint: 'S4R', weldDate: '2026-01-02', wdi: '0.5', hasVik: 'да', vikResult: 'годен' },
  { id: 9, joint: 'S5', weldDate: '', wdi: '3.5', hasPvk: 'да' },
]

describe('accumulated statistics for disjoint batches', () => {
  const scales: StatisticsControlDynamicsScaleSetting[] = ['auto', 'day', 'week', 'month', 'quarter', 'year']
  for (const unit of ['joints', 'wdi'] as const) {
    for (const [from, to] of [['', ''], ['2026-01-01', '2026-01-02'], ['2024-01-01', ''], ['', '2026-07-01']]) {
      it(`matches every method, drilldown and period bucket for ${unit} over [${from},${to}]`, () => {
        const readStatus = createStatisticsFinalStatusReader(rows)
        const accumulator = createStatisticsSummaryAccumulator()
        for (const batch of [[rows[2], rows[4]], [], [rows[0], rows[1], rows[3]]]) {
          const part = buildStatisticsSummary(batch, from, to, unit, undefined, 'day', rows, readStatus)
          accumulator.add(part)
        }
        for (const scale of scales) {
          const expected = buildStatisticsSummary(rows, from, to, unit, undefined, scale, rows, readStatus)
          expect(accumulator.finish(from, to, scale)).toEqual({ ...expected, periodRows: [] })
        }
      })
    }
  }
  it('uses explicit dates even when no batch has any events or rows', () => {
    const from = '2020-01-01', to = '2026-12-31'
    const empty = createStatisticsSummaryAccumulator().finish(from, to, 'auto')
    expect(empty.controlDynamicsScale).toBe('quarter')
    expect(empty).toEqual(buildStatisticsSummary([], from, to, 'joints', undefined, 'auto'))
  })
})
