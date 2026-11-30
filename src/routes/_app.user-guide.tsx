import { workspaceAnchor, workspaceHref, workspaceParams } from '@/lib/workspace-address'
import { createFileRoute, redirect } from '@tanstack/react-router'

export const Route = createFileRoute('/_app/user-guide')({ beforeLoad: ({ location }) => {
  const url = new URL(location.href, 'http://localhost')
  const params = new URLSearchParams(workspaceParams(url))
  params.set('tab', 'guide')
  throw redirect({ href: workspaceHref('/account', params, workspaceAnchor(url.hash)), replace: true })
} })
