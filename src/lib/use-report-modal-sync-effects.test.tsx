import { useState } from 'react'
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { WeldRow } from '@/lib/dispatcher-types'
import { createDefaultLnkResultDraft, createDefaultPstoResultDraft } from '@/lib/report-draft-state'
import { useLnkReportModalSyncEffects } from '@/lib/use-lnk-report-modal-sync-effects'
import { usePstoReportModalSyncEffects } from '@/lib/use-psto-report-modal-sync-effects'
import { DEFAULT_CONTROL_PROCESS_SETTINGS } from '@/lib/control-process-settings'

describe('report modal context loading', () => {
  it('keeps PSTO result selection when the candidate search does not match it', () => {
    const row = { preHeatTreatmentMode: 'allPsto' as const, id: 8, joint: 'F8', pstoRequired: 'да', pstoRequest: 'R', pstoRequestDate: '2026-09-01', pstoResult: 'ожидает ПСТО' } as WeldRow
    const { result } = renderHook(() => {
      const [draft, setDraft] = useState(() => ({ ...createDefaultPstoResultDraft(), rowIds: new Set([8]), search: 'other joint', requestName: 'R', requestDate: '2026-09-01' }))
      usePstoReportModalSyncEffects({
        availablePstoRequestRows: [], heatTreatmentRows: [row], isPstoRowsContextReady: true,
        isPstoRequestModalOpen: false, isPstoResultModalOpen: true,
        pstoResultRequestOptions: [],
        setPstoResultDraft: setDraft,
        setSelectedHeatTreatmentIds: () => undefined,
      })
      return draft
    })
    expect([...result.current.rowIds]).toEqual([8])
    expect(result.current.requestName).toBe('R')
  })
  it('does not loop when an open LNK result receives equivalent context arrays', () => {
    const { result } = renderHook(() => {
      const [draft, setDraft] = useState(() => createDefaultLnkResultDraft())
      useLnkReportModalSyncEffects({
        controlProcessSettings: DEFAULT_CONTROL_PROCESS_SETTINGS,
        availableLnkRequestRows: [],
        isLnkRowsContextReady: true,
        isLnkRequestModalOpen: false,
        isLnkResultManagerOpen: false,
        isLnkResultModalOpen: true,

        lnkRows: [{ id: 7 }] as WeldRow[],
        managedLnkResultMethodKey: '',
        managedLnkResultMethods: [],
        setLnkResultDraft: setDraft,
        setManagedLnkResultMethodKey: () => undefined,
        setSelectedLnkIds: () => undefined,
      })
      return draft
    })

    expect(result.current.rowIds.size).toBe(0)
  })

  it('does not loop when an open PSTO result receives equivalent context arrays', () => {
    const { result } = renderHook(() => {
      const [draft, setDraft] = useState(() => createDefaultPstoResultDraft())
      usePstoReportModalSyncEffects({
        availablePstoRequestRows: [],
        heatTreatmentRows: [{ id: 8 }] as WeldRow[],
        isPstoRowsContextReady: true,
        isPstoRequestModalOpen: false,
        isPstoResultModalOpen: true,
        pstoResultRequestOptions: [],
        setPstoResultDraft: setDraft,
        setSelectedHeatTreatmentIds: () => undefined,
      })
      return draft
    })

    expect(result.current.rowIds.size).toBe(0)
  })

  it('keeps an LNK row selected until the fresh report context is ready', () => {
    const setSelectedLnkIds = vi.fn()
    const { rerender } = renderHook(
      ({ ready, rows }) => useLnkReportModalSyncEffects({
        controlProcessSettings: DEFAULT_CONTROL_PROCESS_SETTINGS,
        availableLnkRequestRows: rows,
        isLnkRowsContextReady: ready,
        isLnkRequestModalOpen: true,
        isLnkResultManagerOpen: false,
        isLnkResultModalOpen: false,

        lnkRows: rows,
        managedLnkResultMethodKey: '',
        managedLnkResultMethods: [],
        setLnkResultDraft: vi.fn(),
        setManagedLnkResultMethodKey: vi.fn(),
        setSelectedLnkIds,
      }),
      { initialProps: { ready: false, rows: [] as WeldRow[] } },
    )

    expect(setSelectedLnkIds).not.toHaveBeenCalled()

    act(() => rerender({ ready: true, rows: [{ id: 7 }] as WeldRow[] }))
    const updater = setSelectedLnkIds.mock.calls.at(-1)?.[0] as (current: Set<number>) => Set<number>
    expect([...updater(new Set([7]))]).toEqual([7])
  })

  it('keeps a PSTO row selected until the fresh report context is ready', () => {
    const setSelectedHeatTreatmentIds = vi.fn()
    const { rerender } = renderHook(
      ({ ready, rows }) => usePstoReportModalSyncEffects({
        availablePstoRequestRows: rows,
        heatTreatmentRows: rows,
        isPstoRowsContextReady: ready,
        isPstoRequestModalOpen: true,
        isPstoResultModalOpen: false,
        pstoResultRequestOptions: [],
        setPstoResultDraft: vi.fn(),
        setSelectedHeatTreatmentIds,
      }),
      { initialProps: { ready: false, rows: [] as WeldRow[] } },
    )

    expect(setSelectedHeatTreatmentIds).not.toHaveBeenCalled()

    act(() => rerender({ ready: true, rows: [{ id: 8 }] as WeldRow[] }))
    const updater = setSelectedHeatTreatmentIds.mock.calls.at(-1)?.[0] as (current: Set<number>) => Set<number>
    expect([...updater(new Set([8]))]).toEqual([8])
  })
})
