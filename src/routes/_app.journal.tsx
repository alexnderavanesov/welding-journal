import { createFileRoute, redirect } from '@tanstack/react-router'
import { workspaceParams } from '@/lib/workspace-address'

export const Route = createFileRoute('/_app/journal')({
  beforeLoad: ({ location }) => {
    const params = workspaceParams(new URL(location.href, 'http://localhost'))
    if (params.get('panel') === 'generate' && params.get('type') === 'weldingJournal') {
      throw redirect({ href: '/documents?type=weldingJournal&tab=history', replace: true })
    }
  },
})
