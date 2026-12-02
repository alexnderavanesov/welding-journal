import { useState } from 'react'
import type { WorkflowPositionDrafts } from './use-workflow-position-draft'
import type { WeldFieldKey } from '@/lib/weld-fields'
import {
  createDefaultLnkOfficialityDraft,
  createDefaultLnkResultDraft,
  type LnkOfficialityDraftState,
  type LnkResultDraftState,
} from '@/lib/report-draft-state'

export type LnkConclusionDrafts = WorkflowPositionDrafts<{ name: string; date: string }>

export type ManagedLnkResultChangeHintState = {
  changeKey: string
  rowId: number
  methodKey: WeldFieldKey
  from: string
  to: string
} | null

export function useLnkResultModalState() {
  const [isLnkResultModalOpen, setIsLnkResultModalOpen] = useState(false)
  const [lnkResultDraft, setLnkResultDraft] = useState<LnkResultDraftState>(() => createDefaultLnkResultDraft())
  const [isLnkOfficialityModalOpen, setIsLnkOfficialityModalOpen] = useState(false)
  const [lnkOfficialityDraft, setLnkOfficialityDraft] = useState<LnkOfficialityDraftState>(() =>
    createDefaultLnkOfficialityDraft(),
  )
  const [isLnkResultManagerOpen, setIsLnkResultManagerOpen] = useState(false)
  const [managedLnkResultMethodKey, setManagedLnkResultMethodKey] = useState<WeldFieldKey | ''>('')
  const [managedLnkConclusionDrafts, setManagedLnkConclusionDrafts] = useState<LnkConclusionDrafts>({})
  const [managedLnkResultOrderIds, setManagedLnkResultOrderIds] = useState<number[] | null>(null)
  const [managedLnkResultTargetKey, setManagedLnkResultTargetKey] = useState('')
  const [managedLnkResultChangeHint, setManagedLnkResultChangeHint] = useState<ManagedLnkResultChangeHintState>(null)
  const [managedLnkPendingResultChanges, setManagedLnkPendingResultChanges] = useState<Record<string, string | null>>({})
  const [preservedLnkOrderIds, setPreservedLnkOrderIds] = useState<number[] | null>(null)

  return {
    isLnkResultModalOpen,
    lnkResultDraft,
    isLnkOfficialityModalOpen,
    lnkOfficialityDraft,
    isLnkResultManagerOpen,
    managedLnkResultMethodKey,
    managedLnkConclusionDrafts,
    managedLnkResultOrderIds,
    managedLnkResultTargetKey,
    managedLnkResultChangeHint,
    managedLnkPendingResultChanges,
    preservedLnkOrderIds,
    setIsLnkResultModalOpen,
    setLnkResultDraft,
    setIsLnkOfficialityModalOpen,
    setLnkOfficialityDraft,
    setIsLnkResultManagerOpen,
    setManagedLnkResultMethodKey,
    setManagedLnkConclusionDrafts,
    setManagedLnkResultOrderIds,
    setManagedLnkResultTargetKey,
    setManagedLnkResultChangeHint,
    setManagedLnkPendingResultChanges,
    setPreservedLnkOrderIds,
  }
}
