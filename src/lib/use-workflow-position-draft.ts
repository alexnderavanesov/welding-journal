import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

export type WorkflowPositionDrafts<T> = Record<string, { value: T; version: string }>

/** A position can be reloaded while its local draft is open. Retain the
 * first-edit version through further typing, selection changes and retries. */
export function useWorkflowPositionDraft<T extends Record<string, string>>(key: string, version: string, saved: T) {
  const [drafts, setDrafts] = useState<WorkflowPositionDrafts<T>>({})
  return useControlledWorkflowPositionDraft(key, version, saved, drafts, setDrafts)
}

export function useControlledWorkflowPositionDraft<T extends Record<string, string>>(
  key: string, version: string, saved: T, drafts: WorkflowPositionDrafts<T>, setDrafts: Dispatch<SetStateAction<WorkflowPositionDrafts<T>>>,
) {
  const draft = drafts[key]
  const matches = Boolean(draft && Object.keys(saved).every(field => draft.value[field] === saved[field]))
  function reset() {
    setDrafts(current => {
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }
  useEffect(() => {
    if (!matches) return
    setDrafts(current => {
      if (current[key] !== draft) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }, [key, draft, matches, setDrafts])
  return {
    value: draft?.value ?? saved,
    version: draft?.version ?? version,
    stale: Boolean(draft && !matches && draft.version !== version),
    change(patch: Partial<T>) {
      if (!key) return
      setDrafts(current => ({
        ...current,
        [key]: { version: current[key]?.version ?? version, value: { ...(current[key]?.value ?? saved), ...patch } },
      }))
    },
    reset,
  }
}
