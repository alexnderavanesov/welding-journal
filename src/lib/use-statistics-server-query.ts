import { useQuery } from '@tanstack/react-query'
import type { StatisticsServerRequest, StatisticsServerResult } from '@/lib/statistics-server-summary'
import { STATISTICS_SERVER_QUERY_KEY } from '@/lib/weld-query-utils'
import { getStatisticsServerResult } from '@/server/statistics'
import { unpackStatisticsResultInBrowser, STATISTICS_TRANSPORT } from '@/lib/statistics-result-payload'
import { STATISTICS_RESULT_VERSION } from './statistics-result-version'

// The query owns each decoded snapshot. Keep its lossless wire representation
// alongside it so a successful refresh can reuse the snapshot by exact equality.
const packedSnapshots = new WeakMap<StatisticsServerResult, string>()

export function useStatisticsServerQuery(request: StatisticsServerRequest) {
  return useQuery({
    queryKey: [...STATISTICS_SERVER_QUERY_KEY, request, STATISTICS_RESULT_VERSION] as const,
    queryFn: async ({ client, queryKey }) => {
      const payload = await getStatisticsServerResult({ data: { ...request, transport: STATISTICS_TRANSPORT } })
      const previous = client.getQueryData<StatisticsServerResult>(queryKey)
      if ('format' in payload && payload.format === STATISTICS_TRANSPORT && previous && packedSnapshots.get(previous) === payload.data) return previous
      const result = await unpackStatisticsResultInBrowser(payload)
      if (result.formatVersion !== STATISTICS_RESULT_VERSION) throw new Error('Формат статистики обновлён. Обновите страницу и повторите расчёт.')
      if ('format' in payload) packedSnapshots.set(result, payload.data)
      return result
    },
    structuralSharing: false,
    placeholderData: (previous, previousQuery) => {
      if (previous?.formatVersion !== STATISTICS_RESULT_VERSION) return undefined
      // Project options are global. Subtitle options belong to the previous project selection.
      return JSON.stringify(previousQuery?.queryKey[1].projectFilter) === JSON.stringify(request.projectFilter)
        ? previous : { ...previous, subtitleOptions: [] }
    },
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
