import { useRef, type Dispatch, type SetStateAction } from 'react'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getLnkResultRestrictionReason } from '@/lib/lnk-result-policy'
import {
  buildLnkResultDraftById,
  getEffectiveLnkResultDraftValue,
  isValidLnkResultDraftValue,
} from '@/lib/lnk-result-draft'
import { LNK_CUSTOM_RESULT_VALUE, LNK_EMPTY_RESULT_VALUE } from '@/lib/report-config'
import type { LnkResultDraftState } from '@/lib/report-draft-state'
import { getRequestNameFromNaming } from '@/lib/report-naming'
import { useSaveCheckSettings } from '@/lib/save-check-settings'
import type { WeldFieldKey } from '@/lib/weld-fields'
import type { RequestConclusionSettings } from '@/lib/request-conclusion-settings'
import { buildSystemDocumentCreationPlan, type SystemDocumentCreationGroup } from '@/lib/system-document-creation-plan'
import { getLnkMethodByRequestKey } from '@/lib/lnk-status'
import type { ControlProcessSettings } from '@/lib/control-process-settings'
import { useConfirmAction } from '@/lib/confirm-action-context'
import { getPrimaryLnkStageAccess } from '@/lib/lnk-control-stage'
import { buildLayeredControlAssignment } from '@/lib/layered-control-rules'

type LnkResultMutation = {
  isPending?: boolean
  mutate: (variables: {
    records: WeldRow[]
    methodKey: WeldFieldKey
    controlDate: string
    resultById: Record<number, string>
    conclusionName: string
    useSystemName?: boolean
    documentGroups?: SystemDocumentCreationGroup[]
    layeredControlRowIds?: number[]
  }, options?: { onSettled: () => void }) => void
}

type UseLnkResultSaveActionsOptions = {
  controlProcessSettings: ControlProcessSettings
  lnkRows: WeldRow[]
  draft: LnkResultDraftState
  selectedRows: WeldRow[]
  saveBlockReason: string | null
  nextConclusionName: string
  nextConclusionNumber?: number
  requestConclusionSettings: RequestConclusionSettings
  resultMutation: LnkResultMutation
  setDraft: Dispatch<SetStateAction<LnkResultDraftState>>
  setMessage: (value: string) => void
}

export function useLnkResultSaveActions({
  controlProcessSettings,
  lnkRows,
  draft,
  selectedRows,
  saveBlockReason,
  nextConclusionName,
  nextConclusionNumber,
  requestConclusionSettings,
  resultMutation,
  setDraft,
  setMessage,
}: UseLnkResultSaveActionsOptions) {
  const saveCheckSettings = useSaveCheckSettings()
  const confirmAction = useConfirmAction()
  const saveInFlight = useRef(false)

  function setLnkResultForRow(rowId: number, result: string) {
    setLnkResultForRows([rowId], result)
  }

  function setLnkResultForRows(rowIds: number[], result: string) {
    setDraft((current) => {
      const targetIds = new Set(rowIds.filter((rowId) => current.rowIds.has(rowId)))
      if (targetIds.size === 0) return current
      const targetRows = lnkRows.filter((candidate) => targetIds.has(candidate.id))
      const method = getLnkMethodByRequestKey(current.methodKey)
      if (!method || targetRows.some((row) => getLnkResultRestrictionReason(row, method.code, result, {
        pvkGoodOnly: controlProcessSettings.pvkGoodOnly,
        layeredControlSelected: current.layeredControlRowIds.has(row.id),
      }))) return current
      const baseline = current.result && current.result !== LNK_CUSTOM_RESULT_VALUE ? current.result : ''
      const rowResults: Record<number, string> = {}
      for (const id of current.rowIds) {
        rowResults[id] = current.rowResults[id] || baseline
      }
      for (const rowId of targetIds) rowResults[rowId] = result
      return { ...current, result: LNK_CUSTOM_RESULT_VALUE, rowResults }
    })
  }

  function setLnkResultLayeredControl(rowId: number, assigned: boolean) {
    setDraft((current) => {
      const row = lnkRows.find((candidate) => candidate.id === rowId)
      if (current.methodKey !== 'pvkRequest' || !current.rowIds.has(rowId) || !row || row.layeredControlAssigned) return current
      if (assigned) {
        try { buildLayeredControlAssignment({ ...row, pvkResult: getEffectiveLnkResultDraftValue(rowId, current) }, true) }
        catch { return current }
      }
      const layeredControlRowIds = new Set(current.layeredControlRowIds)
      if (assigned) layeredControlRowIds.add(rowId)
      else layeredControlRowIds.delete(rowId)
      return { ...current, layeredControlRowIds }
    })
  }

  async function handleAddLnkResult() {
    if (resultMutation.isPending || saveInFlight.current) return
    saveInFlight.current = true
    let submitted = false
    try {
      if (saveBlockReason) {
        setMessage(saveBlockReason)
        return
      }
      if (!draft.methodKey) {
        setMessage('Выберите метод контроля')
        return
      }
      if (selectedRows.length === 0) {
        setMessage('Выберите один или несколько стыков')
        return
      }
      const resultById = buildLnkResultDraftById(selectedRows, draft)
      const resultValues = Object.values(resultById)
      if (resultValues.some((result) => !isValidLnkResultDraftValue(result))) {
        setMessage('Укажите результат для каждого выбранного стыка')
        return
      }
      const hasNonEmptyResult = resultValues.some((result) => result !== LNK_EMPTY_RESULT_VALUE)
      if (saveCheckSettings.lnkResultControlDateRequired && hasNonEmptyResult && !draft.controlDate) {
        setMessage('Укажите дату контроля')
        return
      }
      const method = getLnkMethodByRequestKey(draft.methodKey)
      if (!method) return
      const restrictionReasons = [...new Set(selectedRows.flatMap((row) => {
        const reason = getLnkResultRestrictionReason(row, method.code, resultById[row.id], {
          pvkGoodOnly: controlProcessSettings.pvkGoodOnly,
          layeredControlSelected: draft.layeredControlRowIds.has(row.id),
        })
        return reason ? [reason] : []
      }))]
      if (restrictionReasons.length) {
        setMessage(restrictionReasons.join('\n'))
        return
      }
      const layeredRows = method?.code === 'ПВК'
        ? selectedRows.filter((row) => draft.layeredControlRowIds.has(row.id) && !row.layeredControlAssigned)
        : []
      if (layeredRows.length) {
        try {
          for (const row of layeredRows) {
            if (resultById[row.id] === LNK_EMPTY_RESULT_VALUE) throw new Error('Для назначения послойного контроля внесите результат ПВК стыка.')
            buildLayeredControlAssignment({ ...row, pvkResult: resultById[row.id] }, true)
          }
        } catch (error) { setMessage((error as Error).message); return }
        if (!await confirmAction({
          title: 'Назначить послойный контроль?',
          itemName: `Новых назначений: ${layeredRows.length}`,
          description: 'Для каждого отмеченного У-стыка предусмотрены четыре отдельных заключения: ВИК и ПВК кромок и слоёв. При наличии даты сварки и результата ПВК система создаст недостающие заключения. ПВК отмеченных стыков будет переведён в «да», в том числе из «отменен» или «дополнительный».',
          confirmLabel: 'Назначить и сохранить',
        })) return
      }
      const conclusionRows = selectedRows.filter((row) => resultById[row.id] !== LNK_EMPTY_RESULT_VALUE)
      const creationPlan = buildSystemDocumentCreationPlan({
        type: 'lnkConclusion',
        methodCode: method?.code,
        date: draft.controlDate,
        rows: conclusionRows,
        naming: draft.conclusionNaming,
        settings: requestConclusionSettings,
        nextNumber: nextConclusionNumber,
      })
      const conclusionName = !hasNonEmptyResult
        ? ''
        : creationPlan.groups[0]?.name ?? getRequestNameFromNaming(draft.conclusionNaming, nextConclusionName)
      if (hasNonEmptyResult && creationPlan.error) {
        setMessage(creationPlan.error)
        return
      }

      if (method) {
        const warningRows = selectedRows.filter(
          (row) =>
            resultById[row.id] !== LNK_EMPTY_RESULT_VALUE &&
            getPrimaryLnkStageAccess(row, method.code, controlProcessSettings).status === 'allowed-with-warning',
        )
        if (warningRows.length > 0) {
          const confirmed = await confirmAction({
            title: 'Внести результат НК без подтверждения предыдущих этапов?',
            itemName: `Стыков: ${warningRows.length} · Метод: ${method.code}`,
            description: 'Результаты и заключения будут оформлены на этапе «НК».',
            warning: 'СП-06 покажет, для каких обязательных этапов в журнале не хватает подтверждения.',
            confirmLabel: 'Продолжить',
            tone: 'warning',
          })
          if (!confirmed) return
        }
      }

      resultMutation.mutate({
        records: selectedRows,
        methodKey: draft.methodKey,
        controlDate: draft.controlDate,
        resultById,
        conclusionName,
        useSystemName: hasNonEmptyResult && draft.conclusionNaming.mode === 'system',
        documentGroups: creationPlan.groups,
        layeredControlRowIds: layeredRows.map((row) => row.id),
      }, { onSettled: () => { saveInFlight.current = false } })
      submitted = true
    } finally {
      if (!submitted) saveInFlight.current = false
    }
  }

  return {
    handleAddLnkResult,
    setLnkResultForRow,
    setLnkResultForRows,
    setLnkResultLayeredControl,
  }
}
