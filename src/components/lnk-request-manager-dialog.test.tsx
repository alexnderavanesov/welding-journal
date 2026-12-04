import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render as baseRender, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { LnkRequestManagerDialog } from '@/components/lnk-request-manager-dialog'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getLnkRequestExtensionOptions, type LnkRequestExtensionOption } from '@/lib/lnk-request-extension'
import { LNK_METHODS } from '@/lib/lnk-report-config'

const openRequest: LnkRequestExtensionOption = {
  key: '["Заявка-001","2026-08-14"]',
  name: 'Заявка-001',
  date: '2026-08-14',
  label: 'Заявка-001 · 14.08.2026',
  rowCount: 1,
  positionCount: 1,
  methodCodes: ['ВИК'],
  searchText: 'линия-1 f1',
  disabledReason: null,
}

const fixedRequest: LnkRequestExtensionOption = {
  key: '["Заявка-002","2023-08-15"]',
  name: 'Заявка-002',
  date: '2023-08-15',
  label: 'Заявка-002 · 15.08.2023',
  rowCount: 1,
  positionCount: 1,
  methodCodes: ['РК'],
  searchText: 'линия-2 f2',
  disabledReason: 'У заявки отсутствует корректная дата, поэтому проверить хронологию добавляемых стыков нельзя.',
}

function renderDialog(overrides: Partial<Parameters<typeof LnkRequestManagerDialog>[0]> = {}) {
  const onAddPositions = vi.fn()
  const onChangeRequest = vi.fn()
  const onOpenDocument = vi.fn()
  const onOpenJournalRows = vi.fn()
  const row = {
    id: 1,
    joint: 'F1',
    line: 'Линия-1',
    vikRequest: openRequest.name,
    vikRequestDate: openRequest.date,
  } as WeldRow

  const props: Parameters<typeof LnkRequestManagerDialog>[0] = {
    requestName: openRequest.name,
    requestDate: openRequest.date,
    requestOptions: [openRequest, fixedRequest],
    allRows: [row],
    requestRows: [row],
    compositionNotice: null,
    requestMethods: [LNK_METHODS[0]],
    isManagerPending: false,
    isCorrectionPending: false,
    canOpenDocument: () => true,
    onClose: vi.fn(),
    onChangeRequest,
    onCreateRequest: vi.fn(),
    onAddPositions,
    onOpenRows: vi.fn(),
    onOpenDocument,
    onOpenJournalRows,
    onCopyDocumentName: vi.fn(),
    onClearPosition: vi.fn(),
    onDeleteRequest: vi.fn(),
    ...overrides,
  }
  const view = render(<LnkRequestManagerDialog {...props} />)

  return {
    onAddPositions,
    onChangeRequest,
    onOpenDocument,
    onOpenJournalRows,
    rerenderDialog: (next: Partial<Parameters<typeof LnkRequestManagerDialog>[0]>) => {
      view.rerender(<LnkRequestManagerDialog {...props} {...next} />)
    },
  }
}

describe('LnkRequestManagerDialog', () => {
  it('offers stage viewing only for the active request context without invoking mutation actions', () => {
    const onStageChange = vi.fn(), onDeleteRequest = vi.fn(), onClearPosition = vi.fn()
    const { rerenderDialog } = renderDialog({ onDeleteRequest, onClearPosition })
    expect(screen.queryByRole('group', { name: 'Этап контроля ЛНК' })).not.toBeInTheDocument()
    rerenderDialog({ onStageChange })
    expect(screen.getByRole('group', { name: 'Этап контроля ЛНК' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'НК до ТО' }))
    expect(onStageChange).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Изменить этап контроля' })).not.toBeInTheDocument()
    expect(onDeleteRequest).not.toHaveBeenCalled()
    expect(onClearPosition).not.toHaveBeenCalled()
  })

  it('opens add-position flow for the exact selected request', () => {
    const { onAddPositions } = renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Добавить позиции' }))

    expect(onAddPositions).toHaveBeenCalledWith(openRequest)
  })

  it('filters the registry by status and opens the chosen request', () => {
    const { onChangeRequest } = renderDialog()
    const dialog = screen.getByRole('dialog')

    expect(screen.getByRole('heading', { name: 'Все заявки ЛНК' })).toBeInTheDocument()
    expect(dialog).toHaveClass('max-w-[1480px]', 'h-[calc(100dvh-1rem)]')
    expect(screen.getAllByText('Можно дополнить').length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Недоступные' }))
    expect(screen.queryByRole('button', { name: /Заявка-001/ })).not.toBeInTheDocument()
    expect(screen.getByText('Недоступно')).toBeInTheDocument()
    expect(dialog).toHaveClass('h-[calc(100dvh-1rem)]')

    fireEvent.click(screen.getByRole('button', { name: /Заявка-002/ }))
    expect(onChangeRequest).toHaveBeenCalledWith(fixedRequest)
  })

  it('searches by a joint or line included in the request', async () => {
    renderDialog()

    fireEvent.change(screen.getByPlaceholderText('Название, дата, стык или линия'), {
      target: { value: 'линия-2' },
    })

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Заявка-001/ })).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /Заявка-002/ })).toBeInTheDocument()
  })

  it('blocks removing a completed position and deleting its whole request', () => {
    const vikMethod = LNK_METHODS.find((method) => method.code === 'ВИК')!
    const rkMethod = LNK_METHODS.find((method) => method.code === 'РК')!
    const row = {
      id: 2,
      joint: 'F2',
      line: 'Линия-2',
      vikRequest: fixedRequest.name,
      vikRequestDate: fixedRequest.date,
      vikResult: 'ожидает НК',
      rkRequest: fixedRequest.name,
      rkRequestDate: fixedRequest.date,
      rkResult: 'годен',
    } as WeldRow

    const [request] = getLnkRequestExtensionOptions([{ ...row, vikRequestDate: openRequest.date, rkRequestDate: openRequest.date }])
    const { onAddPositions } = renderDialog({
      requestName: fixedRequest.name,
      requestDate: openRequest.date,
      requestOptions: [request],
      requestRows: [{ ...row, vikRequestDate: openRequest.date, rkRequestDate: openRequest.date }],
      requestMethods: [vikMethod, rkMethod],
    })

    openEditors()
    expect(screen.getByRole('button', { name: 'ВИК' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'РК' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Добавить позиции' }))
    expect(onAddPositions).toHaveBeenCalledWith(request)
    openEditors()
    expect(screen.getByRole('button', { name: 'Удалить выбранную заявку' })).toBeDisabled()
    expect(screen.getByText(/Удаление недоступно: по стыку F2, РК/)).toBeInTheDocument()
  })

  it('allows removing one pending position without affecting the request actions', () => {
    const onClearPosition = vi.fn()
    renderDialog({ onClearPosition })

    openEditors()
    fireEvent.click(screen.getByRole('button', { name: 'ВИК' }))

    expect(onClearPosition).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      'vikRequest',
    )
  })

  it('renders only the visible positions of a large request', () => {
    const rows = Array.from({ length: 120 }, (_, index) => ({
      id: index + 1,
      joint: `F${index + 1}`,
      line: 'Линия',
      vikRequest: openRequest.name,
      vikRequestDate: openRequest.date,
    })) as WeldRow[]

    renderDialog({
      allRows: rows,
      requestRows: rows,
      requestOptions: [{ ...openRequest, rowCount: rows.length, positionCount: rows.length }],
    })

    expect(screen.getByText('Линия · F1')).toBeInTheDocument()
    expect(screen.queryByText('Линия · F100')).not.toBeInTheDocument()
    expect(screen.getAllByText(/^Линия · F\d+$/)).toHaveLength(12)
  })

  it('opens the selected request actions from its context menu', () => {
    const { onOpenDocument, onOpenJournalRows } = renderDialog()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Заявка-001/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Открыть заявку' }))
    expect(onOpenDocument).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }), 'vikRequest')

    fireEvent.contextMenu(screen.getByRole('button', { name: /Заявка-001/ }))
    fireEvent.click(screen.getByRole('button', { name: 'В сварочном журнале, новая вкладка' }))
    expect(onOpenJournalRows).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 1 })],
      'заявка ЛНК «Заявка-001»',
    )
  })

  it('keeps request actions after a queued scroll but closes them on new scrolling', () => {
    renderDialog()
    const request = screen.getByRole('button', { name: /Заявка-001/ })
    const viewport = request.closest('.overflow-auto')!
    viewport.scrollTop = 80

    fireEvent.contextMenu(request)
    fireEvent.scroll(viewport)
    fireEvent.scroll(document)
    expect(screen.getByRole('button', { name: 'Открыть заявку' })).toBeVisible()

    viewport.scrollTop = 100
    fireEvent.scroll(viewport)
    expect(screen.queryByRole('button', { name: 'Открыть заявку' })).not.toBeInTheDocument()
  })

  it('loads a newly selected request before opening its context actions', async () => {
    const rkMethod = LNK_METHODS.find((method) => method.code === 'РК')!
    const { onChangeRequest, rerenderDialog } = renderDialog()

    fireEvent.contextMenu(screen.getByRole('button', { name: /Заявка-002/ }))

    expect(onChangeRequest).toHaveBeenCalledWith(fixedRequest)
    expect(screen.queryByRole('button', { name: 'Изменить этап контроля' })).not.toBeInTheDocument()

    const loadedRow = {
      id: 2,
      joint: 'F2',
      line: 'Линия-2',
      rkRequest: fixedRequest.name,
      rkRequestDate: fixedRequest.date,
      rkResult: 'годен',
      systemDocumentIds: { rkRequest: 77 },
    } as WeldRow
    rerenderDialog({
      requestName: fixedRequest.name,
      requestDate: fixedRequest.date,
      allRows: [loadedRow],
      requestRows: [loadedRow],
      requestMethods: [rkMethod],
    })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Открыть заявку' })).toBeVisible())
    expect(screen.queryByRole('button', { name: /Изменить этап/ })).not.toBeInTheDocument()

  })
})

function openEditors() {
  for (const button of screen.queryAllByRole('button', { name: 'Редактировать' })) fireEvent.click(button)
}

vi.mock('@/lib/use-document-position-change', () => ({ useDocumentPositionChange: () => ({ save }: { save: () => void }) => save() }))
vi.mock('@/components/system-document-date-editor', () => ({ SystemDocumentDateEditor: ({ label, mode }: { label: string; mode?: string }) => <div data-testid={mode === 'name' ? 'document-name-editor' : 'document-date-editor'}>{label}</div> }))

const render = (ui: import('react').ReactNode, options?: import('@testing-library/react').RenderOptions) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return baseRender(ui, { wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>, ...options })
}
vi.mock('@/lib/use-system-document-context', () => ({
  useSystemDocumentContext: () => ({ data: { rows: [{ id: 1 }, { id: 2 }], sourcePositions: [] }, isPending: false, isError: false }),
}))
vi.mock('@/lib/system-document-storage', () => ({ loadWorkflowDocumentHistoryGrid: async () => ({ rows: [], total: 0 }) }))
