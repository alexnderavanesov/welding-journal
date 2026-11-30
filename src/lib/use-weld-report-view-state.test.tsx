import { useLayoutEffect } from 'react'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FIELD_BY_KEY, type WeldFieldKey } from '@/lib/weld-fields'
import { JOINT_CHAIN_FILTER_KEY } from '@/lib/report-hidden-filters'
import { useWeldReportViewState } from '@/lib/use-weld-report-view-state'

const sections = [
  {
    section: 'Сварка',
    fields: (['line', 'joint', 'weldDate'] as WeldFieldKey[]).map((key) => FIELD_BY_KEY.get(key)!),
  },
  {
    section: 'Материалы',
    fields: (['material1'] as WeldFieldKey[]).map((key) => FIELD_BY_KEY.get(key)!),
  },
]

describe('useWeldReportViewState', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('keeps a view from the cold URL when the initial profile mount finishes', () => {
    const { result } = renderHook(() => {
      const view = useWeldReportViewState({ storageKey: 'lnk', sections, alwaysVisibleFieldKeys: new Set(['joint']),
        defaultCollapsedSections: new Set(), columnFilters: {}, sort: null, onColumnFiltersChange: vi.fn(), onSortChange: vi.fn() })
      useLayoutEffect(() => {
        view.applyViewSnapshot({ hiddenFieldKeys: ['material1'], collapsedSections: [], columnFilters: {}, sort: null }, false)
      }, [])
      return view
    })
    expect([...result.current.hiddenFieldKeys]).toEqual(['material1'])
  })

  it('returns both to the previous preset and to its independent manual column choice', () => {
    const filters = vi.fn()
    const { result } = renderHook(() => useWeldReportViewState({ storageKey: 'lnk', sections,
      alwaysVisibleFieldKeys: new Set(['joint']), defaultCollapsedSections: new Set(),
      columnFilters: { line: 'текущая' }, sort: null, onColumnFiltersChange: filters, onSortChange: vi.fn() }))
    act(() => result.current.applyViewSnapshot({ hiddenFieldKeys: ['line', 'weldDate', 'material1'],
      collapsedSections: [], columnFilters: { line: 'из вида' }, sort: null }, false, 'compact', ['material1']))
    expect(result.current.activePreset).toBe('compact')
    act(() => result.current.applyPreset('custom'))
    expect([...result.current.hiddenFieldKeys]).toEqual(['material1'])
    expect(filters).not.toHaveBeenCalled()
  })

  it('keeps live visibility and sections usable when browser storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Quota exceeded', 'QuotaExceededError') })
    const { result } = renderHook(() => useWeldReportViewState({
      storageKey: 'weldingJournal', sections, alwaysVisibleFieldKeys: new Set(), defaultCollapsedSections: new Set(),
      columnFilters: {}, sort: null, onColumnFiltersChange: vi.fn(), onSortChange: vi.fn(),
    }))
    act(() => { result.current.toggleField('weldDate'); result.current.toggleSection('Материалы') })
    expect(result.current.hiddenFieldKeys).toEqual(new Set(['weldDate']))
    expect(result.current.collapsedSections).toEqual(new Set(['Материалы']))
  })

  it('saves and restores columns, filters, sorting and expanded sections as one browser view', () => {
    const onColumnFiltersChange = vi.fn()
    const onSortChange = vi.fn()
    const { result } = renderHook(() => useWeldReportViewState({
      storageKey: 'lnk',
      sections,
      alwaysVisibleFieldKeys: new Set(['line', 'joint']),
      defaultCollapsedSections: new Set(),
      columnFilters: { line: '330-D01' },
      sort: { fieldKey: 'weldDate', direction: 'desc' },
      onColumnFiltersChange,
      onSortChange,
    }))

    act(() => {
      result.current.toggleField('material1')
      result.current.toggleSection('Материалы')
    })
    act(() => expect(result.current.saveView('Моя проверка')).toBe(true))

    const savedView = result.current.savedViews[0]!
    act(() => {
      result.current.showAllFields()
      result.current.toggleSection('Материалы')
      result.current.applySavedView(savedView)
    })

    expect(result.current.hiddenFieldKeys).toEqual(new Set(['material1']))
    expect(result.current.collapsedSections).toEqual(new Set(['Материалы']))
    expect(onColumnFiltersChange).toHaveBeenCalledWith({ line: '330-D01' })
    expect(onSortChange).toHaveBeenCalledWith({ fieldKey: 'weldDate', direction: 'desc' })
  })

  it('does not restore obsolete sections or unknown columns', () => {
    window.localStorage.setItem('welding-report-view:v1:lnk', JSON.stringify({
      activePreset: 'custom',
      hiddenFieldKeys: ['material1', 'missingField'],
      customHiddenFieldKeys: ['material1', 'missingField'],
      collapsedSections: ['Материалы'],
      savedViews: [{
        id: 'view-1',
        name: 'Старый вид',
        snapshot: {
          hiddenFieldKeys: ['material1', 'missingField'],
          collapsedSections: ['Материалы', 'Удаленный раздел'],
          columnFilters: {},
          sort: null,
        },
      }],
    }))
    const { result } = renderHook(() => useWeldReportViewState({
      storageKey: 'lnk',
      sections,
      alwaysVisibleFieldKeys: new Set(['line', 'joint']),
      defaultCollapsedSections: new Set(),
      columnFilters: {},
      sort: null,
      onColumnFiltersChange: vi.fn(),
      onSortChange: vi.fn(),
    }))

    act(() => result.current.applySavedView(result.current.savedViews[0]!))
    expect(result.current.hiddenFieldKeys).toEqual(new Set(['material1']))
    expect(result.current.collapsedSections).toEqual(new Set(['Материалы']))
  })

  it('protects required fields in old views and switches all optional fields without changing query state', () => {
    window.localStorage.setItem('welding-report-view:v1:lnk', JSON.stringify({
      activePreset: 'custom', hiddenFieldKeys: ['line', 'joint', 'weldDate', 'material1'],
      customHiddenFieldKeys: ['line', 'joint', 'weldDate', 'material1'], collapsedSections: ['Сварка'], savedViews: [],
    }))
    const onColumnFiltersChange = vi.fn(), onSortChange = vi.fn()
    const { result } = renderHook(() => useWeldReportViewState({ storageKey: 'lnk', sections,
      alwaysVisibleFieldKeys: new Set(['line', 'joint', 'weldDate']), defaultCollapsedSections: new Set(),
      columnFilters: { line: 'kept' }, sort: null, onColumnFiltersChange, onSortChange }))
    expect([...result.current.hiddenFieldKeys]).toEqual(['material1'])
    act(() => result.current.toggleField('line'))
    expect([...result.current.hiddenFieldKeys]).toEqual(['material1'])
    act(() => result.current.setAllFieldsVisible(true))
    expect(result.current.hiddenFieldKeys.size).toBe(0)
    expect(result.current.collapsedSections.size).toBe(0)
    act(() => result.current.setAllFieldsVisible(false))
    expect([...result.current.hiddenFieldKeys]).toEqual(['material1'])
    expect([...result.current.collapsedSections]).toEqual(['Сварка', 'Материалы'])
    act(() => result.current.saveView('required'))
    expect(result.current.savedViews[0].snapshot.hiddenFieldKeys).toEqual(['material1'])
    expect(onColumnFiltersChange).not.toHaveBeenCalled()
    expect(onSortChange).not.toHaveBeenCalled()
    act(() => result.current.applySavedView({ ...result.current.savedViews[0], snapshot: {
      ...result.current.savedViews[0].snapshot, hiddenFieldKeys: ['line', 'joint', 'weldDate', 'material1'],
    } }))
    expect([...result.current.hiddenFieldKeys]).toEqual(['material1'])
  })

  it('drops obsolete filters and sorting while preserving supported hidden report filters', () => {
    const onColumnFiltersChange = vi.fn()
    const onSortChange = vi.fn()
    const { result } = renderHook(() => useWeldReportViewState({
      storageKey: 'lnk',
      sections,
      alwaysVisibleFieldKeys: new Set(['line', 'joint']),
      defaultCollapsedSections: new Set(),
      columnFilters: {},
      sort: null,
      onColumnFiltersChange,
      onSortChange,
    }))

    act(() => result.current.applySavedView({
      id: 'legacy-view',
      name: 'Старый вид',
      snapshot: {
        hiddenFieldKeys: [],
        collapsedSections: [],
        columnFilters: {
          line: '111sto',
          missingField: 'невидимый фильтр',
          [JOINT_CHAIN_FILTER_KEY]: '{"baseJoint":"F1","suffixes":["R"]}',
        },
        sort: { fieldKey: 'missingField' as WeldFieldKey, direction: 'asc' },
      },
    }))

    expect(onColumnFiltersChange).toHaveBeenCalledWith({
      line: '111sto',
      [JOINT_CHAIN_FILTER_KEY]: '{"baseJoint":"F1","suffixes":["R"]}',
    })
    expect(onSortChange).toHaveBeenCalledWith(null)
  })
})
