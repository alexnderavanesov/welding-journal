import { Profiler, useState } from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WelderStampsRegistry, type WelderStampsRegistryProps } from './welder-stamps-registry'
import { createEmptyWelderStampDraft } from '@/lib/welder-stamp-registry'
import { createEmptyWelderStampFilters } from '@/lib/welder-stamp-filters'
import { createEmptyNaksPermit } from '@/lib/welder-stamp-permits'
import * as permits from '@/lib/welder-stamp-permits'
import { useWelderStampsRegistryProps } from '@/lib/welder-stamps-registry-props'
import { useWorkspaceNavigation } from '@/lib/workspace-navigation'

afterEach(cleanup)
vi.mock('./technology-cards-registry', () => ({ TechnologyCardsRegistry: () => <p>Реестр ТК</p> }))
vi.mock('./specialists-registry', () => ({ SpecialistsRegistry: () => <p>Реестр специалистов</p> }))

function props(): WelderStampsRegistryProps {
  const record = { ...createEmptyWelderStampDraft(), id: 1, naksStamp: 'ABCD', welderName: 'Тестовый сварщик' }
  return {
    records: [record], allRecords: [record], suspensionRecords: [], draft: createEmptyWelderStampDraft(),
    suspensionDraft: { id: 0, naksStamp: '', suspendedFrom: '', suspendedTo: '' },
    search: '', filters: createEmptyWelderStampFilters(), editingId: null,
    onSearchChange: vi.fn(), onFiltersChange: vi.fn(), onDraftChange: vi.fn(), onSuspensionDraftChange: vi.fn(),
    onSave: vi.fn(() => true), onSaveSuspension: vi.fn(() => true), onReset: vi.fn(), onResetSuspension: vi.fn(),
    onEdit: vi.fn(), onEditSuspension: vi.fn(), onArchive: vi.fn(), onRestore: vi.fn(), onArchivePermit: vi.fn(),
    onRestorePermit: vi.fn(), onDelete: vi.fn(), onDeleteSuspension: vi.fn(),
  }
}

describe('welder registry tabs', () => {
  it('shows content or a loading indicator on the first render of a direct technology-card link', async () => {
    const previousUrl = window.location.href
    const commits: string[] = []
    try {
      window.history.replaceState(null, '', '/welder-stamps?tab=technologyCards')
      render(<Profiler id="registry" onRender={() => {
        const panel = document.getElementById('stamp-panel-technologyCards')
        if (panel && !panel.hidden) commits.push(panel.textContent?.trim() ?? '')
      }}><WelderStampsRegistry {...props()} /></Profiler>)
      await screen.findByText('Реестр ТК')
      expect(commits.length).toBeGreaterThan(0)
      expect(commits).not.toContain('')
    } finally { window.history.replaceState(null, '', previousUrl) }
  })

  it('releases a restored stamp draft and protects a replacement permit with a new ID', () => {
    const data = props()
    function Host() {
      const [draft, setDraft] = useState(data.draft)
      return <WelderStampsRegistry {...data} draft={draft}
        onDraftChange={(field, value) => setDraft(current => ({ ...current, [field]: value }))} />
    }
    render(<Host />)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить клеймо' }))
    const dialog = within(screen.getByRole('dialog'))
    const note = dialog.getByLabelText('Примечание')
    const canUnload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    expect(canUnload()).toBe(true)
    fireEvent.change(note, { target: { value: 'Правка' } })
    expect(canUnload()).toBe(false)
    fireEvent.change(note, { target: { value: '' } })
    expect(canUnload()).toBe(true)
    fireEvent.click(dialog.getByRole('button', { name: 'Добавить НАКС' }))
    expect(canUnload()).toBe(false)
    fireEvent.click(dialog.getAllByRole('button', { name: 'Удалить' })[0])
    // One empty permit is still displayed. Its different ID must survive a declined exit.
    expect(dialog.getAllByLabelText('Примечание')).toHaveLength(1)
    expect(canUnload()).toBe(false)
  })

  it('opening or changing one stamp card does not recalculate the permits of other rows', () => {
    const data = props()
    const second = { ...data.allRecords[0], id: 2, naksStamp: 'EFGH', welderName: 'Второй сварщик' }
    const records = [...data.allRecords, second]
    const archivedRecords: typeof records = []
    function Host() {
      useWorkspaceNavigation(['stamp', 'stampView'])
      const registry = useWelderStampsRegistryProps({
        ...data, allRecords: records, activeRecords: records, archivedRecords,
        onArchive: id => data.onArchive(id), onRestore: id => data.onRestore(id),
        onArchivePermit: (...args) => data.onArchivePermit(...args),
        onRestorePermit: (...args) => data.onRestorePermit(...args), onDelete: id => data.onDelete(id),
      })
      return <WelderStampsRegistry {...registry} />
    }
    const readPermits = vi.spyOn(permits, 'getWelderStampNaksPermits')
    try {
      render(<Host />)
      const stampCell = screen.getByRole('cell', { name: 'ABCD' })
      expect(readPermits.mock.calls.some(([record]) => record === second)).toBe(true)
      readPermits.mockClear()
      fireEvent.click(stampCell)
      const dls = screen.getByRole('button', { name: /^ДЛС$/ })
      fireEvent.click(dls)
      expect(dls).toHaveAttribute('aria-pressed', 'true')
      fireEvent.click(stampCell)
      expect(screen.queryByRole('heading', { name: 'Тестовый сварщик' })).not.toBeInTheDocument()
      expect(readPermits.mock.calls.filter(([record]) => record === second)).toHaveLength(0)
    } finally { readPermits.mockRestore() }
  })
  it('runs the latest parent action from a retained menu and uses refreshed records', () => {
    const data = props()
    const options = { ...data, activeRecords: data.records, archivedRecords: [] as typeof data.records }
    const { result, rerender } = renderHook(
      (inputs: typeof options) => useWelderStampsRegistryProps(inputs), { initialProps: options },
    )
    const menuDelete = result.current.onDelete
    const newerDelete = vi.fn()
    const archived = { ...data.records[0], id: 2, archived: true }
    rerender({ ...options, onDelete: newerDelete, archivedRecords: [archived] })
    expect(result.current.records).toEqual([...data.records, archived])
    expect(result.current.onDelete).toBe(menuDelete)
    menuDelete(2)
    expect(newerDelete).toHaveBeenCalledWith(2)
    expect(data.onDelete).not.toHaveBeenCalled()
  })

  it('updates the status counts and filtered rows on the first render of a new business date', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-11-27T20:59:00Z'))
      const data = props()
      const record = { ...data.records[0], naksPermits: [{
        ...createEmptyNaksPermit(), id: 'expires', weldType: 'РД', materialGroups: 'М01',
        diameterFrom: '1', thicknessFrom: '1', validFrom: '2026-01-01', validTo: '2026-11-27',
      }] }
      const records = [record]
      render(<WelderStampsRegistry {...data} records={records} allRecords={records} />)
      fireEvent.click(screen.getByRole('button', { name: /^Скоро истекают\s*1$/ }))
      const stamp = screen.getByRole('cell', { name: 'ABCD' })
      vi.setSystemTime(new Date('2026-11-27T21:01:00Z'))
      fireEvent.click(stamp)
      expect(screen.getByRole('button', { name: /^Скоро истекают\s*0$/ })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByRole('button', { name: /^Истекли\s*1$/ })).toBeVisible()
      expect(screen.queryByRole('cell', { name: 'ABCD' })).not.toBeInTheDocument()
    } finally { vi.useRealTimers() }
  })

  it('opens a direct specialist link without mounting stamps, then preserves the visited stamp card', () => {
    const previousUrl = window.location.href
    window.history.replaceState(null, '', '/references?tab=specialists')
    try {
      render(<WelderStampsRegistry {...props()} />)
      expect(screen.queryByText('ABCD')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('tab', { name: 'Клейма' }))
      fireEvent.click(screen.getByText('ABCD'))
      const card = screen.getByRole('heading', { name: 'Тестовый сварщик' })
      fireEvent.click(screen.getByRole('tab', { name: 'Специалисты' }))
      expect(card).not.toBeVisible()
      fireEvent.click(screen.getByRole('tab', { name: 'Клейма' }))
      expect(card).toBeVisible()
      expect(screen.getByRole('heading', { name: 'Тестовый сварщик' })).toBe(card)
    } finally { window.history.replaceState(null, '', previousUrl) }
  })

  it('opens the addressed stamp after the full registry arrives and preserves an empty filtered table', () => {
    const original = window.location.href
    window.history.replaceState(null, '', '/references?tab=registry&stamp=120&stampQ=другой&stampView=dls')
    try {
      const data = props()
      const wanted = { ...data.allRecords[0], id: 120, archived: true }
      const { rerender } = render(<WelderStampsRegistry {...data} records={[]} allRecords={[]} />)
      expect(screen.queryByRole('heading', { name: wanted.welderName })).not.toBeInTheDocument()
      rerender(<WelderStampsRegistry {...data} records={[]} allRecords={[...data.allRecords, wanted]} />)
      expect(screen.getByRole('heading', { name: wanted.welderName })).toBeVisible()
      expect(screen.getByRole('button', { name: /^ДЛС$/ })).toHaveAttribute('aria-pressed', 'true')
      const table = screen.getByRole('region', { name: 'Таблица клейм — горизонтальная прокрутка' })
      expect(within(table).queryByRole('table')).not.toBeInTheDocument()
      expect(within(table).getByText('По выбранным фильтрам клейма не найдены.')).toBeVisible()
    } finally { window.history.replaceState(null, '', original) }
  })

  it('keeps the empty message outside the wide table so narrow screens do not hide it', () => {
    render(<WelderStampsRegistry {...props()} records={[]} allRecords={[]} />)
    const region = screen.getByRole('region', { name: 'Таблица клейм — горизонтальная прокрутка' })
    expect(within(region).getByText('Пока нет добавленных клейм.')).toBeVisible()
    expect(within(region).queryByRole('table')).not.toBeInTheDocument()
  })

  it('keeps the records in a keyboard-accessible scroll region with readable column widths', () => {
    render(<WelderStampsRegistry {...props()} />)
    const region = screen.getByRole('region', { name: 'Таблица клейм — горизонтальная прокрутка' })
    expect(region).toHaveAttribute('tabindex', '0')
    expect(region).toHaveClass('overflow-x-auto', 'min-w-0')
    expect(within(region).getByRole('table')).toHaveClass('min-w-[1120px]')
    fireEvent.click(within(region).getByText('ABCD'))
    expect(within(region).getByRole('heading', { name: 'Тестовый сварщик' })).toBeVisible()
  })

  it('locks the draft and closing while saving, then retains the editor on failure', async () => {
    const handlers = props()
    let resolve!: (saved: boolean) => void
    handlers.onSave = vi.fn(() => new Promise<boolean>(done => { resolve = done }))
    handlers.editingId = 1
    handlers.draft = { ...handlers.allRecords[0], naksPermits: [{ ...createEmptyNaksPermit(), id: 'audit',
      weldType: 'РАД', materialGroups: 'М01', diameterFrom: '1', diameterTo: '500', thicknessFrom: '1', thicknessTo: '20',
      validFrom: '2026-01-01', validTo: '2026-12-31' }] }
    render(<WelderStampsRegistry {...handlers} />)
    fireEvent.click(screen.getByRole('button', { name: 'Добавить клеймо' }))
    vi.mocked(handlers.onReset).mockClear()
    const dialog = screen.getByRole('dialog')
    const save = within(dialog).getByRole('button', { name: 'Сохранить клеймо' })
    expect(save).not.toBeDisabled()
    fireEvent.click(save)
    expect(save).toBeDisabled()
    expect(dialog.querySelector('fieldset')).toBeDisabled()
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(save)
    expect(handlers.onSave).toHaveBeenCalledOnce()
    expect(handlers.onReset).not.toHaveBeenCalled()
    expect(dialog).toBeVisible()
    await act(async () => resolve(false))
    expect(dialog).toBeVisible()
    expect(save).not.toBeDisabled()
  })

  it('keeps the registry as the default and leaves qualification parameters in system rules', () => {
    render(<WelderStampsRegistry {...props()} header={<h1>Клейма</h1>} taskPanels={<p>Диспетчер оповещений клейм</p>} />)
    expect(screen.getByRole('tab', { name: 'Клейма' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Добавить клеймо' })).toBeVisible()
    expect(screen.queryByRole('tab', { name: 'Параметры проверки' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Клейма')
    expect(screen.getByText('Диспетчер оповещений клейм')).toBeVisible()
  })

  it('preserves the opened filter panel, entered fields, status and expanded card across tab switches', () => {
    const handlers = props()
    function Harness() {
      const [search, setSearch] = useState('')
      const [filters, setFilters] = useState(createEmptyWelderStampFilters)
      return <WelderStampsRegistry {...handlers} search={search} onSearchChange={setSearch} filters={filters} onFiltersChange={setFilters} />
    }
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /Фильтры и поиск/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Поиск' }), { target: { value: 'ABCD' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Диаметр от' }), { target: { value: '57' } })
    fireEvent.click(screen.getByRole('button', { name: /Нужно заполнить/ }))
    fireEvent.click(screen.getByText('ABCD'))
    const heading = screen.getByRole('heading', { name: 'Тестовый сварщик' })
    expect(heading).toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Специалисты' }))
    expect(heading).not.toBeVisible()
    fireEvent.click(screen.getByRole('tab', { name: 'Клейма' }))
    expect(screen.getByRole('textbox', { name: 'Поиск' })).toHaveValue('ABCD')
    expect(screen.getByRole('textbox', { name: 'Диаметр от' })).toHaveValue('57')
    expect(screen.getByRole('button', { name: /Нужно заполнить/ })).toHaveAttribute('aria-pressed', 'true')
    expect(heading).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Тестовый сварщик' })).toBe(heading)
    expect(handlers.onReset).not.toHaveBeenCalled()
  })

  it('supports arrow keys, Home and End with focus and panel relationships', async () => {
    render(<WelderStampsRegistry {...props()} />)
    const registry = screen.getByRole('tab', { name: 'Клейма' })
    const cards = screen.getByRole('tab', { name: 'Технологические карты' })
    const specialists = screen.getByRole('tab', { name: 'Специалисты' })
    for (const [tab, key, target] of [[registry, 'ArrowRight', specialists], [specialists, 'ArrowRight', cards], [cards, 'ArrowRight', registry], [registry, 'End', cards], [cards, 'Home', registry], [registry, 'ArrowLeft', cards]] as const) {
      // A newly visited technology-card tab resolves React.lazy asynchronously.
      await act(async () => { fireEvent.keyDown(tab, { key }) })
      expect(target).toHaveFocus()
      expect(target).toHaveAttribute('aria-selected', 'true')
      expect(screen.getByRole('tabpanel')).toHaveAttribute('id', target.getAttribute('aria-controls'))
      expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', target.id)
      if (target === cards) expect(within(screen.getByRole('tabpanel')).getByText('Реестр ТК')).toBeVisible()
    }
  })

  it('returns to the registry for an externally requested suspension editor', () => {
    const handlers = props()
    const { rerender } = render(<WelderStampsRegistry {...handlers} />)
    fireEvent.click(screen.getByRole('tab', { name: 'Специалисты' }))
    rerender(<WelderStampsRegistry {...handlers} suspensionEditorOpenSignal={1} />)
    expect(screen.getByRole('tab', { name: 'Клейма' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('dialog')).toBeVisible()
  })
})
