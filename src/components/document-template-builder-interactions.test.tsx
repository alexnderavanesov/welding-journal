import type { ReactElement } from 'react'
import { ConfirmActionProvider } from '@/lib/confirm-action-context'
import { cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const readWorkbookPreviewMock = vi.hoisted(() => vi.fn())

vi.mock('@/lib/document-template-storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/document-template-storage')>()
  return {
    ...actual,
    readDocumentTemplateWorkbookPreview: readWorkbookPreviewMock,
  }
})

import { DocumentTemplateBuilder } from '@/components/document-template-builder'
import type {
  DocumentTemplateConstructorConfig,
  DocumentTemplateWorkbookPreview,
  StoredDocumentTemplate,
} from '@/lib/document-template-storage'

const preview: DocumentTemplateWorkbookPreview = {
  sheetNames: ['Лист 1'],
  sheetName: 'Лист 1',
  startRow: 1,
  startColumn: 1,
  rowCount: 1,
  columnCount: 2,
  cells: [
    { address: 'A1', row: 1, column: 1, value: '', rowSpan: 1, columnSpan: 1, style: {} },
    { address: 'B1', row: 1, column: 2, value: '', rowSpan: 1, columnSpan: 1, style: {} },
  ],
  hiddenCells: [],
  columnWidths: [18, 18],
  rowHeights: [24],
  truncated: false,
}

function createTemplate(
  id: StoredDocumentTemplate['id'],
  fileName: string,
  constructorConfig?: DocumentTemplateConstructorConfig,
): StoredDocumentTemplate {
  return {
    id,
    fileName,
    fileType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    fileSize: 1,
    uploadedAt: '2026-09-02T00:00:00.000Z',
    sheetNames: ['Лист 1'],
    fields: [],
    markerCount: 0,
    locations: [],
    warnings: [],
    fileData: new ArrayBuffer(0),
    constructorConfig,
  }
}

function createConfiguredTemplate() {
  return createTemplate('weldingJournal', 'ЖСР.xlsx', {
    version: 1,
    sheetName: 'Лист 1',
    repeatRow: 1,
    repeatRowEnd: 1,
    repeatMode: 'rows',
    bindings: [
      {
        cell: 'A1',
        mode: 'row',
        parts: [
          { field: 'joint', prefix: 'Стык ', suffix: '.', lineBreakAfter: true },
          { field: 'd1', numericOperation: 'min', compareField: 'd2', multiplier: '3,14' },
        ],
        uniqueParts: false,
        emptyMode: 'custom',
        emptyText: 'нет данных',
        filledMode: 'custom',
        filledText: 'готово',
      },
    ],
    nameConfig: { parts: [{ type: 'text', text: 'ЖСР' }] },
  })
}

beforeEach(() => {
  window.localStorage.clear()
  readWorkbookPreviewMock.mockReset()
  readWorkbookPreviewMock.mockResolvedValue(preview)
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('document template builder cell clipboard', () => {
  it('offers a field immediately for an empty assignment and identifies the unfinished cell', async () => {
    const template = createConfiguredTemplate()
    template.constructorConfig!.bindings = [{ cell: 'A1', mode: 'row', parts: [] }]
    const save = vi.fn().mockResolvedValue(true)
    render(<DocumentTemplateBuilder template={template} onClose={vi.fn()} onSave={save} />)
    await screen.findByLabelText('Ячейка A1')
    expect(screen.getAllByText(/Ячейка A1: выберите поле/).length).toBeGreaterThan(0)
    fireEvent.change(screen.getByRole('combobox', { name: 'Поле для заполнения ячейки' }), { target: { value: 'joint' } })
    expect(screen.queryByText(/Ячейка A1: выберите поле/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить конструктор' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ bindings: [expect.objectContaining({ cell: 'A1', parts: [{ field: 'joint' }] })] })))
  })
  it.each(['lnkConclusionVik', 'tvmtConclusion', 'pstoConclusion', 'layeredVikEdges', 'weldingJournal'] as const)('shows only the specialist fields appropriate to %s', async id => {
    render(<DocumentTemplateBuilder template={{ ...createConfiguredTemplate(), id }} onClose={vi.fn()} onSave={vi.fn()} />)
    await screen.findByLabelText('Ячейка A1')
    const groups = document.querySelectorAll('optgroup[label="Специалисты документа"]')
    if (id === 'weldingJournal') { expect(groups).toHaveLength(0); return }
    expect(groups.length).toBeGreaterThan(0)
    for (const group of groups) {
      expect(group.children).toHaveLength(6)
      expect(group.textContent).toContain('Клеймо специалиста')
      expect(group.textContent).toContain(id === 'pstoConclusion' ? 'Оператор-термист — ФИО' : 'Провёл контроль — ФИО')
      expect(group.textContent).not.toContain(id === 'pstoConclusion' ? 'Провёл контроль' : 'Оператор-термист')
    }
  })
  it('copies with the context menu and pastes into another template', async () => {
    const sourceView = render(
      <DocumentTemplateBuilder
        template={createConfiguredTemplate()}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    )
    const sourceDialog = await screen.findByRole('dialog')
    const sourceCell = await within(sourceDialog).findByLabelText('Ячейка A1')

    fireEvent.contextMenu(sourceCell, { clientX: 20, clientY: 20 })
    fireEvent.click(screen.getByRole('button', { name: /Копировать содержимое/ }))
    sourceView.unmount()

    const onSave = vi.fn().mockResolvedValue(false)
    render(
      <DocumentTemplateBuilder
        template={createTemplate('checklist', 'Чек-лист.xlsx')}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    )
    const targetDialog = await screen.findByRole('dialog')
    const targetCell = await within(targetDialog).findByLabelText('Ячейка B1')

    fireEvent.contextMenu(targetCell, { clientX: 40, clientY: 40 })
    const pasteButton = screen.getByRole('button', { name: /Вставить содержимое/ })
    expect(pasteButton).toBeEnabled()
    expect(pasteButton).toHaveTextContent('Из A1 · ЖСР.xlsx')
    fireEvent.click(pasteButton)
    fireEvent.click(within(targetDialog).getByRole('button', { name: 'Сохранить конструктор' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    const savedConfig = onSave.mock.calls[0][0] as DocumentTemplateConstructorConfig
    expect(savedConfig.bindings).toEqual([
      expect.objectContaining({
        cell: 'B1',
        mode: 'row',
        parts: [
          { field: 'joint', prefix: 'Стык ', suffix: '.', lineBreakAfter: true },
          { field: 'd1', numericOperation: 'min', compareField: 'd2', multiplier: '3,14' },
        ],
        uniqueParts: false,
        emptyMode: 'custom',
        emptyText: 'нет данных',
        filledMode: 'custom',
        filledText: 'готово',
      }),
    ])
  })

  it.each([
    { copy: 'c', paste: 'v', metaKey: true },
    { copy: 'с', paste: 'м', ctrlKey: true },
  ])('supports $copy/$paste shortcuts while a workbook cell is focused', async ({ copy, paste, ...modifier }) => {
    const onSave = vi.fn().mockResolvedValue(false)
    render(
      <DocumentTemplateBuilder
        template={createConfiguredTemplate()}
        onClose={vi.fn()}
        onSave={onSave}
      />,
    )
    const dialog = await screen.findByRole('dialog')
    const sourceCell = await within(dialog).findByLabelText('Ячейка A1')
    const targetCell = within(dialog).getByLabelText('Ячейка B1')

    fireEvent.click(sourceCell)
    fireEvent.keyDown(sourceCell, { key: copy, ...modifier })
    fireEvent.click(targetCell)
    fireEvent.keyDown(targetCell, { key: paste, ...modifier })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Сохранить конструктор' }))

    await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
    const savedConfig = onSave.mock.calls[0][0] as DocumentTemplateConstructorConfig
    expect(savedConfig.bindings.map((binding) => binding.cell).sort()).toEqual(['A1', 'B1'])
    expect(savedConfig.bindings.find((binding) => binding.cell === 'B1')?.parts).toEqual(
      savedConfig.bindings.find((binding) => binding.cell === 'A1')?.parts,
    )
  })

  it('keeps ordinary text-field copy and paste untouched', async () => {
    render(
      <DocumentTemplateBuilder
        template={createConfiguredTemplate()}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    )
    const dialog = await screen.findByRole('dialog')
    await within(dialog).findByText('Содержимое ячейки')
    const textInput = within(dialog).getAllByPlaceholderText(/Например: ст\./)[0]
    fireEvent.keyDown(textInput, { key: 'c', metaKey: true })

    expect(window.localStorage.length).toBe(0)
  })
})

function render(ui: ReactElement) { return rtlRender(<ConfirmActionProvider>{ui}</ConfirmActionProvider>) }

it('keeps both assemblies and the active family when moving a configured repeat row', async () => {
  const template = createConfiguredTemplate()
  const binding = { ...template.constructorConfig!.bindings[0], cell: 'A4' }
  template.id = 'lnkConclusionVik'
  template.constructorConfig = { ...template.constructorConfig!, repeatRow: 4, repeatRowEnd: 4,
    bindings: [binding, { cell: 'A1', mode: 'summary', field: 'line' }] }
  const rows = [1, 2, 3, 4]
  readWorkbookPreviewMock.mockResolvedValue({ ...preview, rowCount: rows.length,
    cells: rows.flatMap(row => preview.cells.filter(cell => row !== 2 || cell.column !== 1)
      .map(cell => ({ ...cell, row, address: cell.address.replace('1', String(row)), rowSpan: row === 1 && cell.column === 1 ? 2 : 1 }))),
    hiddenCells: ['A2'], rowHeights: rows.map(() => 24) })
  const save = vi.fn()
  render(<DocumentTemplateBuilder template={template} onSave={save} onClose={vi.fn()} />)
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Разное заполнение для С/У и Т' }))
  const prefix = () => screen.getAllByLabelText('Текст перед')[0]
  fireEvent.change(prefix(), { target: { value: 'Опора № ' } })
  const rowHeader = (row: number) => screen.getByRole('button', { name: String(row) })
  fireEvent.click(rowHeader(1))
  expect(rowHeader(4)).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText(/A1.*уже настроена/)).toBeVisible()
  fireEvent.click(rowHeader(2))
  expect(rowHeader(4)).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByText(/A2.*объединённой/)).toBeVisible()
  fireEvent.click(rowHeader(3))
  expect(rowHeader(3)).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('heading', { name: 'Содержимое ячейки для стыков Т' })).toBeVisible()
  expect(prefix()).toHaveValue('Опора № ')
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить конструктор' }))
  await waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(save.mock.calls[0][0].bindings).toEqual(expect.arrayContaining([
    expect.objectContaining({ cell: 'A1', field: 'line' }),
    expect.objectContaining({ cell: 'A3', parts: binding.parts,
      supportContent: expect.objectContaining({ parts: [expect.objectContaining({ prefix: 'Опора № ' }), binding.parts![1]] }) }),
  ]))
})

it('copies the complete C/U assembly into T and edits its parts independently', async () => {
  const template = { ...createConfiguredTemplate(), id: 'lnkConclusionVik' as const }
  const save = vi.fn()
  render(<DocumentTemplateBuilder template={template} onSave={save} onClose={vi.fn()} />)
  const toggle = await screen.findByRole('checkbox', { name: 'Разное заполнение для С/У и Т' })
  expect(toggle).not.toBeChecked()
  expect(screen.queryByRole('group', { name: 'Вариант заполнения' })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Содержимое ячейки' })).toBeVisible()
  fireEvent.click(toggle)
  const variants = screen.getByRole('group', { name: 'Вариант заполнения' })
  expect(within(variants).getByRole('button', { pressed: true })).toHaveAccessibleName('Т')
  expect(screen.getByRole('heading', { name: 'Содержимое ячейки для стыков Т' })).toBeVisible()
  const prefix = () => screen.getAllByLabelText('Текст перед')[0]
  expect(prefix()).toHaveValue('Стык ')
  fireEvent.change(prefix(), { target: { value: 'Опора № ' } })
  fireEvent.click(within(variants).getByRole('button', { name: 'С/У' }))
  expect(within(variants).getByRole('button', { pressed: true })).toHaveAccessibleName('С/У')
  expect(screen.getByRole('heading', { name: 'Содержимое ячейки для стыков С/У' })).toBeVisible()
  expect(prefix()).toHaveValue('Стык ')
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить конструктор' }))
  await waitFor(() => expect(save).toHaveBeenCalled())
  const binding = save.mock.calls[0][0].bindings[0]
  expect(binding.parts[0].prefix).toBe('Стык ')
  expect(binding.supportContent.parts[0]).toMatchObject({ prefix: 'Опора № ', lineBreakAfter: true })
  expect(binding.supportContent.parts[1]).toEqual(binding.parts[1])
})

it('opens the exact joint-family variant when a formula has an error', async () => {
  const template = createConfiguredTemplate()
  template.id = 'lnkConclusionVik'
  template.constructorConfig!.bindings[0].supportContent = {
    parts: [{ field: 'd1', numericOperation: 'min' }],
  }
  render(<DocumentTemplateBuilder template={template} onSave={vi.fn()} onClose={vi.fn()} />)
  await screen.findByLabelText('Ячейка A1')
  expect(screen.getByRole('heading', { name: 'Содержимое ячейки для стыков С/У' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: /A1.*Т.*выберите второе числовое поле/ }))
  expect(screen.getByRole('heading', { name: 'Содержимое ячейки для стыков Т' })).toBeVisible()
})
