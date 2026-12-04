import { useQuery } from '@tanstack/react-query'
import { loadWeldSnapshot } from '@/lib/weld-snapshot'
import {
  WELD_COMPLETE_SNAPSHOT_QUERY_KEY,
  WELD_FINAL_STATUS_CONTEXT_QUERY_KEY,
  WELD_REPORT_CONTEXT_QUERY_KEY,
} from '@/lib/weld-query-utils'
import {
  WELD_SNAPSHOT_BATCH_SIZE,
  listWeldFinalStatusContextKeys,
  listWeldReportContextRows,
  listWeldJointSnapshotPage,
  type WeldReportContextKind,
} from '@/server/weld-read-api'

export function useWeldsQuery({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: WELD_COMPLETE_SNAPSHOT_QUERY_KEY,
    queryFn: ({ signal }) =>
      loadWeldSnapshot({
        signal,
        fetchPage: (afterId) =>
          listWeldJointSnapshotPage({
            data: {
              afterId,
              batchSize: WELD_SNAPSHOT_BATCH_SIZE,
            },
          }),
      }),
    enabled,
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

export function useWeldReportContextQuery({
  enabled,
  report,
}: {
  enabled: boolean
  report: WeldReportContextKind
}) {
  return useQuery({
    queryKey: [...WELD_REPORT_CONTEXT_QUERY_KEY, report],
    queryFn: () => listWeldReportContextRows({ data: { report } }),
    enabled,
    staleTime: 60_000,
    gcTime: 15 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

export function useWeldFinalStatusContextQuery({
  enabled, deferRefresh = false,
}: { enabled: boolean; deferRefresh?: boolean }) {
  return useQuery({
    queryKey: WELD_FINAL_STATUS_CONTEXT_QUERY_KEY,
    queryFn: () => listWeldFinalStatusContextKeys(),
    // A cold registry prepares its first joint card while Documents is visible.
    // Once settled, hidden refreshes wait for Joints; failures can retry on return.
    enabled: query => enabled && (!deferRefresh || query.state.status === 'pending'),
    staleTime: 60_000,
    gcTime: 15 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
