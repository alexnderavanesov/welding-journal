import { PROGRAM_EXPLANATION_LISTS } from './line-program-explanation'
import { PROGRAM_SLICE_LABELS } from './line-program-labels'
import { PROGRAM_STATUS_LABELS } from './line-program-row-filters'
import type { ProgramSelection } from './line-program-workspace'

function namedKey<T extends string>(labels: Record<T, unknown>, value: string | null): T | undefined {
  return value && Object.hasOwn(labels, value) ? value as T : undefined
}

export function programLocationSelection(params: URLSearchParams): ProgramSelection {
  const kind = params.get('kind')
  return {
    stamp: params.get('stamp') || undefined,
    unassigned: params.get('unassigned') === '1' || undefined,
    kind: kind === 'common' || kind === 'pvk' ? kind : undefined,
    slice: namedKey(PROGRAM_SLICE_LABELS, params.get('slice')) ?? 'all',
    status: namedKey(PROGRAM_STATUS_LABELS, params.get('status')),
    focusedJoint: positiveId(params.get('focusJoint')),
    explanationList: namedKey(PROGRAM_EXPLANATION_LISTS, params.get('list')),
  }
}

export function programLocationPatch(selection?: ProgramSelection) {
  return {
    stamp: selection?.stamp ?? null, unassigned: selection?.unassigned ? '1' : null,
    kind: selection?.kind ?? null, slice: selection && selection.slice !== 'all' ? selection.slice : null,
    status: selection?.status ?? null, list: selection?.explanationList ?? null,
    focusJoint: selection?.focusedJoint ? String(selection.focusedJoint) : null,
    explain: null, assignmentJoint: null, assignmentMethod: null, assignmentQ: selection?.search ?? null,
  }
}

function positiveId(value: string | null) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}
