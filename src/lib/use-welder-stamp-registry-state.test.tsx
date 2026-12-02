import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmActionProvider } from '@/lib/confirm-action-context'
import { useWelderStampRegistryState } from '@/lib/use-welder-stamp-registry-state'
import { createEmptyWelderStampDraft } from '@/lib/welder-stamp-registry'
import { createEmptyNaksPermit } from '@/lib/welder-stamp-permits'

const serverMocks = vi.hoisted(() => ({
  loadWelderStampRegistrySnapshot: vi.fn(),
  saveWelderStampRecords: vi.fn(),
  saveWelderStampSuspensionRecords: vi.fn(),
}))

vi.mock('@/server/welder-stamps', () => serverMocks)

function stampCard() {
  return { ...createEmptyWelderStampDraft(), id: 42, naksStamp: 'AUD2', naksPermits: [{
      ...createEmptyNaksPermit(), id: 'preserve', weldType: 'РАД', materialGroups: 'М01, М05',
      diameterFrom: '1', diameterTo: '500', thicknessFrom: '1', thicknessTo: '20',
      validFrom: '2026-01-01', validTo: '2026-12-31', note: 'Черновик',
  }] }
}

function renderRegistry() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const message = vi.fn()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}><ConfirmActionProvider>{children}</ConfirmActionProvider></QueryClientProvider>
  )
  const { result } = renderHook(() => useWelderStampRegistryState({ setMessage: message }), { wrapper })
  return { result, message, queryClient }
}

describe('useWelderStampRegistryState', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValue({
      stamps: [],
      suspensions: [],
      revision: 'empty',
    })
  })

  it('does not load the registry until the active section needs it', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>
        <ConfirmActionProvider>{children}</ConfirmActionProvider>
      </QueryClientProvider>
    )
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useWelderStampRegistryState({ enabled, setMessage: vi.fn() }),
      { initialProps: { enabled: false }, wrapper },
    )

    expect(serverMocks.loadWelderStampRegistrySnapshot).not.toHaveBeenCalled()

    rerender({ enabled: true })

    await waitFor(() => expect(serverMocks.loadWelderStampRegistrySnapshot).toHaveBeenCalledTimes(1))
  })

  it('keeps suspension dates until the server confirms and allows retry after rejection', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>
      <ConfirmActionProvider>{children}</ConfirmActionProvider></QueryClientProvider>
    const { result } = renderHook(() => useWelderStampRegistryState({ setMessage: vi.fn() }), { wrapper })
    await waitFor(() => expect(serverMocks.loadWelderStampRegistrySnapshot).toHaveBeenCalledOnce())
    const draft = { id: 0, naksStamp: 'AUD2', suspendedFrom: '2026-10-01', suspendedTo: '2026-10-15' }
    act(() => result.current.editWelderStampSuspensionRecord(draft))
    let rejectSave!: (reason: Error) => void
    serverMocks.saveWelderStampSuspensionRecords.mockImplementation(() => new Promise((_resolve, reject) => { rejectSave = reject }))
    let first: boolean | Promise<boolean>
    act(() => { first = result.current.saveWelderStampSuspensionRecord() })
    await waitFor(() => expect(serverMocks.saveWelderStampSuspensionRecords).toHaveBeenCalledOnce())
    expect(result.current.welderStampSuspensionDraft).toEqual(draft)
    await act(async () => { expect(await result.current.saveWelderStampSuspensionRecord()).toBe(false) })
    expect(serverMocks.saveWelderStampSuspensionRecords).toHaveBeenCalledOnce()
    await act(async () => { rejectSave(new Error('Конфликт версии')); expect(await first!).toBe(false) })
    expect(result.current.welderStampSuspensionDraft).toEqual(draft)
    expect(result.current.welderStampSuspensions).toEqual([])
    serverMocks.saveWelderStampSuspensionRecords.mockResolvedValue({ stamps: [], suspensions: [{ ...draft, id: 1 }], revision: 'saved' })
    await act(async () => { expect(await result.current.saveWelderStampSuspensionRecord()).toBe(true) })
    expect(result.current.welderStampSuspensionDraft.naksStamp).toBe('')
    expect(result.current.welderStampSuspensions).toEqual([{ ...draft, id: 1 }])
  })

  it.each([[true, false], [false, false], [true, true], [false, true]])('reconciles a lost suspension response only when fresh dates match (%s), retrying the read (%s)', async (matches, retryRead) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>
      <ConfirmActionProvider>{children}</ConfirmActionProvider></QueryClientProvider>
    const message = vi.fn()
    const { result } = renderHook(() => useWelderStampRegistryState({ setMessage: message }), { wrapper })
    await waitFor(() => expect(serverMocks.loadWelderStampRegistrySnapshot).toHaveBeenCalledOnce())
    const draft = { id: 0, naksStamp: 'AUD2', suspendedFrom: '2026-10-01', suspendedTo: '2026-10-15' }
    act(() => result.current.editWelderStampSuspensionRecord(draft))
    const saved = { ...draft, id: 1, suspendedTo: matches ? draft.suspendedTo : '2026-10-20' }
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValue({ stamps: [], suspensions: [saved], revision: 'confirmed' })
    if (retryRead) serverMocks.loadWelderStampRegistrySnapshot.mockRejectedValueOnce(new TypeError('Чтение прервано'))
    serverMocks.saveWelderStampSuspensionRecords.mockRejectedValue(new TypeError('Ответ потерян'))
    await act(async () => { expect(await result.current.saveWelderStampSuspensionRecord()).toBe(matches) })
    expect(serverMocks.saveWelderStampSuspensionRecords).toHaveBeenCalledOnce()
    expect(result.current.welderStampSuspensions).toEqual([saved])
    expect(result.current.welderStampSuspensionDraft).toEqual(matches ? { id: 0, naksStamp: '', suspendedFrom: '', suspendedTo: '' } : draft)
    if (matches) expect(message).toHaveBeenLastCalledWith(expect.stringContaining('подтверждено повторной проверкой'))
    else {
      await act(async () => { expect(await result.current.saveWelderStampSuspensionRecord()).toBe(false) })
      expect(serverMocks.saveWelderStampSuspensionRecords).toHaveBeenCalledOnce()
    }
  })

  it('keeps the draft after a failed save and coalesces repeated clicks until confirmation', async () => {
    const record = stampCard()
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValue({ stamps: [record], suspensions: [], revision: 'original' })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>
      <ConfirmActionProvider>{children}</ConfirmActionProvider></QueryClientProvider>
    const { result } = renderHook(() => useWelderStampRegistryState({ setMessage: vi.fn() }), { wrapper })
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(1))
    act(() => result.current.editWelderStampRecord(result.current.welderStamps[0]))
    let rejectSave!: (reason: Error) => void
    serverMocks.saveWelderStampRecords.mockImplementation(() => new Promise((_resolve, reject) => { rejectSave = reject }))
    let first: boolean | Promise<boolean>
    act(() => { first = result.current.saveWelderStampRecord() })
    await waitFor(() => expect(serverMocks.saveWelderStampRecords).toHaveBeenCalledOnce())
    expect(result.current.welderStampDraft.naksPermits[0].note).toBe('Черновик')
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    expect(serverMocks.saveWelderStampRecords).toHaveBeenCalledOnce()
    await act(async () => { rejectSave(new Error('Нет сети')); expect(await first!).toBe(false) })
    expect(result.current.welderStampDraft.naksPermits[0].materialGroups).toBe('М01, М05')
    expect(result.current.editingWelderStampId).toBe(42)
  })

  it('recognizes a newly stored internal stamp after losing the save response', async () => {
    const neighbor = stampCard()
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValueOnce({ stamps: [neighbor], suspensions: [], revision: 'start' })
    const { result } = renderRegistry()
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(1))
    act(() => result.current.updateWelderStampDraft('internalStamp', 'ВН-17'))
    serverMocks.saveWelderStampRecords.mockImplementationOnce(async ({ data }) => {
      serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValue({ stamps: data.records, suspensions: [], revision: 'saved' })
      throw new TypeError('Ответ потерян после записи')
    })
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(true) })
    expect(result.current.welderStampDraft.internalStamp).toBe('')
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    expect(serverMocks.saveWelderStampRecords).toHaveBeenCalledOnce()
    expect(result.current.welderStamps.filter(stamp => stamp.internalStamp === 'ВН-17')).toHaveLength(1)
  })

  it('keeps the draft and prevents a blind second insert when the new card was already changed', async () => {
    const neighbor = stampCard()
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValueOnce({ stamps: [neighbor], suspensions: [], revision: 'start' })
    const { result } = renderRegistry()
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(1))
    act(() => result.current.updateWelderStampDraft('internalStamp', 'ВН-17'))
    serverMocks.saveWelderStampRecords.mockImplementationOnce(async ({ data }) => {
      const stamp = { ...data.records[0], welderName: 'Новая правка' }
      serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValue({ stamps: [neighbor, stamp], suspensions: [], revision: 'later' })
      throw new TypeError('Ответ потерян')
    })
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    expect(result.current.welderStampDraft.internalStamp).toBe('ВН-17')
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    expect(serverMocks.saveWelderStampRecords).toHaveBeenCalledOnce()
    expect(result.current.welderStamps.filter(stamp => stamp.internalStamp === 'ВН-17')).toHaveLength(1)
  })
  it('retains the unsaved card without overwriting another operator on retry; reopening can save both changes', async () => {
    const record = stampCard()
    const changed = { ...record, internalStamp: 'NEW' }
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValueOnce({ stamps: [record], suspensions: [], revision: 'initial' })
      .mockResolvedValue({ stamps: [changed], suspensions: [], revision: 'other-operator' })
    const { result, message } = renderRegistry()
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(1))
    act(() => result.current.editWelderStampRecord(result.current.welderStamps[0]))
    act(() => result.current.updateWelderStampDraft('welderName', 'Сварщик'))
    serverMocks.saveWelderStampRecords.mockRejectedValueOnce(new Error('Конфликт версии'))
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    expect(result.current.welderStampDraft.welderName).toBe('Сварщик')
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    expect(message).toHaveBeenLastCalledWith(expect.stringContaining('откройте актуальную карточку'))
    expect(serverMocks.saveWelderStampRecords).toHaveBeenCalledOnce()
    act(() => result.current.editWelderStampRecord(result.current.welderStamps[0]))
    act(() => result.current.updateWelderStampDraft('welderName', 'Сварщик'))
    serverMocks.saveWelderStampRecords.mockResolvedValue({ stamps: [{ ...changed, welderName: 'Сварщик' }], suspensions: [], revision: 'saved' })
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(true) })
    expect(serverMocks.saveWelderStampRecords).toHaveBeenLastCalledWith({ data: {
      records: [expect.objectContaining({ internalStamp: 'NEW', welderName: 'Сварщик' })], expectedRevision: 'other-operator',
    } })
  })

  it('does not re-create a suspension removed by another user while its dates were being edited', async () => {
    const record = { id: 8, naksStamp: 'AUD2', suspendedFrom: '2026-10-01', suspendedTo: '2026-10-15' }
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValueOnce({ stamps: [], suspensions: [record], revision: 'initial' })
    const { result, message } = renderRegistry()
    await waitFor(() => expect(result.current.welderStampSuspensions).toHaveLength(1))
    act(() => result.current.editWelderStampSuspensionRecord(record))
    act(() => result.current.updateWelderStampSuspensionDraft('suspendedTo', '2026-10-16'))
    serverMocks.saveWelderStampSuspensionRecords.mockRejectedValueOnce(new Error('Конфликт версии'))
    await act(async () => { expect(await result.current.saveWelderStampSuspensionRecord()).toBe(false) })
    await act(async () => { expect(await result.current.saveWelderStampSuspensionRecord()).toBe(false) })
    expect(message).toHaveBeenLastCalledWith(expect.stringContaining('откройте актуальную запись'))
    expect(serverMocks.saveWelderStampSuspensionRecords).toHaveBeenCalledOnce()
    expect(result.current.welderStampSuspensions).toEqual([])
    expect(result.current.welderStampSuspensionDraft.suspendedTo).toBe('2026-10-16')
  })

  it('can retry an unchanged legacy card after an unrelated card is added', async () => {
    const sample = stampCard()
    const { weldType, materialGroups, diameterFrom, diameterTo, thicknessFrom, thicknessTo, validFrom, validTo } = sample.naksPermits[0]
    const legacy = { ...sample, naksPermits: [], weldType, materialGroups, diameterFrom, diameterTo, thicknessFrom, thicknessTo, validFrom, validTo }
    const refreshed = { stamps: [legacy, { ...sample, id: 43, naksStamp: 'AUD3' }], suspensions: [], revision: 'newer' }
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValueOnce({ stamps: [legacy], suspensions: [], revision: 'original' }).mockResolvedValue(refreshed)
    const { result } = renderRegistry()
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(1))
    act(() => result.current.editWelderStampRecord(result.current.welderStamps[0]))
    act(() => result.current.updateWelderStampDraft('welderName', 'Сварщик'))
    serverMocks.saveWelderStampRecords.mockRejectedValueOnce(new Error('Конфликт версии')).mockResolvedValue(refreshed)
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(true) })
    expect(serverMocks.saveWelderStampRecords).toHaveBeenLastCalledWith({ data: {
      expectedRevision: 'newer', records: [expect.objectContaining({ welderName: 'Сварщик' }), expect.objectContaining({ id: 43 })],
    } })
  })

  it('does not replace the welder name on another card when the selected NAKS stamp has changed', async () => {
    const record = stampCard()
    const other = { ...record, id: 43, naksStamp: 'AUD3', welderName: 'Первое имя' }
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValueOnce({ stamps: [record, other], suspensions: [], revision: 'original' })
    const { result, queryClient, message } = renderRegistry()
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(2))
    act(() => result.current.editWelderStampRecord(result.current.welderStamps[0]))
    act(() => result.current.updateWelderStampDraft('naksStamp', 'AUD3'))
    act(() => result.current.updateWelderStampDraft('welderName', 'Имя из черновика'))
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValue({ stamps: [record, { ...other, welderName: 'Правка второго оператора' }], suspensions: [], revision: 'newer' })
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['welder-stamp-registry'] }) })
    await waitFor(() => expect(result.current.welderStamps[1].welderName).toBe('Правка второго оператора'))
    await act(async () => { expect(await result.current.saveWelderStampRecord()).toBe(false) })
    expect(message).toHaveBeenLastCalledWith(expect.stringContaining('выбранного клейма НАКС изменились'))
    expect(serverMocks.saveWelderStampRecords).not.toHaveBeenCalled()
  })

  it('pins the revision of the list shown when opening the delete confirmation', async () => {
    const record = stampCard()
    const snapshot = { stamps: [record], suspensions: [], revision: 'initial' }
    const refreshed = { ...snapshot, stamps: [record, { ...record, id: 43, naksStamp: 'AUD3' }], revision: 'other-operator' }
    serverMocks.loadWelderStampRegistrySnapshot.mockResolvedValueOnce(snapshot).mockResolvedValue(refreshed)
    const { result, queryClient, message } = renderRegistry()
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(1))
    let pending!: Promise<void>
    act(() => { pending = result.current.deleteWelderStampRecord(record.id) })
    await act(async () => { await queryClient.invalidateQueries({ queryKey: ['welder-stamp-registry'] }) })
    await waitFor(() => expect(result.current.welderStamps).toHaveLength(2))
    serverMocks.saveWelderStampRecords.mockRejectedValueOnce(new Error('Конфликт версии'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Удалить' })); await pending })
    expect(serverMocks.saveWelderStampRecords).toHaveBeenCalledWith({ data: { records: [], expectedRevision: 'initial' } })
    expect(result.current.welderStamps.map(row => row.naksStamp)).toEqual(['AUD2', 'AUD3'])
    expect(message).toHaveBeenLastCalledWith('Конфликт версии')
  })

})
