import { useEffect, useRef, type RefObject } from 'react'
import { useBlocker, useRouter } from '@tanstack/react-router'
import { useConfirmAction } from '@/lib/confirm-action-context'

type Props = {
  dirty: boolean; busy: boolean; uncertain: boolean; files?: boolean;
  onBlocked: (message: string) => void; confirmedClose?: RefObject<boolean>; inputDirty?: boolean;
  inputTab?: 'dimensions' | 'annotations' | 'text'
}

/** The file already belongs to the user draft while the lazy workspace loads. */
export function LineSchemeOpening({ hasSelectedFile = false }: { hasSelectedFile?: boolean }) {
  return <>
    <LineSchemeNavigationGuard files dirty={hasSelectedFile} busy={false} uncertain={false} onBlocked={() => {}} />
    <p role="status">Открываем окно схемы…</p>
  </>
}

/** Closing the drawing has its own prompt. SPA navigation must protect the
 * same draft: beforeunload alone never runs on report links or browser Back. */
export function LineSchemeNavigationGuard(props: Props) {
  const router = useRouter({ warn: false })
  const protectedState = props.dirty || props.busy || props.uncertain
  useEffect(() => {
    if (!protectedState) return
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [protectedState])
  return router ? <SchemeRouteBlocker {...props} /> : null
}

type SchemeLocation = { pathname: string; search?: Record<string, unknown> }
export function schemeNavigationDiscardsDraft(current: SchemeLocation, next: SchemeLocation, inputDirty = false, inputTab?: Props['inputTab']) {
  if (current.pathname !== next.pathname) return true
  const fields = ['lineId', 'revision', 'schemeView']
  if (inputDirty) {
    fields.push('sheet')
    // A drawing command can create a dimension and open its own panel in
    // one click. Its editor is already dirty when the router checks the URL.
    if (!inputTab || next.search?.schemeTab !== inputTab) fields.push('schemeTab')
  }
  return fields.some(key => String(current.search?.[key] ?? (key === 'schemeView' ? 'drawing' : '')) !==
    String(next.search?.[key] ?? (key === 'schemeView' ? 'drawing' : '')))
}

function SchemeRouteBlocker({ dirty, busy, uncertain, files, onBlocked, inputDirty, inputTab, confirmedClose }: Props) {
  const confirm = useConfirmAction()
  const pending = useRef<Promise<boolean> | null>(null)
  useBlocker({ disabled: !dirty && !busy && !uncertain, enableBeforeUnload: false, shouldBlockFn: async ({ current, next }) => {
    if (!schemeNavigationDiscardsDraft(current, next, inputDirty, inputTab)) return false
    if (confirmedClose?.current) { confirmedClose.current = false; return false }
    if (busy) { onBlocked('Дождитесь завершения операции со схемой перед переходом в другой раздел.'); return true }
    if (uncertain) { onBlocked('Результат операции не подтверждён. Повторите операцию или явно закройте окно схемы перед переходом.'); return true }
    if (inputDirty && !schemeNavigationDiscardsDraft(current, next)) { onBlocked('Сначала примените или отмените ввод.'); return true }
    if (!dirty) return false
    if (!pending.current) pending.current = confirm({
      title: 'Уйти из схемы линии?',
      description: files ? 'Выбранный файл или несохранённый номер изменения будут потеряны при уходе из раздела.' : 'Есть несохранённые изменения разметки или незавершённый ввод. При уходе из раздела они будут потеряны.',
      confirmLabel: 'Уйти без сохранения', cancelLabel: 'Остаться', tone: 'warning',
    }).finally(() => { pending.current = null })
    return !await pending.current
  } })
  return null
}
