import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { ConfirmActionProvider } from '@/lib/confirm-action-context'
import { expect, it, vi } from 'vitest'
import { WelderStampSuspensionsPanel } from './welder-stamp-suspensions-panel'

it('keeps a changed date after declining Escape and closes immediately when the original period is restored', async () => {
  const initial = { id: 18, naksStamp: 'AUD2', suspendedFrom: '2026-10-01', suspendedTo: '' }
  const reset = vi.fn()
  function Host() {
    const [draft, setDraft] = useState(initial)
    return <WelderStampSuspensionsPanel records={[initial]} stampOptions={['AUD2']} draft={draft} openEditorSignal={1}
      onDraftChange={(field, value) => setDraft(current => ({ ...current, [field]: value }))}
      onSave={vi.fn()} onEdit={vi.fn()} onReset={reset} onDelete={vi.fn()} />
  }
  render(<ConfirmActionProvider><Host /></ConfirmActionProvider>)
  const date = screen.getByLabelText('Отстранен до')
  const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  fireEvent.change(date, { target: { value: '2026-10-15' } })
  expect(canUnload()).toBe(false)
  fireEvent.keyDown(window, { key: 'Escape' })
  const prompt = screen.getByRole('dialog', { name: 'Закрыть без сохранения?' })
  await act(async () => fireEvent.click(within(prompt).getByRole('button', { name: 'Остаться' })))
  expect(date).toHaveValue('2026-10-15')
  expect(reset).not.toHaveBeenCalled()
  fireEvent.change(date, { target: { value: '' } })
  expect(canUnload()).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(reset).toHaveBeenCalledOnce()
})

it('keeps the suspension editor open during saving and after rejection without duplicate submissions', async () => {
  let complete!: (saved: boolean) => void
  const save = vi.fn(() => new Promise<boolean>(resolve => { complete = resolve })), reset = vi.fn()
  render(<WelderStampSuspensionsPanel records={[]} stampOptions={['AUD2']} openEditorSignal={1}
    draft={{ id: 0, naksStamp: 'AUD2', suspendedFrom: '2026-10-01', suspendedTo: '2026-10-15' }}
    onDraftChange={vi.fn()} onSave={save} onReset={reset} onEdit={vi.fn()} onDelete={vi.fn()} />)
  const submit = screen.getByRole('button', { name: 'Добавить' })
  fireEvent.click(submit)
  fireEvent.click(submit)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(save).toHaveBeenCalledOnce()
  expect(reset).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog')).toBeVisible()
  for (const name of ['Отмена', 'Закрыть']) expect(screen.getByRole('button', { name })).toBeDisabled()
  expect(screen.getByLabelText('Отстранен от')).toBeDisabled()
  await act(async () => complete(false))
  expect(screen.getByLabelText('Отстранен от')).toHaveValue('2026-10-01')
  expect(submit).toBeEnabled()
  fireEvent.click(submit)
  await act(async () => complete(true))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(reset).not.toHaveBeenCalled()
})
