import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  LNK_METHODS,
  LNK_REQUEST_FIELD_KEYS as lnkRequestFieldKeys,
} from '@/lib/report-config'
import { loadRequestConclusionSettings } from '@/lib/request-conclusion-settings'
import { isSystemDocumentNameForRows } from '@/lib/system-document-types'
import { LNK_WORKFLOW_REQUEST_SUMMARY_QUERY_KEY, LNK_WORKFLOW_ROWS_QUERY_KEY, scheduleWeldDataRefresh } from '@/lib/weld-query-utils'
import type { WeldFieldKey } from '@/lib/weld-fields'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { UseLnkReportMutationsOptions } from '@/lib/lnk-report-mutation-types'
import { isSameRequestDocument } from '@/lib/request-document-identity'
import { manageLnkRequestDocument } from '@/server/weld-mutations-api'

export function useLnkRequestManagerMutation({
  lnkRows,
  setMessage,
  highlightChangedRows,
  setManagedLnkRequestName,
  setIsLnkRequestManagerOpen,
  onWorkflowCorrectionSaved,
}: UseLnkReportMutationsOptions) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      requestName,
      requestDate,
      nextRequestName,
      action,
      expectedVersions,
    }: {
      requestName: string
      requestDate: string
      nextRequestName?: string
      action: 'rename' | 'delete'
      expectedVersions?: Array<{ id: number; version: string }>
    }) => {
      const currentName = requestName.trim()
      if (action === 'delete' && !expectedVersions?.length) throw new Error('Состав заявки недоступен. Обновите отчет и подтвердите удаление заново.')
      const renamedName = nextRequestName?.trim() ?? ''
      if (!currentName) throw new Error('Выберите заявку ЛНК')
      if (action === 'rename') {
        if (
          isSystemDocumentNameForRows(
            lnkRows,
            'lnkRequest',
            currentName,
            loadRequestConclusionSettings(),
          )
        ) {
          throw new Error('Системную заявку ЛНК нельзя переименовать')
        }
        if (!renamedName) throw new Error('Введите новое наименование заявки')
        if (renamedName === currentName) throw new Error('Новое наименование совпадает с текущим')
        const sameDatedRequestExists = lnkRows.some((row) =>
          LNK_METHODS.some((method) =>
            isSameRequestDocument(row[method.requestKey], row[method.requestDateKey], {
              name: renamedName,
              date: requestDate,
            }),
          ),
        )
        if (renamedName !== currentName && sameDatedRequestExists) {
          throw new Error('Заявка с таким наименованием и датой уже существует')
        }
      }

      const requestRows = lnkRows.filter((row) =>
        LNK_METHODS.some((method) => isSameRequestDocument(
          row[method.requestKey],
          row[method.requestDateKey],
          { name: currentName, date: requestDate },
        )),
      )
      if (requestRows.length === 0) throw new Error('Заявка ЛНК не найдена')
      const savedRows = await manageLnkRequestDocument({
        data: {
          requestName: currentName,
          requestDate,
          nextRequestName: renamedName,
          action,
          expectedVersions: expectedVersions ?? requestRows.map((row) => ({
            id: row.id,
            version: String(row.rowVersion ?? ''),
          })),
        },
      })
      return savedRows as unknown as WeldRow[]
    },
    onSuccess: async (savedRows, variables) => {
      const requestNameFields = [...lnkRequestFieldKeys, 'finalStatus'] as WeldFieldKey[]
      const requestDeleteFields = [
        ...lnkRequestFieldKeys,
        ...LNK_METHODS.map((method) => method.requestDateKey),
        'lnkCreatedAt',
        'finalStatus',
      ] as WeldFieldKey[]
      const generatedFields =
        variables.action === 'delete'
          ? [...LNK_METHODS.flatMap((method) => [method.resultKey, method.conclusionDateKey, method.conclusionKey]), ...requestDeleteFields]
          : requestNameFields
      highlightChangedRows(savedRows, generatedFields)
      setMessage(
        variables.action === 'rename'
          ? `Заявка ${variables.requestName} переименована в ${variables.nextRequestName}`
          : `Заявка ${variables.requestName} удалена`,
      )
      if (variables.action === 'rename' && variables.nextRequestName) {
        setManagedLnkRequestName(variables.nextRequestName)
      } else {
        setManagedLnkRequestName('')
        setIsLnkRequestManagerOpen(false)
      }
      scheduleWeldDataRefresh(
        queryClient,
        { upsertRows: savedRows },
        { refetchLnkWorkflow: variables.action === 'rename' },
      )
      onWorkflowCorrectionSaved?.()
    },
    onError: async (error, variables) => {
      setMessage((error as Error).message)
      if (variables.action === 'delete') await Promise.all(
        [LNK_WORKFLOW_REQUEST_SUMMARY_QUERY_KEY, LNK_WORKFLOW_ROWS_QUERY_KEY].map(queryKey =>
          queryClient.invalidateQueries({ queryKey, type: 'active' }),
        ),
      )
    },
  })
}
