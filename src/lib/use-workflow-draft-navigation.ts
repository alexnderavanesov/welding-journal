import { useLayoutEffect, useMemo, useRef } from 'react'
import { useWorkspaceNavigationGuard } from './workspace-navigation'
import type { RequestNamingState } from './request-naming-state'

const formKeys = ['panel', 'rowId', 'stage', 'mode', 'requestId', 'officiality', 'duplicate']

export function useWorkflowFormGuard(dirty: boolean, saving: boolean) {
  const mounted = useRef(false)
  const canLeave = () => !saving && (!dirty || window.confirm('Закрыть несохранённые изменения рабочего окна?'))
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useWorkspaceNavigationGuard(dirty || saving, (from, to) => {
    // An explicit close or a successful save can unmount the form before
    // its owner publishes the new address and React removes passive blockers.
    if (!mounted.current) return false
    if (from.pathname === to.pathname && formKeys.every(key => from.searchParams.get(key) === to.searchParams.get(key))) return false
    return !canLeave()
  })
  return canLeave
}

/** Start with the actual selection just before the operator's first edit.
 * Initial reads and subsequent renders without a selection change are free. */
export function useWorkflowSelectionChanges<T>(selection: ReadonlySet<T>) {
  const baseline = useRef<ReadonlySet<T> | null>(null)
  const changed = useMemo(() => {
    const initial = baseline.current
    if (!initial || initial === selection) return false
    if (initial.size !== selection.size) return true
    for (const value of selection) if (!initial.has(value)) return true
    return false
  }, [selection])
  useLayoutEffect(() => {
    if (!changed) baseline.current = null
  }, [selection, changed])
  function track<Args extends unknown[]>(action: (...args: Args) => void) {
    return (...args: Args) => {
      baseline.current ??= selection
      action(...args)
    }
  }
  return { changed, track, reset: () => { baseline.current = null } }
}

export function useWorkflowDraftNavigation(date: string, naming: RequestNamingState, result: string, otherChanges: boolean, saving: boolean) {
  const groups = useMemo(() => JSON.stringify([naming.customGroupNames ?? {}, naming.customGroupMembers ?? {}, naming.groupModes ?? {}]),
    [naming.customGroupNames, naming.customGroupMembers, naming.groupModes])
  const initial = useRef({ date, result, mode: naming.mode, name: naming.customName, groups }).current
  const fieldsChanged = date !== initial.date || result !== initial.result || naming.mode !== initial.mode ||
    naming.customName !== initial.name || groups !== initial.groups
  // The initial specialist and splitting choices arrive asynchronously.
  const choices = useMemo(() => JSON.stringify([naming.specialists ?? {}, naming.splitModes ?? {}]), [naming.specialists, naming.splitModes])
  const profile = JSON.stringify([naming.groupingDefaultsState === 'ready', naming.specialistProfile])
  const defaults = useRef({ profile, choices })
  if (defaults.current.profile !== profile) defaults.current = { profile, choices }
  return useWorkflowFormGuard(fieldsChanged || otherChanges || choices !== defaults.current.choices, saving)
}
