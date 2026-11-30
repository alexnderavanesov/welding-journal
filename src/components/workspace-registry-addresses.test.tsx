import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEmptyTechnologyCardDraft } from '@/lib/technology-card-validation'
import { TechnologyCardsRegistry } from './technology-cards-registry'
import { SpecialistsRegistry } from './specialists-registry'
import { useDocumentAddressDialog } from './document-address-dialog'

const { cards, specialists, documentGrid, composition, access } = vi.hoisted(() => ({
  cards: vi.fn(), specialists: vi.fn(), documentGrid: vi.fn(), composition: vi.fn(),
  access: new Set(['references.view', 'documents.view']),
}))
vi.mock('@/server/technology-cards-api', () => ({ getTechnologyCardPage: cards, changeTechnologyCard: vi.fn() }))
vi.mock('@/server/specialists', () => ({ listSpecialists: specialists }))
vi.mock('@/lib/security-context', () => ({ useAccess: () => ({ can: (permission: string) => access.has(permission) }) }))
vi.mock('@/server/generated-documents', () => ({ getSavedDocumentCompositionPage: composition }))
vi.mock('@/lib/generated-document-storage', () => ({ loadGeneratedDocumentHistoryGrid: documentGrid }))
vi.mock('@/lib/confirm-action-context', () => ({ useConfirmAction: () => vi.fn() }))

function delayed<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function open(path: string, node: ReactNode) {
  window.history.replaceState(null, '', path)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>)
}
function DocumentDialog() {
  return useDocumentAddressDialog({ kind: 'generated', types: ['checklist'] }).dialog
}

beforeEach(() => {
  cards.mockReset()
  specialists.mockReset()
  documentGrid.mockReset()
  composition.mockReset()
})
afterEach(() => { cleanup(); window.history.replaceState(null, '', '/') })

it('loads an archived technology card by ID outside the filtered first page and opens it read-only', async () => {
  const lookup = delayed<{ items: unknown[] }>()
  cards.mockImplementation(({ data }) => data.limit === 1 ? lookup.promise : Promise.resolve({ items: [], nextCursor: null }))
  open('/references?tab=technologyCards&q=другой&filter=active&card=202', <TechnologyCardsRegistry active />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(cards).toHaveBeenCalledWith({ data: { afterId: 201, archive: 'all', limit: 1 } })
  await act(async () => lookup.resolve({ items: [{
    ...createEmptyTechnologyCardDraft(), id: 202, name: 'Архивная ТК', revision: 3, archived: true,
  }] }))
  const card = await screen.findByRole('dialog', { name: 'Технологическая карта' })
  expect(within(card).getByDisplayValue('Архивная ТК')).toBeDisabled()
  expect(within(card).queryByRole('button', { name: 'Сохранить ТК' })).not.toBeInTheDocument()
})

it('never substitutes the next card if a link refers to a deleted ID', async () => {
  cards.mockImplementation(({ data }) => ({ items: data.limit === 1 ? [{ id: 203 }] : [], nextCursor: null }))
  open('/references?tab=technologyCards&card=202', <TechnologyCardsRegistry active />)
  expect(await screen.findByRole('alert')).toHaveTextContent('недоступны')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('loads the exact archived specialist with certificates even when the active registry is empty', async () => {
  const lookup = delayed<{ records: unknown[] }>()
  specialists.mockImplementation(({ data }) => data.id ? lookup.promise : Promise.resolve({ records: [], hasMore: false }))
  open('/references?tab=specialists&q=другой&filter=active&specialist=250', <SpecialistsRegistry />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(specialists).toHaveBeenCalledWith({ data: { id: 250, status: 'all' } })
  await act(async () => lookup.resolve({ records: [{
    id: 250, name: 'Архивный специалист', archived: true, certificate: 'НК 77', methods: ['ВИК'], kind: 'inspector', revision: 3,
  }] }))
  const card = await screen.findByRole('dialog', { name: 'Карточка специалиста' })
  expect(within(card).getByDisplayValue('Архивный специалист')).toBeDisabled()
  expect(within(card).getByDisplayValue('НК 77')).toBeDisabled()
  expect(within(card).queryByRole('button', { name: 'Сохранить специалиста' })).not.toBeInTheDocument()
})

it('waits for the exact document before reading its composition and keeps both reads bounded', async () => {
  const lookup = delayed<{ total: number; rows: unknown[] }>()
  documentGrid.mockReturnValue(lookup.promise)
  composition.mockResolvedValue({ members: [{ id: 814, line: 'Линия А', joint: 'F56' }], next: null })
  open('/documents?type=checklist&document=generated-250&docView=composition', <DocumentDialog />)
  expect(screen.getByRole('status')).toHaveTextContent('Загрузка документа')
  expect(composition).not.toHaveBeenCalled()
  await act(async () => lookup.resolve({ total: 1, rows: [{ id: 250, type: 'checklist', title: 'Чек-лист' }] }))
  const dialog = await screen.findByRole('dialog', { name: 'Состав документа' })
  expect(await within(dialog).findByText('Линия А · F56')).toBeVisible()
  expect(documentGrid).toHaveBeenCalledWith(expect.objectContaining({ documentId: 250, endRow: 1 }))
  expect(composition).toHaveBeenCalledWith({ data: { id: 250, afterId: 0 } })
})

it('does not start an unavailable preview on a shared address', () => {
  open('/documents?type=checklist&document=generated-250&docView=preview', <DocumentDialog />)
  expect(screen.getByRole('alert')).toHaveTextContent('недоступны')
  expect(documentGrid).not.toHaveBeenCalled()
  expect(composition).not.toHaveBeenCalled()
})
