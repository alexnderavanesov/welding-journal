import { createServerFn } from '@tanstack/react-start'
import { assertSecurityScope } from './security-functions'

export const getLineWeldingJournalRefreshState = createServerFn({ method: 'GET' })
  .handler(async () => {
    await assertSecurityScope('entry')
    const { readLineJournalRefreshState } = await import('./line-welding-journals')
    return readLineJournalRefreshState()
  })

export const refreshLineWeldingJournals = createServerFn({ method: 'POST' })
  .handler(async () => {
    await assertSecurityScope('documentGeneration')
    const { reconcileLineWeldingJournals } = await import('./line-welding-journals')
    return reconcileLineWeldingJournals()
  })
