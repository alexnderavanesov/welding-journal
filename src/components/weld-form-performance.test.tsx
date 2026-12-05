import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { WeldForm, getWeldFormFieldStatusKeys, getWeldFormTabForField } from '@/components/weld-form'
import { WeldFormField } from '@/components/weld-form-field'
import { FIELD_BY_KEY, type WeldFieldKey, type WeldInput } from '@/lib/weld-fields'
import { ConfirmActionProvider } from '@/lib/confirm-action-context'

vi.mock('@/lib/security-context', () => ({ useAccess: () => ({ can: () => true }), useSecurityGuard: () => ({ requireEditPassword: vi.fn() }) }))

describe('weld form input performance', () => {
  it('guards only operator edits after the line program supplies its defaults', async () => {
    HTMLElement.prototype.scrollTo = vi.fn()
    const identity = { projectTitle: 'Проект', subtitleCode: 'Шифр', line: 'L1' }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['line-program', 'identity', identity], { ...identity, id: 9, groupName: 'A', category: 'II', weldControlPercent: '10' })
    const close = vi.fn()
    const form = render(<QueryClientProvider client={client}><ConfirmActionProvider>
      <WeldForm value={{ ...identity, id: 1, joint: 'F1' }} onSave={vi.fn()} onCancel={close} />
    </ConfirmActionProvider></QueryClientProvider>)
    try {
      await waitFor(() => expect(screen.getByRole('textbox', { name: 'Группа трубопровода' })).toHaveValue('A'))
      const cancel = screen.getByRole('button', { name: 'Отмена' })
      fireEvent.click(cancel)
      expect(close).toHaveBeenCalledTimes(1)
      const discardDialog = { name: 'Закрыть без сохранения?' }
      expect(screen.queryByRole('dialog', discardDialog)).not.toBeInTheDocument()
      const field = screen.getByRole('textbox', { name: 'Изометрия' })
      fireEvent.change(field, { target: { value: 'ISO-1' } })
      fireEvent.click(cancel)
      const dialog = screen.getByRole('dialog', discardDialog)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Остаться' }))
      expect(close).toHaveBeenCalledTimes(1)
      expect(field).toHaveValue('ISO-1')
      fireEvent.change(field, { target: { value: '' } })
      fireEvent.click(cancel)
      expect(screen.queryByRole('dialog', discardDialog)).not.toBeInTheDocument()
      expect(close).toHaveBeenCalledTimes(2)
    } finally { form.unmount() }
  })
  it('selects the complete line identity and reopens choices without requiring a blur', () => {
    function Harness() {
      const [draft, setDraft] = useState<WeldInput>({ line: 'L1', isometry: 'KEEP' })
      return <>
        <WeldFormField field={FIELD_BY_KEY.get('line')!} draft={draft} setDraft={setDraft} fieldRefs={{ current: {} }}
          suggestionRows={[{ line: 'L1', projectTitle: 'Проект', subtitleCode: 'A' }, { line: 'L1', projectTitle: 'Проект', subtitleCode: 'B' }]} />
        <output>{`${draft.projectTitle}|${draft.subtitleCode}|${draft.isometry}`}</output>
      </>
    }
    renderWithQueryClient(<Harness />)
    const input = screen.getByRole('textbox', { name: 'Линия' })
    fireEvent.focus(input)
    fireEvent.click(screen.getByRole('button', { name: /^L1\s*Проект: Проект · Шифр: A$/ }))
    expect(screen.getByText('Проект|A|KEEP')).toBeVisible()
    fireEvent.click(input)
    fireEvent.click(screen.getByRole('button', { name: /^L1\s*Проект: Проект · Шифр: B$/ }))
    expect(screen.getByText('Проект|B|KEEP')).toBeVisible()
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(screen.getByRole('button', { name: /^L1\s*Проект: Проект · Шифр: A$/ })).toBeVisible()
  })

  it('closes the weld editor with one Escape even when a text suggestion is open', () => {
    HTMLElement.prototype.scrollTo = vi.fn()
    const onCancel = vi.fn(), onSave = vi.fn()
    renderWithQueryClient(<WeldForm value={{ id: 1, joint: 'F1', line: 'L1' }}
      suggestionRows={[{ id: 2, line: 'L1', joint: 'F2' }]} onSave={onSave} onCancel={onCancel} />)
    const line = screen.getByRole('textbox', { name: 'Линия' })
    fireEvent.focus(line)
    expect(screen.getByRole('button', { name: /^L1/ })).toBeVisible()
    fireEvent.keyDown(line, { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('updates assignment availability on officiality/actuality transitions through the memoized field', () => {
    const field = FIELD_BY_KEY.get('hasUzk')!
    const fieldRefs = { current: {} }
    const setDraft = vi.fn()
    const control = (draft: WeldInput) => <QueryClientProvider client={client}><WeldFormField field={field} draft={draft} setDraft={setDraft} fieldRefs={fieldRefs} /></QueryClientProvider>
    const client = new QueryClient()
    const view = render(control({ id: 1, hasUzk: 'да', officiality: 'неофициальный' }))
    expect(screen.getByRole('textbox', { name: field.label })).toHaveAttribute('readonly')
    expect(screen.queryByRole('button', { name: 'Да' })).not.toBeInTheDocument()
    view.rerender(control({ id: 1, hasUzk: 'да', revisionActuality: 'не актуален' }))
    expect(screen.getByRole('textbox', { name: field.label })).toHaveAttribute('readonly')
    view.rerender(control({ id: 1, hasUzk: 'да' }))
    expect(screen.getByRole('button', { name: 'Да' })).toBeEnabled()
    expect(setDraft).not.toHaveBeenCalled()
  })
  it.each([
    { rkConclusion: 'Заключение', rkResult: 'годен' },
    { preHeatTreatmentControls: [{ method: 'РК', requestName: 'До ТО', result: 'вырез' }] },
    { duplicateControls: [{ method: 'РК', conclusion: 'Дубль' }] },
  ])('disables clearing and cancellation of a factual assignment immediately: %j', history => {
    renderWithQueryClient(<WeldFormField field={FIELD_BY_KEY.get('hasRk')!} draft={{ id: 1, hasRk: 'да', ...history } as WeldInput} setDraft={vi.fn()} fieldRefs={{ current: {} }} />)
    expect(screen.getByRole('button', { name: 'Пусто' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Пусто' })).toHaveTextContent('есть выполненная работа')
    expect(screen.getByRole('button', { name: 'Отменен' })).toBeDisabled()
  })
  it('confirms cancellation of unperformed requested work', () => {
    HTMLElement.prototype.scrollTo = vi.fn()
    const onSave = vi.fn()
    renderWithQueryClient(<ConfirmActionProvider><WeldForm value={{
      id: 1, joint: 'F1', hasRk: 'да', rkRequest: 'Заявка РК',
      rkResult: 'ожидает НК',
    }} onSave={onSave} onCancel={vi.fn()} suggestionRows={[]} /></ConfirmActionProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Назначение контроля' }))
    const rk = screen.getByText('Назначение РК').parentElement!
    fireEvent.click(within(rk).getByRole('button', { name: /Отменен/ }))
    fireEvent.change(within(rk).getByLabelText('Основание или документ для назначения контроля'), { target: { value: 'ТР-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByText('Сохранить изменения назначений?')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к редактированию' }))
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить и сохранить' }))
    expect(onSave).toHaveBeenCalledOnce()
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({
      hasRk: 'отменен', rkRequest: 'Заявка РК', rkResult: 'ожидает НК',
    }))
  })

  it('maps the control basis summary to the control assignment tab', () => {
    expect(getWeldFormTabForField('controlBasisSummary')).toBe('control')
  })

  it('counts only changed visible fields while editing', () => {
    const fieldsByGroup = [
      {
        fields: [
          { key: 'projectTitle' as const },
          { key: 'line' as const },
        ],
      },
    ]

    const changedKeys = getWeldFormFieldStatusKeys(
      { projectTitle: 'Новый проект', line: '330-ATM-16-000' },
      { id: 1, projectTitle: 'Исходный проект', line: '330-ATM-16-000', joint: 'F18' },
      fieldsByGroup,
      true,
    )

    expect([...changedKeys]).toEqual(['projectTitle'])
  })

  it.each([['new', undefined], ['existing', 1]])('locks only shared line properties in the %s form', (_mode, id) => {
    HTMLElement.prototype.scrollTo = vi.fn()
    renderWithQueryClient(<WeldForm value={{ id, projectTitle: 'Проект', subtitleCode: 'Шифр', joint: 'F1' }} onSave={vi.fn()} onCancel={vi.fn()} />)
    // The floating report controls (z=60) must not overlap the form's Save button.
    expect(screen.getByRole('dialog').parentElement).toHaveClass('z-[70]')
    for (const label of ['Проект', 'Шифр']) {
      expect((screen.getByRole('textbox', { name: label }) as HTMLInputElement).readOnly).toBe(Boolean(id))
    }
    for (const label of ['Группа трубопровода', 'Категория трубопровода', 'Контроль швов, (%)']) {
      expect(screen.getByRole('textbox', { name: label })).toHaveAttribute('readonly')
    }
    for (const label of ['Линия', 'Изометрия', 'Номер листа', 'Номер ИЗМа']) {
      const input = screen.getByRole('textbox', { name: label })
      expect(input).not.toHaveAttribute('readonly')
      expect(input).toBeEnabled()
      fireEvent.change(input, { target: { value: '12' } })
      expect(input).toHaveValue('12')
    }
  })

  it.each([
    ['create', {}],
    ['edit', { id: 1, joint: 'S1' }],
  ])('keeps system-managed fields out of the %s form', (_mode, value) => {
    HTMLElement.prototype.scrollTo = vi.fn()

    const { unmount } = renderWithQueryClient(
      <WeldForm
        value={value}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    for (const label of [
      'Заявки',
      'Результат',
      'Заключения',
      'Документы',
      'Дата заявки ВИК',
      'Итоговый статус',
      'Задачи диспетчера',
      'ЖСР',
      'Чек-лист',
      'ЗНИ',
      'Внесен сварка',
      'Обновлен сварка',
    ]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }

    unmount()
  })

  it('does not scan suggestion rows until a suggestion field is opened', () => {
    const sourceRows = [{ responsible: 'Иванов', projectTitle: 'Проект' }] as WeldInput[]
    const iterate = vi.fn(() => sourceRows[Symbol.iterator]())
    const suggestionRows = {
      [Symbol.iterator]: iterate,
    } as unknown as readonly WeldInput[]
    const field = FIELD_BY_KEY.get('responsible')

    if (!field) throw new Error('Responsible field is missing')

    renderWithQueryClient(
      <WeldFormField
        field={field as typeof field & { key: WeldFieldKey }}
        draft={{ responsible: '' }}
        suggestionRows={suggestionRows}
        fieldRefs={{ current: {} }}
        setDraft={vi.fn()}
      />,
    )

    expect(iterate).not.toHaveBeenCalled()

    fireEvent.focus(screen.getByRole('textbox'))

    expect(iterate).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Иванов')).toBeInTheDocument()
  })

  it('creates no remote suggestion observers for closed or locally supplied fields', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const field = FIELD_BY_KEY.get('responsible')!
    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <WeldFormField field={field} draft={{ responsible: '' }} fieldRefs={{ current: {} }} setDraft={vi.fn()} />
      </QueryClientProvider>,
    )
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    rerender(
      <QueryClientProvider client={queryClient}>
        <WeldFormField field={field} draft={{ responsible: '' }} suggestionRows={[{ responsible: 'Иванов' }]} fieldRefs={{ current: {} }} setDraft={vi.fn()} />
      </QueryClientProvider>,
    )
    fireEvent.focus(screen.getByRole('textbox'))
    expect(screen.getByText('Иванов')).toBeInTheDocument()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('refreshes suggestions for the typed field after its debounced value catches up', () => {
    const field = FIELD_BY_KEY.get('responsible')!
    const refs = { current: {} }
    const setDraft = vi.fn()
    const sourceRows = [{ responsible: 'Иванов' }, { responsible: 'Петров' }]
    const client = new QueryClient()
    const view = (suggestionDraft: WeldInput) => (
      <QueryClientProvider client={client}>
        <WeldFormField field={field} draft={{ responsible: 'Пет' }} suggestionDraft={suggestionDraft}
          suggestionRows={sourceRows} fieldRefs={refs} setDraft={setDraft} />
      </QueryClientProvider>
    )
    const { rerender } = render(view({ responsible: 'Ива' }))
    fireEvent.focus(screen.getByRole('textbox'))
    rerender(view({ responsible: 'Пет' }))
    expect(screen.getByText('Петров')).toBeInTheDocument()
    expect(screen.queryByText('Иванов')).not.toBeInTheDocument()
  })

  it('keeps a control basis editable and preserves it when assignment state changes', () => {
    const field = FIELD_BY_KEY.get('hasRk')
    if (!field) throw new Error('RK assignment field is missing')

    function Harness() {
      const [draft, setDraft] = useState<WeldInput>({ hasRk: 'да', rkControlBasis: 'ТР №1' })
      return (
        <>
          <WeldFormField
            field={field as typeof field & { key: WeldFieldKey }}
            draft={draft}
            fieldRefs={{ current: {} }}
            setDraft={setDraft}
            controlPickerLayout="row"
          />
          <output>{`${draft.hasRk ?? ''}|${draft.rkControlBasis ?? ''}`}</output>
        </>
      )
    }

    renderWithQueryClient(<Harness />)

    const basisInput = screen.getByLabelText('Основание или документ для назначения контроля')
    expect(basisInput).toHaveValue('ТР №1')

    fireEvent.click(screen.getByRole('button', { name: /Отменен/ }))
    expect(screen.getByText('отменен|ТР №1')).toBeInTheDocument()
    expect(basisInput).toHaveValue('ТР №1')

    fireEvent.click(screen.getByRole('button', { name: /Дополнительный/ }))
    expect(screen.getByText('дополнительный|ТР №1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Пусто/ }))
    expect(screen.getByText('|ТР №1')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Да/ }))
    expect(screen.getByText('true|ТР №1')).toBeInTheDocument()

    fireEvent.change(basisInput, { target: { value: 'Пересогласование №2' } })
    expect(screen.getByText('true|Пересогласование №2')).toBeInTheDocument()
  })

  it('validates the latest draft synchronously when save is requested', () => {
    const onSave = vi.fn()
    window.scrollTo = vi.fn()
    HTMLElement.prototype.scrollTo = vi.fn()

    renderWithQueryClient(
      <WeldForm
        value={{ id: 1, joint: 'S1', responsible: 'исходное' }}
        getExternalSaveBlockReason={(draft) => (draft.responsible === 'запрещено' ? 'Проверка последнего значения' : null)}
        onSave={onSave}
        onCancel={vi.fn()}
      />,
    )

    fireEvent.change(screen.getByDisplayValue('исходное'), { target: { value: 'запрещено' } })
    fireEvent.keyDown(window, { key: 'Enter' })

    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByText('Проверка последнего значения')).toBeInTheDocument()
  })

  it('saves the last character without waiting for suggestions or deferred validation', () => {
    const onSave = vi.fn()
    HTMLElement.prototype.scrollTo = vi.fn()
    renderWithQueryClient(<WeldForm value={{ id: 1, joint: 'F1', responsible: '' }} onSave={onSave} onCancel={vi.fn()} suggestionRows={[]} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Ответственный' }), { target: { value: 'Последний символ Я' } })
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ responsible: 'Последний символ Я' }))
  })

  it('keeps a line-move decision inside the form until the user saves explicitly', () => {
    const onSave = vi.fn()
    const onCancel = vi.fn()
    const onDecisionAction = vi.fn()
    HTMLElement.prototype.scrollTo = vi.fn()

    renderWithQueryClient(
      <WeldForm
        value={{ id: 1, joint: 'S1' }}
        preSaveDecision={{
          status: 'resolved',
          message: 'Выбрано: основной комплект будет перенесен в «До ТО».',
          actionLabel: 'Изменить',
          onAction: onDecisionAction,
        }}
        onSave={onSave}
        onCancel={onCancel}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Изменить' }))
    expect(onDecisionAction).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })

  // This verifies the debounced callback, not a wall-clock rendering SLA.
  // Rendering the full form can exceed Vitest's 5-second default when its
  // worker runs alongside hundreds of other test files.
  it('reports a changed line identity before the form is saved', async () => {
    const onLineIdentityChange = vi.fn()
    HTMLElement.prototype.scrollTo = vi.fn()

    renderWithQueryClient(
      <WeldForm
        value={{
          id: 1,
          projectTitle: 'Проект',
          subtitleCode: '400',
          line: 'L-1',
          joint: 'S1',
        }}
        onLineIdentityChange={onLineIdentityChange}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    )

    await waitFor(() => expect(onLineIdentityChange).toHaveBeenCalledWith({
      projectTitle: 'Проект',
      subtitleCode: '400',
      line: 'L-1',
    }))

    fireEvent.change(screen.getByDisplayValue('L-1'), { target: { value: 'L-2' } })
    await waitFor(() => expect(onLineIdentityChange).toHaveBeenCalledWith({
      projectTitle: 'Проект',
      subtitleCode: '400',
      line: 'L-2',
    }))
  }, 15_000)
})

function renderWithQueryClient(children: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>)
}
