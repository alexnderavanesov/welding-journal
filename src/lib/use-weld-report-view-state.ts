import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { isHiddenReportFilterKey } from '@/lib/report-hidden-filters'
import { REPORT_QUICK_SEARCH_FILTER_KEY } from '@/lib/report-quick-search'
import { isVirtualWeldField, type WeldFieldKey } from '@/lib/weld-fields'
import type { WeldTableSection } from '@/lib/weld-table-sections'
import {
  createSavedWeldReportView,
  getPresetHiddenFieldKeys,
  readWeldReportViewStorage,
  writeWeldReportViewStorage,
  type SavedWeldReportView,
  type WeldReportColumnPreset,
  type WeldReportViewSnapshot,
  type WeldReportViewStorage,
} from '@/lib/weld-report-view'
import type { WeldSort } from '@/server/weld-contracts'

type UseWeldReportViewStateOptions = {
  storageKey: string
  sections: readonly WeldTableSection[]
  alwaysVisibleFieldKeys: ReadonlySet<string>
  defaultCollapsedSections: ReadonlySet<string>
  columnFilters: Record<string, string>
  sort: WeldSort | null
  onColumnFiltersChange: (filters: Record<string, string>) => void
  onSortChange: (sort: WeldSort | null) => void
}

export function useWeldReportViewState({
  storageKey,
  sections,
  alwaysVisibleFieldKeys,
  defaultCollapsedSections,
  columnFilters,
  sort,
  onColumnFiltersChange,
  onSortChange,
}: UseWeldReportViewStateOptions) {
  const defaultCollapsedSectionsSignature = [...defaultCollapsedSections].sort().join('|')
  const stableDefaultCollapsedSections = useMemo(
    () => new Set(defaultCollapsedSections),
    // The signature makes equivalent Set instances safe for callers that create them during render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [defaultCollapsedSectionsSignature],
  )
  const [state, setState] = useState<{ storageKey: string; value: WeldReportViewStorage }>(() => ({
    storageKey,
    value: readWeldReportViewStorage(storageKey, stableDefaultCollapsedSections),
  }))
  const value = state.storageKey === storageKey
    ? state.value
    : readWeldReportViewStorage(storageKey, stableDefaultCollapsedSections)
  const allowedFieldKeys = useMemo(
    () => new Set(sections.flatMap((section) => section.fields.map((field) => field.key))),
    [sections],
  )
  const allowedSortFieldKeys = useMemo(
    () => new Set(
      sections.flatMap((section) => section.fields)
        .filter((field) => !isVirtualWeldField(field))
        .map((field) => field.key),
    ),
    [sections],
  )
  const allowedSectionNames = useMemo(
    () => new Set(sections.map((section) => section.section)),
    [sections],
  )

  const loaded = useRef({ storageKey, defaults: stableDefaultCollapsedSections })
  useEffect(() => {
    if (loaded.current.storageKey === storageKey && loaded.current.defaults === stableDefaultCollapsedSections) return
    loaded.current = { storageKey, defaults: stableDefaultCollapsedSections }
    setState({ storageKey, value: readWeldReportViewStorage(storageKey, stableDefaultCollapsedSections) })
  }, [stableDefaultCollapsedSections, storageKey])

  useEffect(() => {
    if (state.storageKey !== storageKey) return
    writeWeldReportViewStorage(storageKey, state.value)
  }, [state, storageKey])

  const updateValue = useCallback((updater: (current: WeldReportViewStorage) => WeldReportViewStorage) => {
    setState((current) => {
      const currentValue = current.storageKey === storageKey
        ? current.value
        : readWeldReportViewStorage(storageKey, stableDefaultCollapsedSections)
      return { storageKey, value: updater(currentValue) }
    })
  }, [stableDefaultCollapsedSections, storageKey])

  const applyPreset = useCallback((preset: WeldReportColumnPreset) => {
    updateValue((current) => {
      const hiddenFieldKeys = [...getPresetHiddenFieldKeys({
        preset,
        sections,
        alwaysVisibleFieldKeys,
        customHiddenFieldKeys: new Set(current.customHiddenFieldKeys),
      })]
      return {
        ...current,
        activePreset: preset,
        hiddenFieldKeys,
        collapsedSections: [],
      }
    })
  }, [alwaysVisibleFieldKeys, sections, updateValue])

  const toggleField = useCallback((fieldKey: WeldFieldKey) => {
    if (alwaysVisibleFieldKeys.has(fieldKey) || !allowedFieldKeys.has(fieldKey)) return
    updateValue((current) => {
      const hidden = new Set(current.hiddenFieldKeys)
      if (hidden.has(fieldKey)) hidden.delete(fieldKey)
      else hidden.add(fieldKey)
      const hiddenFieldKeys = [...hidden]
      return {
        ...current,
        activePreset: 'custom',
        hiddenFieldKeys,
        customHiddenFieldKeys: hiddenFieldKeys,
      }
    })
  }, [allowedFieldKeys, alwaysVisibleFieldKeys, updateValue])

  const setFieldVisible = useCallback((fieldKey: WeldFieldKey, visible: boolean) => {
    if (alwaysVisibleFieldKeys.has(fieldKey) || !allowedFieldKeys.has(fieldKey)) return
    const section = sections.find(section => section.fields.some(field => field.key === fieldKey))
    updateValue(current => {
      const hidden = new Set(current.hiddenFieldKeys), collapsed = new Set(current.collapsedSections)
      if (visible && section && collapsed.has(section.section)) {
        // Opening one field in a hidden section must not revive its siblings.
        for (const field of section.fields) if (!alwaysVisibleFieldKeys.has(field.key)) hidden.add(field.key)
        collapsed.delete(section.section)
      }
      if (visible) hidden.delete(fieldKey)
      else hidden.add(fieldKey)
      const hiddenFieldKeys = [...hidden]
      return { ...current, activePreset: 'custom', hiddenFieldKeys, customHiddenFieldKeys: hiddenFieldKeys,
        collapsedSections: [...collapsed] }
    })
  }, [allowedFieldKeys, alwaysVisibleFieldKeys, sections, updateValue])

  const setSectionFieldsVisible = useCallback((sectionName: string, visible: boolean) => {
    const section = sections.find(section => section.section === sectionName)
    if (!section) return
    updateValue(current => {
      const hidden = new Set(current.hiddenFieldKeys), collapsed = new Set(current.collapsedSections)
      for (const field of section.fields) {
        if (visible || alwaysVisibleFieldKeys.has(field.key)) hidden.delete(field.key)
        else hidden.add(field.key)
      }
      if (visible) collapsed.delete(sectionName)
      else collapsed.add(sectionName)
      const hiddenFieldKeys = [...hidden]
      return { ...current, activePreset: 'custom', hiddenFieldKeys, customHiddenFieldKeys: hiddenFieldKeys,
        collapsedSections: [...collapsed] }
    })
  }, [alwaysVisibleFieldKeys, sections, updateValue])

  const showAllFields = useCallback(() => {
    updateValue((current) => ({
      ...current,
      activePreset: 'custom',
      hiddenFieldKeys: [],
      customHiddenFieldKeys: [],
    }))
  }, [updateValue])

  const setAllFieldsVisible = useCallback((visible: boolean) => {
    const hidden = visible ? [] : [...allowedFieldKeys].filter(key => !alwaysVisibleFieldKeys.has(key))
    updateValue(current => ({ ...current, activePreset: 'custom', hiddenFieldKeys: hidden,
      customHiddenFieldKeys: hidden, collapsedSections: visible ? [] : [...allowedSectionNames] }))
  }, [allowedFieldKeys, allowedSectionNames, alwaysVisibleFieldKeys, updateValue])

  const toggleSection = useCallback((section: string) => {
    updateValue((current) => {
      const collapsed = new Set(current.collapsedSections)
      if (collapsed.has(section)) collapsed.delete(section)
      else collapsed.add(section)
      return {
        ...current,
        activePreset: 'custom',
        customHiddenFieldKeys: current.hiddenFieldKeys,
        collapsedSections: [...collapsed],
      }
    })
  }, [updateValue])

  const saveView = useCallback((name: string) => {
    const trimmedName = name.trim()
    if (!trimmedName) return false
    const snapshot: WeldReportViewSnapshot = {
      hiddenFieldKeys: value.hiddenFieldKeys.filter(key => allowedFieldKeys.has(key) && !alwaysVisibleFieldKeys.has(key)),
      collapsedSections: value.collapsedSections,
      columnFilters,
      sort,
    }
    updateValue((current) => {
      const existing = current.savedViews.find((view) => view.name.toLocaleLowerCase('ru') === trimmedName.toLocaleLowerCase('ru'))
      const saved = createSavedWeldReportView(trimmedName, snapshot, existing?.id)
      return {
        ...current,
        savedViews: existing
          ? current.savedViews.map((view) => view.id === existing.id ? saved : view)
          : [...current.savedViews, saved],
      }
    })
    return true
  }, [allowedFieldKeys, alwaysVisibleFieldKeys, columnFilters, sort, updateValue, value.collapsedSections, value.hiddenFieldKeys])

  const savedFilters = useCallback((snapshot: WeldReportViewSnapshot) => Object.fromEntries(
    Object.entries(snapshot.columnFilters)
      .filter(([key]) => key === REPORT_QUICK_SEARCH_FILTER_KEY || allowedFieldKeys.has(key as WeldFieldKey) || isHiddenReportFilterKey(key)),
  ), [allowedFieldKeys])

  const applyViewSnapshot = useCallback((snapshot: WeldReportViewSnapshot, applyFilters = true, preset: WeldReportColumnPreset = 'custom', customHiddenFieldKeys?: WeldFieldKey[]) => {
    const hiddenFieldKeys = snapshot.hiddenFieldKeys.filter((fieldKey) => allowedFieldKeys.has(fieldKey) && !alwaysVisibleFieldKeys.has(fieldKey))
    const nextSort = snapshot.sort && allowedSortFieldKeys.has(snapshot.sort.fieldKey)
      ? snapshot.sort
      : null
    updateValue((current) => ({
      ...current,
      activePreset: preset,
      hiddenFieldKeys,
      customHiddenFieldKeys: customHiddenFieldKeys ?? hiddenFieldKeys,
      collapsedSections: snapshot.collapsedSections.filter((section) => allowedSectionNames.has(section)),
    }))
    if (applyFilters) onColumnFiltersChange(savedFilters(snapshot))
    if (applyFilters || nextSort?.fieldKey !== sort?.fieldKey || nextSort?.direction !== sort?.direction) onSortChange(nextSort)
  }, [sort, savedFilters, allowedFieldKeys, allowedSectionNames, allowedSortFieldKeys, alwaysVisibleFieldKeys, onColumnFiltersChange, onSortChange, updateValue])

  const applySavedView = useCallback((view: SavedWeldReportView) => applyViewSnapshot(view.snapshot), [applyViewSnapshot])

  const deleteSavedView = useCallback((id: string) => {
    updateValue((current) => ({
      ...current,
      savedViews: current.savedViews.filter((view) => view.id !== id),
    }))
  }, [updateValue])

  const hiddenFieldKeys = useMemo(
    () => new Set(value.hiddenFieldKeys.filter((fieldKey) => allowedFieldKeys.has(fieldKey) && !alwaysVisibleFieldKeys.has(fieldKey))),
    [allowedFieldKeys, alwaysVisibleFieldKeys, value.hiddenFieldKeys],
  )
  const collapsedSections = useMemo(() => new Set(value.collapsedSections), [value.collapsedSections])

  return {
    activePreset: value.activePreset,
    customHiddenFieldKeys: value.customHiddenFieldKeys,
    hiddenFieldKeys,
    collapsedSections,
    savedViews: value.savedViews,
    applyPreset,
    toggleField,
    setFieldVisible,
    setSectionFieldsVisible,
    showAllFields,
    setAllFieldsVisible,
    toggleSection,
    saveView,
    applySavedView,
    applyViewSnapshot,
    savedFilters,
    deleteSavedView,
  }
}
