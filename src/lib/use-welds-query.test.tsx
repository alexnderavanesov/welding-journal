import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  useWeldFinalStatusContextQuery,
  useWeldReportContextQuery,
  useWeldsQuery,
} from '@/lib/use-welds-query'

const serverMocks = vi.hoisted(() => ({
  listWeldFinalStatusContextKeys: vi.fn(),
  listWeldJointSnapshotPage: vi.fn(),
  listWeldReportContextRows: vi.fn(),
}))

vi.mock('@/server/weld-read-api', () => ({
  ...serverMocks,
  WELD_SNAPSHOT_BATCH_SIZE: 1_000,
}))

describe('large weld query load policy', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    serverMocks.listWeldFinalStatusContextKeys.mockResolvedValue([])
    serverMocks.listWeldJointSnapshotPage.mockResolvedValue({
      rows: [],
      nextAfterId: null,
      hasMore: false,
    })
    serverMocks.listWeldReportContextRows.mockResolvedValue([])
  })

  it('does not load final-status context until enabled and ignores focus/reconnect', async () => {
    const queryClient = createQueryClient()
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useWeldFinalStatusContextQuery({ enabled }),
      {
        initialProps: { enabled: false },
        wrapper: createWrapper(queryClient),
      },
    )
    expect(serverMocks.listWeldFinalStatusContextKeys).not.toHaveBeenCalled()

    rerender({ enabled: true })
    await waitFor(() => expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(1))
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('online'))
      await new Promise((resolve) => setTimeout(resolve, 25))
    })

    expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(1)
  })

  it('prepares the first global joint context in Documents and waits until Joints to refresh an invalidation', async () => {
    const client = createQueryClient()
    const { result, rerender } = renderHook(({ enabled, docs }) =>
      useWeldFinalStatusContextQuery({ enabled, deferRefresh: docs }), {
      initialProps: { enabled: false, docs: true }, wrapper: createWrapper(client),
    })
    expect(serverMocks.listWeldFinalStatusContextKeys).not.toHaveBeenCalled()
    rerender({ enabled: true, docs: true })
    await waitFor(() => expect(result.current.data).toEqual([]))
    expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(1)
    await act(async () => { await client.invalidateQueries() })
    expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(1)
    serverMocks.listWeldFinalStatusContextKeys.mockResolvedValueOnce(['new'])
    rerender({ enabled: true, docs: false })
    await waitFor(() => expect(result.current.data).toEqual(['new']))
    expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(2)
    rerender({ enabled: true, docs: true })
    rerender({ enabled: true, docs: false })
    expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(2)
  })

  it('holds a failed cold read while Documents is open and retries once when Joints becomes visible', async () => {
    serverMocks.listWeldFinalStatusContextKeys.mockRejectedValueOnce(new Error('Соединение прервано'))
    const client = createQueryClient()
    const { result, rerender } = renderHook(({ docs }) =>
      useWeldFinalStatusContextQuery({ enabled: true, deferRefresh: docs }), {
      initialProps: { docs: true }, wrapper: createWrapper(client),
    })
    await waitFor(() => expect(result.current.isError).toBe(true))
    await act(async () => { await client.invalidateQueries() })
    expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(1)
    rerender({ docs: false })
    await waitFor(() => expect(result.current.data).toEqual([]))
    expect(serverMocks.listWeldFinalStatusContextKeys).toHaveBeenCalledTimes(2)
  })

  it('does not repeat complete snapshots or report contexts on focus/reconnect', async () => {
    const queryClient = createQueryClient()
    renderHook(() => {
      useWeldsQuery({ enabled: true })
      useWeldReportContextQuery({ enabled: true, report: 'lnk' })
    }, { wrapper: createWrapper(queryClient) })

    await waitFor(() => {
      expect(serverMocks.listWeldJointSnapshotPage).toHaveBeenCalledTimes(1)
      expect(serverMocks.listWeldReportContextRows).toHaveBeenCalledTimes(1)
    })
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('online'))
      await new Promise((resolve) => setTimeout(resolve, 25))
    })

    expect(serverMocks.listWeldJointSnapshotPage).toHaveBeenCalledTimes(1)
    expect(serverMocks.listWeldReportContextRows).toHaveBeenCalledTimes(1)
  })
})

function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } })
}

function createWrapper(queryClient: QueryClient) {
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }
}
