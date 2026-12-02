import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { formatBusinessDateTime } from '@/lib/business-date'
import { useAccess, useSecurityGuard } from '@/lib/security-context'
import { GENERATED_DOCUMENT_HISTORY_QUERY_KEY, invalidateWeldPageQueries, WELD_JOINTS_QUERY_KEY, WELD_REPORT_CONTEXT_QUERY_KEY } from '@/lib/weld-query-utils'
import { getLineWeldingJournalRefreshState, refreshLineWeldingJournals } from '@/server/line-welding-journals-api'

const refreshKey = ['line-welding-journal-refresh'] as const

export function LineWeldingJournalRefresh() {
  const client = useQueryClient()
  const { can } = useAccess()
  const { requireDocumentGenerationPassword } = useSecurityGuard()
  const state = useQuery({
    queryKey: refreshKey, queryFn: () => getLineWeldingJournalRefreshState(),
    retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  })
  const pending = useIsMutating({ mutationKey: refreshKey }) > 0
  const refresh = useMutation({
    mutationKey: refreshKey,
    mutationFn: async () => {
      if (!(await requireDocumentGenerationPassword('обновление реестра ЖСР'))) return null
      return refreshLineWeldingJournals()
    },
    onSuccess: async result => {
      if (!result) return
      await client.cancelQueries({ queryKey: refreshKey })
      client.setQueryData(refreshKey, result)
      // Weld rows can carry new journal titles. Re-read cached details when next opened.
      void client.invalidateQueries({ queryKey: WELD_JOINTS_QUERY_KEY, refetchType: 'none' })
      void client.invalidateQueries({ queryKey: WELD_REPORT_CONTEXT_QUERY_KEY, refetchType: 'none' })
      void client.invalidateQueries({ queryKey: ['weld-column-filter-options'], refetchType: 'none' })
      void invalidateWeldPageQueries(client)
      void client.invalidateQueries({ queryKey: [...GENERATED_DOCUMENT_HISTORY_QUERY_KEY, 'grid-revision', 'generated:weldingJournal'] })
    },
  })

  return <div className="line-welding-journal-refresh">
    <div role="status" className="line-welding-journal-updated">
      <span>Реестр проверен · МСК</span>
      {state.data?.updatedAt
        ? <time dateTime={state.data.updatedAt}>{formatBusinessDateTime(state.data.updatedAt)}</time>
        : <span>{state.isError ? 'Время недоступно' : state.isPending ? 'Загрузка…' : 'Ещё не обновлялось'}</span>}
    </div>
    {can('documents.generate') && can('welding.generate') ? <button type="button" className="journal-button" disabled={pending}
      aria-busy={pending} onClick={() => refresh.mutate()} title="Обновить реестр ЖСР по линиям">
      <RefreshCw size={14} className={pending ? 'motion-safe:animate-spin' : undefined} />Обновить
    </button> : null}
    {refresh.isError ? <span role="alert" className="text-xs leading-tight text-rose-700">
      {refresh.error instanceof Error ? refresh.error.message : 'Не удалось обновить реестр. Повторите попытку.'}
    </span> : null}
  </div>
}
