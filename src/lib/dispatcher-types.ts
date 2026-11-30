import type { WeldFieldKey, WeldInput } from '@/lib/weld-fields'
import type { WelderStampRecord } from '@/lib/welder-stamp-types'
import type { DuplicateControlRecord } from '@/lib/duplicate-control-types'
import type { PreHeatTreatmentControlRecord } from '@/lib/lnk-control-stage'
import type { PstoRepeatCycleRecord } from '@/lib/psto-cycle'
import type { WorkflowRootCauseAction } from '@/lib/workflow-root-cause-actions'

export type JointChainContinuation = {
  kind: 'repeated-joint' | 'official-joint' | 'coil'
  sourceRowId: number
  sourceJoint: string
  targetJoints: string[]
  targetRowIds: number[]
  projectTitle: string
  subtitleCode: string
  line: string
}

export type WeldRow = WeldInput & {
  id: number
  programRepairRequirements?: import('./line-program-repair-requirements').RepairControlRequirement[]
  programChainState?: import('./line-program-chain-state').ProgramChainState
  /** Read-only physical root of a loaded journal row, even when a filter hides the root. */
  groupPhysicalRoot?: { id: number; exists: boolean; replaced: boolean; wdi: number | null }
  chainContinuation?: JointChainContinuation
  earlyCoilDecisionAccepted?: boolean
  preHeatTreatmentMode?: import('./pre-heat-treatment-policy').PreHeatTreatmentMode
  rowVersion?: string
  activeDispatcherTasks?: string
  duplicateControls?: DuplicateControlRecord[]
  preHeatTreatmentControls?: PreHeatTreatmentControlRecord[]
  pstoRepeatCycles?: PstoRepeatCycleRecord[]
  jsrDocumentId?: number
  checklistDocumentId?: number
  zniDocumentId?: number
  custom1DocumentId?: number
  custom2DocumentId?: number
  layeredVikEdgesDocumentId?: number
  layeredVikLayersDocumentId?: number
  layeredPvkEdgesDocumentId?: number
  layeredPvkLayersDocumentId?: number
  systemDocumentIds?: Partial<Record<WeldFieldKey, number>>
}
export type WeldDraft = WeldInput & { id?: number; preHeatTreatmentConfirmation?: import('./pre-heat-treatment-change').PreHeatTreatmentConfirmation; chainActualityConfirmation?: import('./chain-actuality').ChainActualityConfirmation }

export type RepeatedJointCreateTask = {
  kind: 'create'
  key: string
  row: WeldRow
  sourceJoint: string
  targetJoint: string
  result: 'ремонт' | 'вырез'
  suffix: 'R' | 'W'
  methodCode: string
}

export type RepeatedJointCoilTask = {
  kind: 'coil'
  key: string
  row: WeldRow
  sourceJoint: string
  targetJoints: string[]
  result: 'ремонт' | 'вырез'
  methodCode: string
  transitionMode?: 'limit' | 'early-decision'
}

export type RepeatedJointDeleteTask = {
  kind: 'delete'
  key: string
  row: WeldRow
  sourceRow: WeldRow
  sourceJoint: string
  targetJoint: string
  suffix: 'R' | 'W'
  reason: string
}

export type RepeatedJointRenameChange = {
  rowId: number
  currentJoint: string
  targetJoint: string
}

export type RepeatedJointRenameTask = {
  kind: 'rename'
  key: string
  row: WeldRow
  sourceRow: WeldRow
  sourceJoint: string
  currentJoint: string
  targetJoint: string
  baseJoint: string
  changes: RepeatedJointRenameChange[]
}

export type RepeatedJointCheckTask = {
  kind: 'check'
  key: string
  row: WeldRow
  sourceRow: WeldRow
  sourceJoint: string
  targetJoint: string
  baseJoint: string
  suffix: 'R' | 'W'
  reason?: string
  details?: string
  rootCauseActions?: WorkflowRootCauseAction[]
  systemWarningCode?: import('./system-rule-catalog').SystemRuleCode
  coilRestorationRootId?: number
  actualityRowIds?: number[]
}

export type RepeatedJointDuplicateCheckTask = {
  kind: 'duplicate-check'
  key: string
  row: WeldRow
  sourceJoint: string
  baseJoint: string
  count: number
}

export type LineConsistencyTask = {
  kind: 'line-consistency'
  key: string
  row: WeldRow
  line: string
  projectTitle: string
  subtitleCode: string
  fieldKey: 'weldControlPercent' | 'pvkControlPercent' | 'groupName' | 'category' | 'controlPresence' | 'pstoPresence'
  systemWarningCode?: import('./system-rule-catalog').SystemRuleCode
  fieldLabel: string
  title: string
  values: string[]
  details: string
}

export type PercentageLineControlTask = {
  kind: 'percentage-line-control'
  key: string
  row: WeldRow
  issue: 'missing' | 'excess' | 'new-welder' | 'rejected-rows' | 'suspend-welder'
  demandKind?: 'common' | 'pvk'
  controlPercent?: number
  projectTitle: string
  subtitleCode: string
  line: string
  stamp: string
  title: string
  details: string
  targetRowIds?: number[]
  suspensionFrom?: string
  requiredControls: number
  coveredControls: number
  assignedControls: number
  count: number
  fullControlRequired?: boolean
}

export type RepeatedJointTask =
  | RepeatedJointCreateTask
  | RepeatedJointCoilTask
  | RepeatedJointDeleteTask
  | RepeatedJointRenameTask
  | RepeatedJointCheckTask
  | RepeatedJointDuplicateCheckTask
  | LineConsistencyTask
  | PercentageLineControlTask

export type WelderStampExpiryTask = {
  kind: 'welder-stamp-expiry'
  key: string
  stamp: WelderStampRecord
  permitKind: 'naks' | 'dls'
  permitNumber?: string
  naksStamp: string
  validTo: string
  daysLeft: number
  expired: boolean
}

export function isLineScopedDispatcherTask(task: RepeatedJointTask) {
  return task.kind === 'percentage-line-control' || (task.kind === 'line-consistency' && task.systemWarningCode !== 'СП-08')
}

export type DispatcherTask = RepeatedJointTask | WelderStampExpiryTask

export function isSystemDispatcherWarningTask(
  task: { kind?: string; systemWarningCode?: string },
): task is (RepeatedJointCheckTask | LineConsistencyTask) & { systemWarningCode: import('./system-rule-catalog').SystemRuleCode } {
  return (task.kind === 'check' || task.kind === 'line-consistency') && /^СП-(0[1-9]|1[0-3])$/.test(task.systemWarningCode ?? '')
}

export type RepeatedJointTaskGroup = {
  key: string
  baseJoint: string
  tasks: DispatcherTask[]
}
