import type { ReactNode } from 'react'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import {
  ConfirmActionDialog,
  type ConfirmActionDialogTone,
} from '@/components/confirm-action-dialog'

export type ConfirmActionOptions = {
  title: string
  itemName?: ReactNode
  description?: ReactNode
  warning?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  focusConfirm?: boolean
  tone?: ConfirmActionDialogTone
}

export type ConfirmAction = (options: ConfirmActionOptions) => Promise<boolean>

type PendingConfirmAction = ConfirmActionOptions & {
  resolve: (confirmed: boolean) => void
}

const ConfirmActionContext = createContext<ConfirmAction | null>(null)

export function ConfirmActionProvider({ children }: { children: ReactNode }) {
  const [pendingAction, setPendingAction] = useState<PendingConfirmAction | null>(null)
  const pending = useRef<PendingConfirmAction | null>(null)
  useEffect(() => () => { pending.current?.resolve(false); pending.current = null }, [])

  const confirmAction = useCallback<ConfirmAction>(
    (options) =>
      new Promise<boolean>((resolve) => {
        // A second Back or click must not replace the first pending decision.
        if (pending.current) { resolve(false); return }
        pending.current = { ...options, resolve }
        setPendingAction(pending.current)
      }),
    [],
  )

  const closePendingAction = useCallback((confirmed: boolean) => {
    const decision = pending.current
    pending.current = null
    setPendingAction(null)
    decision?.resolve(confirmed)
  }, [])

  return (
    <ConfirmActionContext.Provider value={confirmAction}>
      {children}
      {pendingAction ? (
        <ConfirmActionDialog
          title={pendingAction.title}
          itemName={pendingAction.itemName}
          description={pendingAction.description}
          warning={pendingAction.warning}
          confirmLabel={pendingAction.confirmLabel}
          cancelLabel={pendingAction.cancelLabel}
          focusConfirm={pendingAction.focusConfirm}
          tone={pendingAction.tone}
          onClose={() => closePendingAction(false)}
          onConfirm={() => closePendingAction(true)}
        />
      ) : null}
    </ConfirmActionContext.Provider>
  )
}

export function useConfirmAction(allowNativeFallback = false): ConfirmAction {
  const confirmAction = useContext(ConfirmActionContext)
  if (!confirmAction && allowNativeFallback) return async options => window.confirm([options.title, options.description].filter(Boolean).join('\n'))
  if (!confirmAction) {
    throw new Error('useConfirmAction must be used inside ConfirmActionProvider')
  }
  return confirmAction
}
