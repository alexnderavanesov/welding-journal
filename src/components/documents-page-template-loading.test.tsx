import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DocumentsPage } from '@/components/documents-page'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { StoredDocumentTemplate } from '@/lib/document-template-storage'
import { DOCUMENT_TEMPLATE_STORAGE_EVENT } from '@/lib/document-storage-events'

const { loadTemplate, generationRows, saveDocuments, preview } = vi.hoisted(() => ({
  loadTemplate: vi.fn(), generationRows: vi.fn(), saveDocuments: vi.fn(), preview: vi.fn(),
}))

// Exercise template readiness and the exact selection passed between the two RPCs.
vi.mock('@/lib/document-template-storage', async original => ({
  ...await original<typeof import('@/lib/document-template-storage')>(),
  loadDocumentTemplate: loadTemplate,
  createWeldingJournalDocumentPreview: preview,
}))
vi.mock('@/server/weld-read-api', () => ({ getDocumentGenerationData: generationRows, getDocumentGenerationScopeOptions: async () => ({ projects: ['Проект'], subtitles: ['Шифр'], lines: ['L1', 'L2'] }) }))
vi.mock('@/components/documents-history-grid', () => ({ DocumentsHistoryGrid: () => <div data-testid="template-history-grid" /> }))
vi.mock('@/lib/use-system-document-template-availability', () => ({ useSystemDocumentTemplateAvailability: () => new Set() }))
vi.mock('@/lib/security-context', () => ({
  useAccess: () => ({ can: () => true }),
  useSecurityGuard: () => ({ requireDeletePassword: async () => true, requireDocumentGenerationPassword: async () => true }),
}))
vi.mock('@/lib/confirm-action-context', () => ({ useConfirmAction: () => async () => false }))
vi.mock('@/lib/generated-document-storage', () => ({
  saveGeneratedSelection: saveDocuments,
  deleteGeneratedDocument: vi.fn(), downloadGeneratedDocument: vi.fn(), downloadGeneratedDocumentArchive: vi.fn(),
  loadGeneratedDocumentHistoryGrid: vi.fn(), loadGeneratedDocumentHistoryFilterOptions: vi.fn(), loadGeneratedDocumentRows: vi.fn(),
}))
vi.mock('@/lib/system-document-storage', () => ({
  createCurrentSystemDocumentBlob: vi.fn(), downloadSystemDocument: vi.fn(), loadSystemDocumentHistoryGrid: vi.fn(),
  loadSystemDocumentHistoryFilterOptions: vi.fn(), loadSystemDocumentRows: vi.fn(), createSystemDocumentPreviewRecord: vi.fn(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline })
  return { promise, resolve, reject }
}

const splitModes = new Map<string, 'project' | 'line'>()
function template(id: 'weldingJournal' | 'checklist' | 'zni', version: string, splitMode: 'project' | 'line'): StoredDocumentTemplate {
  splitModes.set(version, splitMode)
  return { id, version, fileName: `${id}-${version}.xlsx`, fileType: 'xlsx', fileSize: 1,
    uploadedAt: '2026-11-01T00:00:00.000Z', fileData: new ArrayBuffer(1), fields: [], markerCount: 0, locations: [], warnings: [],
    options: { [id]: { officialOnly: false, goodOnly: false, actualOnly: false, splitMode } } }
}

const clients: QueryClient[] = []
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  clients.push(client)
  return render(<QueryClientProvider client={client}><DocumentsPage welderStamps={[]} /></QueryClientProvider>)
}
const generate = () => screen.getByRole('button', { name: /^(?:Сформировать(?: \(\d+\))?|Обновляю)$/ })
const tab = (name: 'История' | 'Формирование') => fireEvent.click(screen.getByRole('tab', { name }))

describe('DocumentsPage template readiness', () => {
  beforeEach(() => {
    window.localStorage.clear(); window.sessionStorage.clear()
    splitModes.clear()
    loadTemplate.mockReset(); generationRows.mockReset(); saveDocuments.mockReset(); preview.mockReset()
    loadTemplate.mockResolvedValue(undefined)
    preview.mockResolvedValue(null)
    saveDocuments.mockResolvedValue({ count: 1, firstTitle: 'ЖСР' })
    const now = new Date(), month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
    generationRows.mockImplementation(async ({ data }) => ({
      rows: [1, 2].map(id => ({ id, rowVersion: `v${id}`, projectTitle: 'Проект', subtitleCode: 'Шифр', line: `L${id}`,
        joint: `F${id}`, weldDate: month, officiality: 'действующий', revisionActuality: 'актуальная', wdi: 1 })) as WeldRow[],
      totalRows: 2, groupCount: splitModes.get(data.templateVersion) === 'line' ? 2 : 1, wdiTotal: 2, firstTitle: 'Тест', revision: 'preview-version',
    }))
  })
  afterEach(() => { for (const client of clients.splice(0)) client.clear() })

  it('protects edits to the manual name until restored or successfully generated', async () => {
    open(); tab('Формирование')
    await waitFor(() => expect(generate()).toBeEnabled())
    const field = screen.getByRole('textbox', { name: 'Название документа' })
    const enter = (value: string) => fireEvent.change(field, { target: { value } })
    const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    enter('Черновик')
    expect(canUnload()).toBe(false)
    enter('')
    expect(canUnload()).toBe(true)
    enter('ЖСР 17')
    fireEvent.click(generate())
    await waitFor(() => expect(saveDocuments).toHaveBeenCalledOnce())
    await waitFor(() => expect(canUnload()).toBe(true))
    enter('ЖСР 18')
    expect(canUnload()).toBe(false)
    enter('ЖСР 17')
    expect(canUnload()).toBe(true)
  })

  it('distinguishes a failed source read from an empty period and retries the same selection', async () => {
    generationRows.mockRejectedValueOnce(new Error('Source unavailable'))
    open(); tab('Формирование')
    await screen.findByRole('alert')
    expect(screen.queryByText(/За выбранный период сваренных стыков не найдено/)).not.toBeInTheDocument()
    expect(screen.queryByText(/показаны первые 0 из 0/)).not.toBeInTheDocument()
    expect(generate()).toBeDisabled()
    const request = generationRows.mock.calls[0][0]
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }))
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(generationRows).toHaveBeenLastCalledWith(request)
    expect(screen.getByText(/показаны первые 2 из 2/)).toBeVisible()
    expect(saveDocuments).not.toHaveBeenCalled()
  })

  it('does not load a file for history, and waits for a fresh template on every entry to generation', async () => {
    const first = deferred<StoredDocumentTemplate>(), reopened = deferred<StoredDocumentTemplate>()
    loadTemplate.mockReturnValueOnce(first.promise).mockReturnValueOnce(reopened.promise)
    open()
    expect(screen.getByTestId('template-history-grid')).toBeVisible()
    expect(loadTemplate).not.toHaveBeenCalled()
    act(() => window.dispatchEvent(new Event(DOCUMENT_TEMPLATE_STORAGE_EVENT)))
    expect(loadTemplate).not.toHaveBeenCalled()
    tab('Формирование')
    await waitFor(() => expect(loadTemplate).toHaveBeenCalledTimes(1))
    expect(generationRows).not.toHaveBeenCalled()
    expect(loadTemplate).toHaveBeenCalledWith('weldingJournal')
    expect(generate()).toBeDisabled()
    fireEvent.click(generate())
    expect(saveDocuments).not.toHaveBeenCalled()
    await act(async () => first.resolve(template('weldingJournal', 'first', 'project')))
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(generate()).toHaveTextContent(/^Сформировать$/)
    tab('История')
    act(() => window.dispatchEvent(new Event(DOCUMENT_TEMPLATE_STORAGE_EVENT)))
    expect(loadTemplate).toHaveBeenCalledTimes(1)
    tab('Формирование')
    expect(loadTemplate).toHaveBeenCalledTimes(2)
    expect(generate()).toBeDisabled()
    await act(async () => reopened.resolve(template('weldingJournal', 'reopened', 'line')))
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(generate()).toHaveTextContent('Сформировать (2)')
    fireEvent.click(generate())
    await waitFor(() => expect(saveDocuments).toHaveBeenCalledTimes(1))
    expect(saveDocuments.mock.calls[0][0]).toMatchObject({ selection: { type: 'weldingJournal', templateVersion: 'reopened' }, revision: 'preview-version' })
  })

  it('cannot generate a new document type using the previous template while its own file is still loading', async () => {
    const checklist = deferred<StoredDocumentTemplate>(), zni = deferred<StoredDocumentTemplate>()
    loadTemplate.mockImplementation((id: string) => id === 'checklist' ? checklist.promise : id === 'zni' ? zni.promise
      : Promise.resolve(template('weldingJournal', 'journal', 'project')))
    open(); tab('Формирование')
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(generate()).toHaveTextContent(/^Сформировать$/)
    fireEvent.click(screen.getByRole('button', { name: 'Чек-лист' }))
    await waitFor(() => expect(loadTemplate).toHaveBeenCalledWith('checklist'))
    // The row query is already warm: file readiness, not row loading, must
    // guard this change. The old default project split would save one file.
    expect(generate()).toBeDisabled()
    fireEvent.click(generate())
    expect(saveDocuments).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'ЗНИ' }))
    await waitFor(() => expect(loadTemplate).toHaveBeenCalledWith('zni'))
    await act(async () => checklist.resolve(template('checklist', 'late', 'project')))
    expect(generate()).toBeDisabled()
    expect(screen.queryByText('checklist-late.xlsx')).not.toBeInTheDocument()
    await act(async () => zni.resolve(template('zni', 'current', 'line')))
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(generate()).toHaveTextContent('Сформировать (2)')
    fireEvent.click(generate())
    await waitFor(() => expect(saveDocuments).toHaveBeenCalledTimes(1))
    expect(saveDocuments.mock.calls[0][0]).toMatchObject({ selection: { type: 'zni', templateVersion: 'current' }, revision: 'preview-version' })
  })

  it('does not let an older template notification response overwrite the latest loaded options', async () => {
    const older = deferred<StoredDocumentTemplate>(), newer = deferred<StoredDocumentTemplate>()
    loadTemplate.mockResolvedValueOnce(template('weldingJournal', 'initial', 'project'))
      .mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    open(); tab('Формирование')
    await waitFor(() => expect(generate()).toBeEnabled())
    act(() => window.dispatchEvent(new Event(DOCUMENT_TEMPLATE_STORAGE_EVENT)))
    expect(generate()).toBeDisabled()
    act(() => window.dispatchEvent(new Event(DOCUMENT_TEMPLATE_STORAGE_EVENT)))
    await act(async () => newer.resolve(template('weldingJournal', 'newer', 'line')))
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(generate()).toHaveTextContent('Сформировать (2)')
    await act(async () => older.resolve(template('weldingJournal', 'older', 'project')))
    expect(screen.getByText('weldingJournal-newer.xlsx')).toBeInTheDocument()
    expect(generate()).toHaveTextContent('Сформировать (2)')
    fireEvent.click(generate())
    await waitFor(() => expect(saveDocuments).toHaveBeenCalledTimes(1))
    expect(saveDocuments.mock.calls[0][0].selection.templateVersion).toBe('newer')
  })

  it('keeps the built-in form available when the completed read confirms that no custom template exists', async () => {
    loadTemplate.mockResolvedValue(undefined)
    open(); tab('Формирование')
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(screen.getByText('Системная форма')).toBeInTheDocument()
    fireEvent.click(generate())
    await waitFor(() => expect(saveDocuments).toHaveBeenCalledTimes(1))
    expect(saveDocuments.mock.calls[0][0]).toMatchObject({ selection: { type: 'weldingJournal', templateVersion: null }, revision: 'preview-version' })
  })

  it('falls back after a rejected template read and retries the current file on the next entry', async () => {
    const failed = deferred<StoredDocumentTemplate>()
    loadTemplate.mockReturnValueOnce(failed.promise).mockResolvedValueOnce(template('weldingJournal', 'recovered', 'line'))
    open(); tab('Формирование')
    await waitFor(() => expect(loadTemplate).toHaveBeenCalledTimes(1))
    expect(generationRows).not.toHaveBeenCalled()
    expect(generate()).toBeDisabled()
    fireEvent.click(generate())
    expect(saveDocuments).not.toHaveBeenCalled()
    await act(async () => failed.reject(new Error('Template read failed')))
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(screen.getByText('Системная форма')).toBeInTheDocument()
    expect(generate()).toHaveTextContent(/^Сформировать$/)
    fireEvent.click(generate())
    await waitFor(() => expect(saveDocuments).toHaveBeenCalledTimes(1))
    expect(saveDocuments.mock.calls[0][0]).toMatchObject({ selection: { type: 'weldingJournal', templateVersion: undefined }, revision: 'preview-version' })
    tab('История'); tab('Формирование')
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(loadTemplate).toHaveBeenCalledTimes(2)
    expect(screen.getByText('weldingJournal-recovered.xlsx')).toBeInTheDocument()
    expect(generate()).toHaveTextContent('Сформировать (2)')
  })

  it('releases template notifications on unmount and ignores the old pending file after reopening', async () => {
    const abandoned = deferred<StoredDocumentTemplate>(), reopened = deferred<StoredDocumentTemplate>()
    loadTemplate.mockReturnValueOnce(abandoned.promise).mockReturnValueOnce(reopened.promise)
    const first = open(); tab('Формирование')
    await waitFor(() => expect(loadTemplate).toHaveBeenCalledTimes(1))
    expect(generationRows).not.toHaveBeenCalled()
    expect(generate()).toBeDisabled()
    first.unmount()
    act(() => window.dispatchEvent(new Event(DOCUMENT_TEMPLATE_STORAGE_EVENT)))
    expect(loadTemplate).toHaveBeenCalledTimes(1)
    open()
    expect(screen.getByTestId('template-history-grid')).toBeVisible()
    expect(loadTemplate).toHaveBeenCalledTimes(1)
    tab('Формирование')
    expect(loadTemplate).toHaveBeenCalledTimes(2)
    await act(async () => abandoned.resolve(template('weldingJournal', 'abandoned', 'project')))
    expect(generate()).toBeDisabled()
    expect(screen.queryByText('weldingJournal-abandoned.xlsx')).not.toBeInTheDocument()
    expect(preview).not.toHaveBeenCalled()
    expect(saveDocuments).not.toHaveBeenCalled()
    await act(async () => reopened.resolve(template('weldingJournal', 'fresh', 'line')))
    await waitFor(() => expect(generate()).toBeEnabled())
    expect(screen.getByText('weldingJournal-fresh.xlsx')).toBeInTheDocument()
    expect(generate()).toHaveTextContent('Сформировать (2)')
    fireEvent.click(generate())
    await waitFor(() => expect(saveDocuments).toHaveBeenCalledTimes(1))
    expect(saveDocuments.mock.calls[0][0]).toMatchObject({ selection: { type: 'weldingJournal', templateVersion: 'fresh' }, revision: 'preview-version' })
  })
})
