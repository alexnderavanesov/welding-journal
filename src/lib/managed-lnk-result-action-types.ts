import type { Dispatch, SetStateAction } from 'react'
import type { ManagedLnkPendingResultRow } from '@/lib/managed-lnk-result-utils'
import type { LnkConclusionDrafts, ManagedLnkResultChangeHintState } from '@/lib/use-lnk-result-modal-state'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { WeldFieldKey } from '@/lib/weld-fields'

export type RowWithId = WeldRow

export type MutationLike<TVariables> = {
  mutate: (variables: TVariables, options?: { onSuccess?: () => void; onSettled?: () => void }) => void
}

export type UseManagedLnkResultActionsOptions = {
  isLnkRowsContextReady: boolean
  lnkRows: WeldRow[]
  selectedLnkResultRowIds: Set<number>
  managedLnkPendingResultChanges: Record<string, string | null>
  managedLnkPendingResultRows: ManagedLnkPendingResultRow[]
  lnkResultReplacementMutation: MutationLike<{
    updates: Array<{ record: RowWithId; methodKey: WeldFieldKey; result: string | null }>
  }>
  lnkConclusionCorrectionMutation: MutationLike<{
    records: RowWithId[]
    methodKey: WeldFieldKey
    conclusionName: string
    conclusionDate?: string
  }>
  setMessage: (value: string | null) => void
  setIsLnkResultModalOpen: (value: boolean) => void
  setIsLnkResultManagerOpen: (value: boolean) => void
  setManagedLnkResultMethodKey: Dispatch<SetStateAction<WeldFieldKey | ''>>
  setManagedLnkConclusionDrafts: Dispatch<SetStateAction<LnkConclusionDrafts>>
  setManagedLnkResultOrderIds: Dispatch<SetStateAction<number[] | null>>
  setManagedLnkResultTargetKey: Dispatch<SetStateAction<string>>
  setManagedLnkResultChangeHint: Dispatch<SetStateAction<ManagedLnkResultChangeHintState>>
  setManagedLnkPendingResultChanges: Dispatch<SetStateAction<Record<string, string | null>>>
}
