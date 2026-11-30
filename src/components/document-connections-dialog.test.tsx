import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import type { SystemDocumentReference } from '@/lib/system-document-types'
import { DocumentConnectionsDialog } from './document-connections-dialog'

const read = vi.hoisted(() => vi.fn())
vi.mock('@/server/document-connections', () => ({ getDocumentConnections: read }))
const scrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')
beforeAll(() => Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
  configurable: true, value: function (this: HTMLElement, options: ScrollToOptions) { this.scrollTop = options.top ?? 0 },
}))
afterAll(() => {
  if (scrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', scrollTo)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
})
afterEach(cleanup)

it('keeps the reading position after fresh data and resets it on page and document navigation', async () => {
  const first: SystemDocumentReference = { type: 'lnkRequest', title: 'Первая', date: '2026-11-01', documentId: 1 }
  const next: SystemDocumentReference = { type: 'lnkConclusion', title: 'Вторая', date: '2026-11-02', documentId: 2 }
  let total = 10
  read.mockImplementation(async ({ data }: { data: { reference: SystemDocumentReference; page: number } }) => ({
    reference: data.reference, total, completed: 0, linked: 0, isRequest: data.reference.type === 'lnkRequest',
    items: [{ reference: next, positions: 1 }], documentCount: 2, pageSize: 1,
  }))
  const client = new QueryClient()
  render(<QueryClientProvider client={client}><DocumentConnectionsDialog reference={first} onClose={() => {}} /></QueryClientProvider>)
  const button = await screen.findByRole('button', { name: /Вторая/ })
  const content = button.closest<HTMLDivElement>('[aria-busy]')!
  content.scrollTop = 175
  total = 12
  await act(() => client.invalidateQueries({ queryKey: ['document-connections'] }))
  await screen.findByText('Ожидают результата: 12')
  expect(content.scrollTop).toBe(175)
  fireEvent.click(screen.getByRole('button', { name: 'Далее' }))
  await waitFor(() => expect(content.scrollTop).toBe(0))
  content.scrollTop = 90
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }))
  await waitFor(() => expect(content.scrollTop).toBe(0))
  content.scrollTop = 60
  fireEvent.click(button)
  await screen.findByRole('region', { name: 'Исходные заявки' })
  expect(content.scrollTop).toBe(0)
  content.scrollTop = 40
  fireEvent.click(screen.getByRole('button', { name: 'К предыдущему документу' }))
  await screen.findByRole('region', { name: 'Связанные результаты' })
  expect(content.scrollTop).toBe(0)
  client.clear()
})
