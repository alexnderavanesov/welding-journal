import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { PstoRequestManagerVariables } from '@/lib/psto-report-action-types'
import { PSTO_GENERATED_HIGHLIGHT_FIELDS } from '@/lib/psto-report-mutation-highlight-fields'
import { loadRequestConclusionSettings } from '@/lib/request-conclusion-settings'
import { isSystemDocumentNameForRows } from '@/lib/system-document-types'
import { PSTO_WORKFLOW_REQUEST_OPTIONS_QUERY_KEY, PSTO_WORKFLOW_ROWS_QUERY_KEY, scheduleWeldDataRefresh } from '@/lib/weld-query-utils'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { UsePstoReportMutationsOptions } from '@/lib/psto-report-mutation-types'
import { isSameRequestDocument } from '@/lib/request-document-identity'
import { managePstoRequestDocument } from '@/server/weld-mutations-api'

export function usePstoRequestManagerMutation({
  heatTreatmentRows,
  setMessage,
  highlightChangedRows,
  setManagedPstoRequestName,
  setIsPstoRequestManagerOpen,
  onWorkflowCorrectionSaved,
}: UsePstoReportMutationsOptions) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({
      requestName,
      requestDate,
      nextRequestName,
      action,
      expectedVersions,
    }: PstoRequestManagerVariables) => {
      const currentName = requestName.trim()
      const renamedName = nextRequestName?.trim() ?? ''
      if (!currentName) throw new Error('Выберите заявку ПСТО')
      if (action === 'rename') {
        if (
          isSystemDocumentNameForRows(
            heatTreatmentRows,
            'pstoRequest',
            currentName,
            loadRequestConclusionSettings(),
          )
        ) {
          throw new Error('Системную заявку ПСТО нельзя переименовать')
        }
        if (!renamedName) throw new Error('Введите новое наименование заявки')
        if (renamedName === currentName) throw new Error('Новое наименование совпадает с текущим')
        if (
          heatTreatmentRows.some((row) =>
            isSameRequestDocument(row.pstoRequest, row.pstoRequestDate, {
              name: renamedName,
              date: requestDate,
            }),
          )
        ) {
          throw new Error('Заявка с таким наименованием и датой уже существует')
        }
      }

      const requestRows = heatTreatmentRows.filter((row) =>
        isSameRequestDocument(row.pstoRequest, row.pstoRequestDate, {
          name: currentName,
          date: requestDate,
        }),
      )
      if (requestRows.length === 0) throw new Error('Заявка ПСТО не найдена')

      const savedRows = await managePstoRequestDocument({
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
      highlightChangedRows(savedRows, [...PSTO_GENERATED_HIGHLIGHT_FIELDS])
      setMessage(
        variables.action === 'rename'
          ? `Заявка ${variables.requestName} переименована в ${variables.nextRequestName}`
          : `Заявка ${variables.requestName} удалена`,
      )
      if (variables.action === 'rename' && variables.nextRequestName) {
        setManagedPstoRequestName(variables.nextRequestName)
      } else {
        setManagedPstoRequestName('')
        setIsPstoRequestManagerOpen(false)
      }
      scheduleWeldDataRefresh(queryClient, { upsertRows: savedRows })
      onWorkflowCorrectionSaved?.()
    },
    onError: async (error, variables) => {
      setMessage((error as Error).message)
      if (variables.action === 'delete') await Promise.all(
        [PSTO_WORKFLOW_REQUEST_OPTIONS_QUERY_KEY, PSTO_WORKFLOW_ROWS_QUERY_KEY].map(queryKey =>
          queryClient.invalidateQueries({ queryKey, type: 'active' }),
        ),
      )
    },
  })
}
