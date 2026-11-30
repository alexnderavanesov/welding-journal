import { formatDateInputValue } from '@/lib/date-format'
import { getRequestNameFromNaming } from '@/lib/report-naming'
import { toggleNumberSetValue, toggleNumberSetValues } from '@/lib/report-ui-state'
import { canCreatePstoRequest } from '@/lib/psto-status'
import type { RowWithId, UsePstoReportActionsOptions } from '@/lib/psto-report-action-types'
import {
  createRequestDocumentIdentity,
  findRequestDocumentIdentity,
  isSameRequestDocument,
  type RequestDocumentIdentity,
} from '@/lib/request-document-identity'
import { buildSystemDocumentCreationPlan } from '@/lib/system-document-creation-plan'

export function createPstoRequestActionHandlers({
  confirmAction,
  heatTreatmentRows,
  filteredAvailablePstoRequestRows,
  managedPstoRequestName,
  managedPstoRequestDate,
  nextPstoRequestName,
  nextPstoRequestNumber,
  requestConclusionSettings,
  pstoRequestManagerOptions,
  pstoRequestDate,
  pstoRequestNaming,
  selectedHeatTreatmentRows,
  pstoRequestCorrectionMutation,
  pstoRequestManagerMutation,
  pstoRequestMutation,
  defaultRequestNaming,
  setIsPstoRequestManagerOpen,
  setIsPstoRequestModalOpen,
  setManagedPstoRequestName,
  setManagedPstoRequestDate,
  setMessage,
  setPstoRequestDate,
  setPstoRequestNaming,
  setPstoRequestSearch,
  setSelectedHeatTreatmentIds,
}: UsePstoReportActionsOptions) {
  function handleCreatePstoRequest() {
    if (selectedHeatTreatmentRows.length === 0) {
      setMessage('Выберите один или несколько стыков для заявки ПСТО')
      return
    }

    const creationPlan = buildSystemDocumentCreationPlan({
      type: 'pstoRequest',
      date: pstoRequestDate,
      rows: selectedHeatTreatmentRows,
      naming: pstoRequestNaming,
      settings: requestConclusionSettings,
      nextNumber: nextPstoRequestNumber,
    })
    const requestName = creationPlan.groups[0]?.name ?? getRequestNameFromNaming(pstoRequestNaming, nextPstoRequestName)
    if (!requestName || creationPlan.error) {
      setMessage(creationPlan.error || 'Укажите пользовательское наименование заявки ПСТО')
      return
    }

    pstoRequestMutation.mutate({
      records: selectedHeatTreatmentRows,
      requestName,
      requestDate: pstoRequestDate,
      mode: 'create',
      useSystemName: pstoRequestNaming.mode === 'system',
      documentGroups: creationPlan.groups,
    })
  }

  function openCreatePstoRequestModal() {
    setSelectedHeatTreatmentIds(new Set())
    setPstoRequestDate(formatDateInputValue(new Date()))
    setPstoRequestNaming(defaultRequestNaming)
    setPstoRequestSearch('')
    setIsPstoRequestModalOpen(true)
  }

  function openCreatePstoRequestModalForRow(row: RowWithId) {
    if (!canCreatePstoRequest(row)) {
      setMessage('Заявка ПСТО для этого стыка уже создана')
      return
    }

    setSelectedHeatTreatmentIds(new Set([row.id]))
    setPstoRequestDate(formatDateInputValue(new Date()))
    setPstoRequestNaming(defaultRequestNaming)
    setPstoRequestSearch(String(row.joint ?? row.line ?? ''))
    setIsPstoRequestModalOpen(true)
  }

  function closeCreatePstoRequestModal() {
    if (pstoRequestMutation.isPending) return
    setIsPstoRequestModalOpen(false)
  }

  function openPstoRequestManager(requestNameOverride?: string, requestDateOverride?: string) {
    const requestName = requestNameOverride || managedPstoRequestName
    const requestDate = requestDateOverride || managedPstoRequestDate
    const request = findRequestDocumentIdentity(
      pstoRequestManagerOptions,
      requestName,
      requestDate,
    ) ?? createRequestDocumentIdentity(requestName, requestDate)
    setManagedPstoRequestName(request?.name ?? '')
    setManagedPstoRequestDate(request?.date ?? '')
    setIsPstoRequestManagerOpen(true)
  }

  function changeManagedPstoRequest(request: RequestDocumentIdentity) {
    setManagedPstoRequestName(request.name)
    setManagedPstoRequestDate(request.date)
  }

  async function deleteManagedPstoRequest(requestOverride?: RequestDocumentIdentity) {
    const requestName = (requestOverride?.name ?? managedPstoRequestName).trim()
    const requestDate = requestOverride?.date ?? managedPstoRequestDate
    if (!requestName) return
    const identity = { name: requestName, date: requestDate }
    const expectedVersions = heatTreatmentRows
      .filter(row => isSameRequestDocument(row.pstoRequest, row.pstoRequestDate, identity))
      .map(row => ({ id: row.id, version: String(row.rowVersion ?? '') }))
    if (!expectedVersions.length) {
      setMessage('Состав заявки недоступен. Обновите отчет и подтвердите удаление заново.')
      return
    }
    const confirmed = await confirmAction({
      title: 'Удалить заявку ПСТО',
      itemName: requestName,
      description: 'Название и дата заявки ПСТО будут очищены у всех стыков этой заявки.',
      warning: 'Если хотя бы у одного стыка внесён результат ПСТО или оформлен последующий этап, удаление будет заблокировано.',
    })
    if (!confirmed) return
    pstoRequestManagerMutation.mutate({
      action: 'delete',
      expectedVersions,
      requestName,
      requestDate,
    })
  }

  async function clearManagedPstoRequestPosition(record: RowWithId) {
    const requestName = String(record.pstoRequest ?? '').trim()
    if (!requestName) return
    const confirmed = await confirmAction({
      title: 'Очистить позицию заявки ПСТО',
      itemName: `${String(record.joint ?? '-')} · ${requestName}`,
      description: 'Будет очищена заявка ПСТО только для этого стыка.',
      warning: 'Остальные позиции заявки не изменятся.',
    })
    if (!confirmed) return
    pstoRequestCorrectionMutation.mutate({ record })
  }

  function submitCreatePstoRequest() {
    const creationPlan = buildSystemDocumentCreationPlan({
      type: 'pstoRequest',
      date: pstoRequestDate,
      rows: selectedHeatTreatmentRows,
      naming: pstoRequestNaming,
      settings: requestConclusionSettings,
      nextNumber: nextPstoRequestNumber,
    })
    const requestName = creationPlan.groups[0]?.name ?? getRequestNameFromNaming(pstoRequestNaming, nextPstoRequestName)
    if (!requestName || creationPlan.error) {
      setMessage(creationPlan.error || 'Укажите пользовательское наименование заявки ПСТО')
      return
    }
    pstoRequestMutation.mutate({
      records: selectedHeatTreatmentRows,
      requestName,
      requestDate: pstoRequestDate,
      mode: 'create',
      useSystemName: pstoRequestNaming.mode === 'system',
      documentGroups: creationPlan.groups,
    })
  }

  function togglePstoRequestRow(rowId: number) {
    setSelectedHeatTreatmentIds((current) => toggleNumberSetValue(current, rowId))
  }

  function toggleAllPstoRequestRows() {
    setSelectedHeatTreatmentIds((current) =>
      toggleNumberSetValues(current, filteredAvailablePstoRequestRows.map((row) => row.id)),
    )
  }

  return {
    changeManagedPstoRequest,
    clearManagedPstoRequestPosition,
    closeCreatePstoRequestModal,
    deleteManagedPstoRequest,
    handleCreatePstoRequest,
    openCreatePstoRequestModal,
    openCreatePstoRequestModalForRow,
    openPstoRequestManager,
    submitCreatePstoRequest,
    toggleAllPstoRequestRows,
    togglePstoRequestRow,
  }
}
