import { useCallback, useEffect, useRef, useState } from 'react'
import { useWorkspaceQueryValue, useWorkspaceUpdate, useWorkspaceNavigationGuard } from './workspace-navigation'
import { useConfirmAction, type ConfirmActionOptions } from './confirm-action-context'
import { useSearchHistory } from './use-search-history'

export function useWorkspaceText(key: string, path?: string) {
  const address = useWorkspaceQueryValue(key, path)
  const [local, setLocal] = useState('')
  const value = address === undefined ? local : address ?? ''
  const update = useWorkspaceUpdate()
  const { replace } = useSearchHistory(value)
  const set = useCallback((next: string) => {
    if (address === undefined) { setLocal(next); return }
    update({ [key]: next || null }, { replace: replace(next) })
  }, [address, key, update, replace])
  return [value, set] as const
}

export const discardWorkspaceDraftPrompt = {
  title: 'Закрыть без сохранения?', description: 'Несохранённые изменения будут потеряны.',
  confirmLabel: 'Закрыть без сохранения', cancelLabel: 'Остаться', tone: 'warning',
} as const

/** Browser navigation and in-form close buttons share the same draft boundary. */
export function useWorkspaceFormGuard(
  dirty: boolean, busy: boolean, scope: readonly string[] | ((url: URL) => string),
  prompt: ConfirmActionOptions = discardWorkspaceDraftPrompt,
) {
  const confirm = useConfirmAction(true)
  const approved = useRef(false)
  useEffect(() => { if (!dirty && !busy) approved.current = false }, [dirty, busy])
  useWorkspaceNavigationGuard(dirty || busy, async (from, to) => {
    if (from.pathname === to.pathname && (typeof scope === 'function'
      ? scope(from) === scope(to)
      : scope.every(key => from.searchParams.get(key) === to.searchParams.get(key)))) return false
    if (approved.current) { approved.current = false; return false }
    if (busy) return true
    if (!dirty) return false
    return !await confirm(prompt)
  })
  return () => { approved.current = true }
}

export { workspaceRecordId } from './workspace-navigation'
