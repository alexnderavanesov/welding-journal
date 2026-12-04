import { closureDimensions } from '@/lib/work-closure-columns'
import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import { isCopyShortcut } from '@/lib/copy-shortcut'
import { useCustomDocumentNames } from '@/lib/custom-document-settings'
import { useAccess } from '@/lib/security-context'
import { formatSupportLengthDecimal } from '@/lib/support-length-value'
import { useReportGroupSession } from '@/lib/report-group-session'
import { canViewWeldField } from '@/lib/weld-field-access'
import { REPORT_ACCESS_AREAS } from '@/lib/access-permissions'
import { WORKFLOW_SELECTION_LIMIT } from '@/lib/workflow-selection-limit'
import { JournalSelectionSummary } from './journal-selection-summary'
import { JournalSummaryValue } from './journal-summary-value'
import { gridHeaderKeyboard } from '@/lib/grid-header-keyboard'
import './grid-keyboard.css'
import { useJournalServerGrid } from '@/lib/use-journal-server-grid'
import { journalGroup } from '@/lib/journal-server-grid'
import { JournalServerSelectionContext, JournalServerSelectionCell, JournalServerSelectionHeader } from './journal-server-selection'
import './journal-server-grid.css'
import { JournalLoadingCell } from './journal-loading-cell'
import { JournalCellTooltip } from './journal-cell-tooltip'
import { useJournalGroupMotion } from './use-journal-group-motion'
import { positionGridPopup } from './grid-popup-position'
import { useGridResultMotion } from './use-grid-result-motion'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { type IRowNode, type ColDef, type ColGroupDef, type GridApi, type CellPosition, type GetColumnMenuItemsParams, type MenuItemDef, type DefaultMenuItem, type EditableCallbackParams } from 'ag-grid-community'
import { AgGridProvider, AgGridReact, type CustomCellEditorProps } from 'ag-grid-react'
import { useJournalInlineEdit } from '@/lib/use-journal-inline-edit'
import { JOURNAL_INLINE_FIELDS } from '@/lib/journal-inline-edit'
import { LargeDialogShell } from './large-dialog-shell'
import { WorkClosureEditor, type ClosureMode } from './work-closure-editor'
import { WorkClosureSummary } from './work-closure-summary'
import { WorkClosureGridCell } from './work-closure-grid-cells'
import { closureDimension, type ClosureDimension } from '@/lib/work-closure-columns'
import { withClosureColumnFilters, type WorkClosureFilter } from '@/lib/work-closures'
import { Button } from './ui/button'
import { ClipboardList, ChevronDown, ChevronUp, ChevronsDown, ChevronsUp, Copy } from 'lucide-react'
import type { WeldTableProps } from '@/lib/weld-report-table-types'
import { ContextActionMenu } from './context-action-menu'
import { JournalGridToolbar } from './welding-journal-grid-toolbar'
import { JournalColumnHeading } from './welding-journal-column-heading'
import { JournalGroupingControls, type JournalGrouping } from './welding-journal-grouping-controls'
import { JournalGridContext, JournalFilterContext, JournalExtrasContext, useJournalCellContext } from './welding-journal-grid-context'
import { MODULES, JOURNAL_INLINE_MODULES, THEMES, LOCALE, groupRowClass, PLAIN_FIELDS, journalColumnWidth } from './welding-journal-grid-config'
import { JournalGroupAnchor, JournalGroupCell, JournalServerGroupValue } from './welding-journal-group-summary'
import { JournalPlainCell, JournalCell, JournalActions, JournalReportActions, JournalExtraCell } from './welding-journal-grid-cells'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'
import { JOURNAL_SERVER_FILTER } from './welding-journal-grid-filter'
import { useWeldReportViewState } from '@/lib/use-weld-report-view-state'
import { useWeldTableEditability } from '@/lib/use-weld-table-editability'
import { getAvailableWeldTableSections, getWeldTableViewSections } from '@/lib/weld-table-sections'
import { FIELD_BY_KEY, isVirtualWeldField, type WeldFieldKey } from '@/lib/weld-fields'
import { getCellKey, getDuplicateKey, getDuplicateKeys } from '@/lib/weld-table-utils'
import { useJournalGridFocus } from '@/lib/use-journal-grid-focus'
import { useJournalDocumentScroll } from '@/lib/use-journal-document-scroll'
import { useJournalResizeBuffer } from '@/lib/use-journal-resize-buffer'
import { useJournalScrollPlaceholder } from '@/lib/use-journal-scroll-placeholder'
import { REPORT_LEFT_ALIGNED_FIELDS } from '@/lib/report-column-alignment'
import { JOURNAL_GROUP_LABEL_COLUMN as GROUP_LABEL_COLUMN, formatJournalNumber, journalClipboardValue, journalColumnLayout, readJournalGridStorage, writeJournalGridStorage, type JournalGridStorage } from '@/lib/welding-journal-grid-state'
import type { WeldRow } from '@/lib/dispatcher-types'
import { getWeldReportExportFields, type WeldReportExportFieldsRef } from '@/lib/weld-report-export-fields'
import { useWeldTableContextMenu } from '@/lib/use-weld-table-context-menu'
import { isModalDialogOpen } from '@/lib/modal-layer'
import { WELD_GRID_REQUIRED_FIELDS, WELD_GRID_PROFILES, type AgGridWeldReport } from '@/lib/weld-report-grid-profile'
import './welding-journal-grid.css'

const EMPTY_FIELDS = new Set<WeldFieldKey>()
const EMPTY_SECTIONS = new Set<string>()
const EMPTY_IDS = new Set<number>()
const VIEW_LOCATION_KEYS = ['view'] as const
const VIEW_AND_CLOSURE_LOCATION_KEYS = ['view', 'panel', 'dimension'] as const
const NOOP = () => undefined
const ALLOW = () => true
const SERVER_ORDER = () => 0
const CELL_SELECTION = { suppressMultiRanges: false }
const InlineCellEditor = lazy(() => import('./journal-inline-cell-editor'))
function JournalCellEditor(props: CustomCellEditorProps<WeldRow>) {
  return <Suspense fallback={<span className="p-3 text-sm">Открываем поле…</span>}><InlineCellEditor {...props} /></Suspense>
}
type WeldReportGridProps = WeldTableProps & {
  report: AgGridWeldReport
  journalServer: NonNullable<WeldTableProps['journalServer']>
  renderSummary?: (beforeSearch?: ReactNode) => ReactNode
  reportExportFieldsRef?: WeldReportExportFieldsRef
}

export function WeldReportGrid(props: WeldReportGridProps) {
  return <AgGridProvider modules={props.report === 'weldingJournal' ? JOURNAL_INLINE_MODULES : MODULES} licenseKey={import.meta.env.VITE_AG_GRID_LICENSE_KEY || undefined}>
    <ReportGrid key={props.report} {...props} />
  </AgGridProvider>
}

function ReportGrid(props: WeldReportGridProps) {
  const { identity, can } = useAccess()
  const { report } = props
  const profile = WELD_GRID_PROFILES[report]
  const [closureDialog, setClosureDialog] = useState<{ rows: WeldRow[]; mode: ClosureMode } | null>(null)
  const [localClosureFilter, setLocalClosureFilter] = useState<{ dimension: ClosureDimension; filter: WorkClosureFilter } | null>(null)
  const canViewClosures = report === 'weldingJournal' && can('closures.view') && can('welding.view')
  const { params: workspaceParams, update: navigateWorkspace } = useWorkspaceNavigation(
    canViewClosures ? VIEW_AND_CLOSURE_LOCATION_KEYS : VIEW_LOCATION_KEYS,
  )
  const closureDimensionParam = workspaceParams.get('dimension')
  const summaryDimension = closureDimensions.find(item => item === closureDimensionParam) ?? 'workType'
  const closureSummaryFilter = workspaceParams.get('panel') === 'work-closures' && canViewClosures
    ? { dimension: summaryDimension, filter: localClosureFilter?.filter ?? {} } : null
  const setClosureSummaryFilter = (value: typeof localClosureFilter) => {
    setLocalClosureFilter(value)
    navigateWorkspace({ panel: value ? 'work-closures' : null, dimension: value?.dimension ?? null })
  }

  const { rows, columnFilters, rowsReady = true, selectedRowIds = EMPTY_IDS, sort = null } = props
  const [api, setApi] = useState<GridApi<WeldRow> | null>(null)
  const { reportExportFieldsRef } = props
  useEffect(() => {
    if (!api || !reportExportFieldsRef) return
    reportExportFieldsRef.current = requestedReport => requestedReport !== report || api.isDestroyed() ? null
      : getWeldReportExportFields(api.getAllDisplayedColumns().map(column => column.getColId()))
    return () => { reportExportFieldsRef.current = null }
  }, [api, reportExportFieldsRef, report])
  const [settings, setSettings] = useState<JournalGridStorage>(() => readJournalGridStorage(profile.storageKey))
  const groupSession = useReportGroupSession(report, settings.columns)
  const settingsRef = useRef(settings)
  const restoringLayout = useRef(false)
  const initialLayout = useRef<JournalGridStorage['columns']>([])
  const lastHeaderMove = useRef(0)
  const frame = useRef<HTMLDivElement>(null)
  const pageTrack = useRef<HTMLDivElement>(null)
  const pageStage = useRef<HTMLDivElement>(null)
  useJournalResizeBuffer(api, true)
  const resultMotion = useGridResultMotion(frame, { opacity: .84, duration: 150, ready: rowsReady })
  const resultScope = useMemo(() => JSON.stringify([props.queryIdentity, columnFilters, sort]), [props.queryIdentity, columnFilters, sort])
  const groupMotion = useJournalGroupMotion(frame, true, resultScope)
  const focus = useJournalGridFocus(api, frame)
  const [pointerMenu, setPointerMenu] = useState(false)
  const setMenuInput = (pointer: boolean) => {
    setPointerMenu(pointer)
    frame.current?.toggleAttribute('data-journal-pointer-menu', pointer)
  }
  const [openColumnsRequest, setOpenColumnsRequest] = useState(0)
  const [groupings, setGroupings] = useState<JournalGrouping[]>([])
  const [groupAnchor, setGroupAnchor] = useState('line')
  const updateGroupAnchor = useCallback((grid: GridApi<WeldRow>) => {
    const fields = grid.getAllDisplayedColumns().filter(column => FIELD_BY_KEY.has(column.getColId() as WeldFieldKey))
    const fallback = !fields.length && grid.getRowGroupColumns().length > 0
    // A saved view may hide every data column. Groups must still be named and expandable.
    if (grid.getColumn(GROUP_LABEL_COLUMN)?.isVisible() !== fallback) grid.setColumnsVisible([GROUP_LABEL_COLUMN], fallback)
    setGroupAnchor(fields.find(column => column.getColId() === 'line')?.getColId() ?? fields[0]?.getColId() ?? GROUP_LABEL_COLUMN)
  }, [])
  const serverGrid = useJournalServerGrid({ source: props.journalServer, api, showSavedJournalRowRef: props.showSavedJournalRowRef, selected: selectedRowIds, onSelect: ids => {
    props.onSelectedRowIdsChange?.(ids)
    return report === 'weldingJournal' || ids.size <= WORKFLOW_SELECTION_LIMIT
  },
    onError: props.onContextMenuError, onReplace: preservePosition => {
      // Reapplying unchanged filter models schedules an additional SSRM purge
      // after the replacement and would discard the restored expansion/anchor.
      if (preservePosition) return
      // Native SSRM sort/filter events purge the current store. Apply their UI
      // models only when the prepared replacement can be installed with them.
      api?.setFilterModel(Object.fromEntries(Object.entries(columnFilters).filter(([key]) => api.getColumn(key)).map(([key, value]) => [key, { value }])))
      api?.applyColumnState({ state: sort ? [{ colId: sort.fieldKey, sort: sort.direction }] : [], defaultState: { sort: null } })
      const track = pageTrack.current
      if (!track) return
      const top = track.getBoundingClientRect().top + window.scrollY
      if (window.scrollY > top) window.scrollTo({ top, behavior: 'instant' })
    }, onReplaced: resultMotion.reveal, total: props.totalCount, anchor: groupAnchor, ready: rowsReady })
  const rangeSummary = serverGrid.summary
  useJournalDocumentScroll(pageTrack, pageStage, frame, api, true, 0, serverGrid.isRestoring)
  const updateRangeSummary = serverGrid.updateRange
  const copyRange = () => serverGrid.copy()
  const popupColumn = useRef<string | null>(null)
  const updateSettings = useCallback((next: JournalGridStorage) => {
    settingsRef.current = next
    setSettings(next)
    writeJournalGridStorage(next, profile.storageKey)
  }, [profile.storageKey])
  const customNames = useCustomDocumentNames()
  const sections = useMemo(() => getAvailableWeldTableSections({
    hiddenFieldKeys: props.hiddenFieldKeys ?? EMPTY_FIELDS, mergePstoSections: props.mergePstoSections ?? false, sectionLayout: props.sectionLayout,
  }).map(section => ({ ...section, fields: section.fields.filter(field => identity && canViewWeldField(identity, field.key)).map(field => field.key === 'custom1Document' || field.key === 'custom2Document' ? { ...field, label: customNames[field.key === 'custom1Document' ? 'custom1' : 'custom2'] } : field) })).filter(section => section.fields.length), [props.hiddenFieldKeys, props.mergePstoSections, props.sectionLayout, identity, customNames])
  const alwaysVisible = WELD_GRID_REQUIRED_FIELDS
  const extraSectionSignature = JSON.stringify([...new Set((props.extraColumns ?? []).filter(column => column.collapsible).map(column => column.section))])
  const extraSections = useMemo<string[]>(() => JSON.parse(extraSectionSignature), [extraSectionSignature])
  const viewSections = useMemo(() => getWeldTableViewSections(sections, extraSections), [sections, extraSections])
  const reportView = useWeldReportViewState({
    storageKey: report, sections: viewSections, alwaysVisibleFieldKeys: alwaysVisible,
    defaultCollapsedSections: props.defaultCollapsedSections ?? EMPTY_SECTIONS,
    columnFilters, sort, onColumnFiltersChange: props.onColumnFiltersChange, onSortChange: props.onSortChange ?? NOOP,
  })
  const { canEditField, canEditCell } = useWeldTableEditability({
    onEdit: props.onEdit ? NOOP : undefined, readOnly: (props.readOnly ?? false) || !can(`${REPORT_ACCESS_AREAS[report]}.edit`),
    editableFieldKeys: props.editableFieldKeys ?? EMPTY_FIELDS, blockedFieldKeys: props.blockedFieldKeys ?? EMPTY_FIELDS,
    isCellEditable: props.isCellEditable ?? ALLOW,
  })
  const inlineEnabled = report === 'weldingJournal' && !props.readOnly && can('welding.edit')
  const inlineEdit = useJournalInlineEdit({ api, enabled: inlineEnabled,
    availability: !rowsReady ? props.journalServer.error ? 'load-error' : 'updating'
      : props.journalServer.revisionExpired ? 'expired' : 'ready',
    canEditCell, canEditField, getEditRange: serverGrid.getEditRange, onError: props.onContextMenuError })
  const actionRows = useMemo(() => {
    const map = new Map((props.actionRows ?? props.duplicateRows ?? rows).map(row => [row.id, row]))
    for (const row of rows) {
      const base = map.get(row.id)
      // Server journal blocks already contain complete rows. Preserve their
      // identity so loading a neighbour block does not invalidate memoized cells.
      map.set(row.id, (!base || base === row) ? row : { ...base, ...row })
    }
    return map
  }, [props.actionRows, props.duplicateRows, rows])
  const getActionRow = useCallback((row: WeldRow) => actionRows.get(row.id) ?? row, [actionRows])
  const contextRows = useMemo(() => [...actionRows.values()], [actionRows])
  const rowMenu = useWeldTableContextMenu({
    fresh: true,
    rowsReady, queryIdentity: props.queryIdentity ?? '', selectedIds: selectedRowIds, rows: contextRows,
    customQueryIdentity: JSON.stringify([props.queryIdentity, groupings]),
    loadRowsByIds: props.loadContextMenuRows, onError: props.onContextMenuError,
    getItems: (row, selected, fieldKey) => {
      const items = [...(props.getContextMenuItems?.(row, selected, fieldKey) ?? [])]
      if (canViewClosures && (selected.length === 1 || can('closures.edit'))) {
        const editIndex = items.findIndex(item => item.id === 'edit-row')
        items.splice(editIndex + 1, 0, {
          id: 'work-closures', label: 'Закрытие работ', icon: ClipboardList,
          onSelect: selected.length === 1 ? () => setClosureDialog({ rows: selected, mode: 'card' }) : NOOP,
          children: selected.length === 1 ? undefined : [
            { id: 'closure-rates', label: 'Назначить расценки', onSelect: () => setClosureDialog({ rows: selected, mode: 'rateCode' }) },
            { id: 'closure-acts', label: 'Указать КС3', onSelect: () => setClosureDialog({ rows: selected, mode: 'actNumber' }) },
          ],
        })
      }
      const dangerSection = items.findIndex(item => item.id === 'danger-actions-separator')
      items.splice(dangerSection < 0 ? items.length : dangerSection, 0, { type: 'separator', id: 'grid-copy-separator' }, {
        id: 'grid-copy', label: 'Копировать выделенные ячейки', icon: Copy,
        onSelect: copyRange,
      })
      return items
    },
  })
  const duplicates = useMemo(() => props.duplicateKeyOverrides ?? getDuplicateKeys(props.duplicateRows ?? rows), [props.duplicateKeyOverrides, props.duplicateRows, rows])
  const openMenu = useStableEventCallback((source: WeldRow, position: { x: number; y: number; anchorElement?: Element }, fieldKey?: WeldFieldKey) => {
    if (!rowsReady) return
    focus.remember()
    rowMenu.openRow(getActionRow(source), position, fieldKey)
  })

  const openGroupMenu = (node: IRowNode<WeldRow>, anchor: HTMLElement, position: { x: number; y: number }) => {
    if (!rowsReady || !api || api.isDestroyed()) return
    const focusGroup = (group: IRowNode<WeldRow>) => {
      const column = api.getColumn(groupAnchor)
      if (column && group.rowIndex != null) api.setFocusedCell(group.rowIndex, column)
      focus.remember()
    }
    const setExpanded = (expanded: boolean, all = false) => {
      if (api.isDestroyed()) return
      // Structural commands invalidate positional cell ranges, not checkbox selection.
      api.clearCellSelection()
      groupMotion.begin()
      let target = node
      // Collapsing every level hides a nested menu anchor; return focus to its root group.
      if (all && !expanded) while (target.parent && target.parent.level >= 0) target = target.parent
      if (all) {
        if (expanded) api.expandAll()
        else api.collapseAll()
      } else node.setExpanded(expanded, undefined, true)
      if (all && !expanded && pageTrack.current && target.rowTop != null) {
        // Restore the surviving group's page position synchronously: a quick
        // keyboard re-expand must not revive the old, deeply scrolled offset.
        window.scrollTo({ top: pageTrack.current.getBoundingClientRect().top + window.scrollY + target.rowTop, behavior: 'instant' })
      }
      focusGroup(target)
    }
    // Public AG focus also calls native focus without preventScroll. Focus the
    // existing anchor cell first so a clipped row does not scroll the page and
    // immediately dismiss the menu we are about to open.
    const anchorRow = anchor.closest('.ag-row')
    anchorRow?.querySelector<HTMLElement>(`.ag-cell[col-id="${groupAnchor}"]`)?.focus({ preventScroll: true })
    focusGroup(node)
    rowMenu.openCustom({ ...position, anchorElement: anchor, heading: `Группа: ${node.key || '(Пусто)'}`,
      description: 'Группы всей выборки по текущим фильтрам', items: [
        { id: 'group-collapse', label: 'Свернуть', icon: ChevronUp, disabled: !node.expanded, onSelect: () => setExpanded(false) },
        { id: 'group-expand', label: 'Развернуть', icon: ChevronDown, disabled: Boolean(node.expanded), onSelect: () => setExpanded(true) },
        { type: 'separator', id: 'group-all-separator' },
        { id: 'group-collapse-all', label: 'Свернуть все', icon: ChevronsUp, onSelect: () => setExpanded(false, true) },
        { id: 'group-expand-all', label: 'Развернуть все', icon: ChevronsDown, onSelect: () => setExpanded(true, true) },
      ],
    })
  }

  const captureLayout = useCallback(() => {
    if (!api || api.isDestroyed() || restoringLayout.current) return
    const columns = journalColumnLayout(api.getColumnState())
    if (JSON.stringify(columns) !== JSON.stringify(settingsRef.current.columns)) updateSettings({ ...settingsRef.current, columns })
  }, [api, updateSettings])
  const applyLayout = useCallback((columns: JournalGridStorage['columns']) => {
    if (!api || api.isDestroyed()) return
    restoringLayout.current = true
    try { api.applyColumnState({ state: columns, applyOrder: true }) }
    finally { restoringLayout.current = false }
  }, [api])
  useEffect(() => { applyLayout(settingsRef.current.columns) }, [applyLayout])
  const viewId = workspaceParams.get('view')
  const appliedView = useRef<string | null>(null)
  type ViewSnapshot = Parameters<typeof reportView.applyViewSnapshot>[0]
  type SavedLayout = Pick<JournalGridStorage, 'appearance' | 'columns'>
  const priorView = useRef<{ snapshot: ViewSnapshot; preset: typeof reportView.activePreset; customHiddenFieldKeys: WeldFieldKey[]; layout: SavedLayout } | null>(null)
  function rememberLayout() {
    if (priorView.current) return
    priorView.current = {
      snapshot: { hiddenFieldKeys: [...reportView.hiddenFieldKeys], collapsedSections: [...reportView.collapsedSections], columnFilters: {}, sort },
      preset: reportView.activePreset, customHiddenFieldKeys: reportView.customHiddenFieldKeys,
      layout: { columns: api && !api.isDestroyed() ? journalColumnLayout(api.getColumnState()) : settingsRef.current.columns, appearance: settingsRef.current.appearance },
    }
  }
  function restoreLayout(layout: SavedLayout | undefined) {
    if (!layout) return
    updateSettings({ ...settingsRef.current, ...layout })
    applyLayout(layout.columns.length ? layout.columns : initialLayout.current)
  }
  useLayoutEffect(() => {
    if (appliedView.current === viewId) return
    const saved = reportView.savedViews.find(item => item.id === viewId)
    if (saved) {
      rememberLayout()
      // Applied filters are in the URL and may have changed after the operator
      // chose this layout. Restore presentation without replacing those filters.
      reportView.applyViewSnapshot(saved.snapshot, false)
      restoreLayout(settingsRef.current.views[saved.name.toLocaleLowerCase('ru')])
    } else if (priorView.current) {
      const previous = priorView.current
      priorView.current = null
      reportView.applyViewSnapshot(previous.snapshot, false, previous.preset, previous.customHiddenFieldKeys)
      restoreLayout(previous.layout)
    }
    appliedView.current = viewId
  })
  const view = {
    ...reportView,
    saveView: (name: string) => {
      if (!reportView.saveView(name)) return false
      const layout = { columns: journalColumnLayout(api?.getColumnState() ?? []), appearance: settingsRef.current.appearance }
      updateSettings({ ...settingsRef.current, ...layout, views: { ...settingsRef.current.views, [name.trim().toLocaleLowerCase('ru')]: layout } })
      return true
    },
    applySavedView: (saved: Parameters<typeof reportView.applySavedView>[0]) => {
      if (viewId === saved.id) {
        reportView.applySavedView(saved)
        restoreLayout(settingsRef.current.views[saved.name.toLocaleLowerCase('ru')])
      } else {
        props.onColumnFiltersChange(reportView.savedFilters(saved.snapshot))
        navigateWorkspace({ view: saved.id })
      }
    },
    deleteSavedView: (id: string) => {
      const name = reportView.savedViews.find(view => view.id === id)?.name.toLocaleLowerCase('ru')
      const views = { ...settingsRef.current.views }
      if (name) delete views[name]
      updateSettings({ ...settingsRef.current, views })
      if (viewId === id) {
        // Deleting a bookmark leaves the operator's current layout in place.
        priorView.current = null
        navigateWorkspace({ view: null }, { replace: true })
      }
      reportView.deleteSavedView(id)
    },
  }
  const appearance = settings.appearance
  const rowHeight = appearance.density === 'compact' ? (appearance.wrapText ? 42 : 34) : appearance.density === 'spacious' ? (appearance.wrapText ? 68 : 58) : (appearance.wrapText ? 54 : 46)
  const runtime = useRef({ props, getActionRow, canEditCell, canEditField, groupAnchor, inlineEdit })
  runtime.current = { props, getActionRow, canEditCell, canEditField, groupAnchor, inlineEdit }
  const previousGroupAnchor = useRef(groupAnchor)
  useEffect(() => {
    const previous = previousGroupAnchor.current
    previousGroupAnchor.current = groupAnchor
    if (api && !api.isDestroyed() && previous !== groupAnchor) {
      // A view can move the toggle to another column without changing any data.
      // Re-select the renderer only for those two columns, not on every scroll.
      api.refreshCells({ columns: [previous, groupAnchor], force: true })
    }
  }, [api, groupAnchor])
  const extraSignature = JSON.stringify((props.extraColumns ?? []).map(({ renderCell: _render, ...definition }) => definition))
  const rowActionsLabel = props.rowActions?.headerLabel
  const hasRowActions = Boolean(props.rowActions)
  const columns = useMemo<Array<ColDef<WeldRow> | ColGroupDef<WeldRow>>>(() => {
    const groups: Array<ColDef<WeldRow> | ColGroupDef<WeldRow>> = [{
      colId: GROUP_LABEL_COLUMN, headerName: 'Группа', initialWidth: 250, hide: true,
      pinned: 'left', lockPosition: 'left', lockVisible: true, suppressColumnsToolPanel: true,
      sortable: false, filter: false, suppressHeaderMenuButton: true,
      cellRendererSelector: ({ node }) => node.group ? { component: JournalGroupCell } : undefined,
    }]
    groups.unshift({ colId: 'ag-Grid-SelectionColumn', headerName: '', width: 46, minWidth: 46, maxWidth: 46,
      pinned: 'left', lockPosition: 'left', lockVisible: true, sortable: false, filter: false, resizable: false,
      suppressHeaderMenuButton: true, headerComponent: JournalServerSelectionHeader, cellRenderer: JournalServerSelectionCell })
    const extras = props.extraColumns ?? []
    const addExtras = (items: typeof extras) => items.forEach(extra => groups.push({
      groupId: `extra-${extra.key}`, headerName: extra.section,
      children: [{ colId: extra.key, headerName: extra.label, initialWidth: extra.width, sortable: false, filter: false,
        cellRenderer: JournalExtraCell }],
    }))
    for (const section of sections) {
      addExtras(extras.filter(extra => extra.insertBeforeSection === section.section))
      groups.push({ groupId: section.section, headerName: section.section, children: section.fields.map(field => ({
        colId: field.key, lockVisible: alwaysVisible.has(field.key), headerName: field.label, initialWidth: journalColumnWidth(field.key),
        initialPinned: field.key === 'line' || field.key === 'joint' ? 'left' : field.key === 'finalStatus' ? 'right' : undefined,
        sortable: !isVirtualWeldField(field), comparator: SERVER_ORDER,
        enableRowGroup: !isVirtualWeldField(field),
        filter: JOURNAL_SERVER_FILTER,
        ...(report === 'weldingJournal' ? {
          editable: ({ data, node }: EditableCallbackParams<WeldRow>) => !node.group && Boolean(runtime.current.inlineEdit.canEdit(data, field.key)),
          cellEditor: JournalCellEditor, cellEditorPopup: true, cellEditorPopupPosition: 'under' as const,
        } : {}),
        valueGetter: ({ data, node }) => node?.group ? data && journalGroup(data)?.key || '' : data ? (runtime.current.props.getDisplayValue ? runtime.current.props.getDisplayValue(data, field.key) : data[field.key]) : '',
        valueFormatter: ({ data, value }) => data ? journalClipboardValue(data, field.key, value) : String(value ?? ''),
        ...(closureDimension(field.key) ? {
          cellStyle: { paddingLeft: '8px', paddingRight: '8px' },
          cellRenderer: ({ data, node }: { data?: WeldRow; node: IRowNode<WeldRow> }) => !data || node.group ? null :
            <WorkClosureGridCell dimension={closureDimension(field.key)!} row={data}
              onOpen={() => setClosureDialog({ rows: [data], mode: 'card' })} />,
        } : { cellRendererSelector: ({ node }) => ({ component: node.group
          ? field.key !== runtime.current.groupAnchor ? JournalServerGroupValue : JournalGroupCell
          : PLAIN_FIELDS.has(field.key) || report === 'weldingJournal' && JOURNAL_INLINE_FIELDS.has(field.key) ? JournalPlainCell : JournalCell }) }),
        cellClass: REPORT_LEFT_ALIGNED_FIELDS.has(field.key) ? 'journal-cell-text-left' : undefined,
        cellClassRules: { 'journal-cell-highlight': ({ data }) => Boolean(data && runtime.current.props.highlightedCellKeys?.has(getCellKey(data.id, field.key))) },
      })) })
      addExtras(extras.filter(extra => extra.insertAfterSection === section.section))
    }
    addExtras(extras.filter(extra => !sections.some(section => section.section === (extra.insertBeforeSection ?? extra.insertAfterSection))))
    if (props.rowActions) groups.push({ colId: '__actions', lockVisible: true, headerName: props.rowActions.headerLabel ?? 'Действия', initialWidth: 108, minWidth: 108,
      sortable: false, filter: false, resizable: false, suppressHeaderMenuButton: true, cellRenderer: JournalReportActions })
    else if (!props.readOnly) groups.push({ colId: '__actions', lockVisible: true, headerName: 'Действия', initialWidth: 108, minWidth: 108,
      sortable: false, filter: false, resizable: false, suppressHeaderMenuButton: true, cellRenderer: JournalActions })
    return groups
  // Runtime callbacks live in refs/context: rebuilding columns on a page response
  // closes AG Grid's open filter and loses its focus/scroll.
  }, [sections, extraSignature, props.readOnly, hasRowActions, rowActionsLabel])
  useEffect(() => {
    if (!api || api.isDestroyed()) return
    const state = sections.flatMap(section => section.fields.map(field => ({
      colId: field.key, hide: !alwaysVisible.has(field.key) && (reportView.hiddenFieldKeys.has(field.key) || reportView.collapsedSections.has(section.section)),
    })))
    for (const extra of props.extraColumns ?? []) state.push({ colId: extra.key as WeldFieldKey, hide: Boolean(extra.collapsible && reportView.collapsedSections.has(extra.section)) })
    api.applyColumnState({ state })
  }, [api, sections, reportView.hiddenFieldKeys, reportView.collapsedSections, extraSignature, alwaysVisible])
  const defaultColDef = useMemo<ColDef<WeldRow>>(() => ({
    resizable: true, minWidth: 80, maxWidth: 1200, editable: false, cellDataType: false,
    suppressMovable: false, lockPinned: true, wrapHeaderText: true, suppressHeaderMenuButton: true,
    headerComponentParams: { innerHeaderComponent: JournalColumnHeading },
    loadingCellRenderer: JournalLoadingCell,
    suppressKeyboardEvent: ({ event, editing }) => !editing && event.key === 'Escape',
  }), [])
  useJournalScrollPlaceholder(frame, api, true, rowHeight, appearance.theme, appearance.stripes)
  useEffect(() => { if (api && !api.isDestroyed()) api.resetRowHeights() }, [api, rowHeight])
  const rowClassRules = useMemo(() => ({
    'journal-server-selected': ({ data }: { data: WeldRow | undefined }) => Boolean(data && !journalGroup(data) && selectedRowIds.has(data.id)),
    'journal-row-task': ({ data }: { data: WeldRow | undefined }) => Boolean(data && (props.dispatcherTaskRowIds?.has(data.id) || duplicates.has(getDuplicateKey(data) ?? ''))),
    'journal-row-highlight': ({ data }: { data: WeldRow | undefined }) => Boolean(data && props.highlightedRowIds?.has(data.id)),
  }), [selectedRowIds, props.dispatcherTaskRowIds, props.highlightedRowIds, duplicates])
  useLayoutEffect(() => {
    // AG's React props bridge runs in a passive effect. Commit row colours
    // before paint alongside the controlled journal checkboxes instead.
    if (api && !api.isDestroyed()) api.setGridOption('rowClassRules', rowClassRules)
  }, [api, rowClassRules])
  const resetLayout = () => {
    reportView.showAllFields()
    for (const section of reportView.collapsedSections) reportView.toggleSection(section)
    applyLayout(initialLayout.current)
    captureLayout()
  }
  const getColumnMenuItems = ({ column, columnGroup }: GetColumnMenuItemsParams<WeldRow>): Array<DefaultMenuItem | MenuItemDef<WeldRow>> => {
    const items: Array<DefaultMenuItem | MenuItemDef<WeldRow>> = []
    if (column?.isSortable()) {
      for (const direction of ['asc', 'desc', null] as const) items.push({
        name: direction === 'asc' ? LOCALE.sortAscending : direction === 'desc' ? LOCALE.sortDescending : LOCALE.sortUnSort,
        disabled: direction ? sort?.fieldKey === column.getColId() && sort.direction === direction : !sort,
        icon: `<span class="ag-icon ag-icon-${direction === 'asc' ? 'asc' : direction === 'desc' ? 'desc' : 'none'}" aria-hidden="true"></span>`,
        action: () => props.onSortChange?.(direction ? { fieldKey: column.getColId() as WeldFieldKey, direction } : null),
      })
      items.push('separator')
    }
    // Explicit menu items remain available with lockPinned; that flag prevents
    // edge/group dragging from silently changing which columns are pinned.
    if (column) items.push('pinSubMenu', 'separator', 'autoSizeThis')
    items.push('autoSizeAll')
    const fieldKey = column?.getColId() as WeldFieldKey | undefined
    const extra = props.extraColumns?.find(extra => extra.key === fieldKey && extra.collapsible)
    const groupId = columnGroup?.getGroupId()
    const sectionName = sections.find(section => section.section === groupId)?.section
      ?? props.extraColumns?.find(extra => `extra-${extra.key}` === groupId && extra.collapsible)?.section
    if (fieldKey && ((FIELD_BY_KEY.has(fieldKey) && !alwaysVisible.has(fieldKey)) || extra)) items.push('separator', {
      name: 'Скрыть столбец', icon: '<span class="ag-icon ag-icon-eye-slash" aria-hidden="true"></span>',
      action: () => extra ? reportView.toggleSection(extra.section) : reportView.toggleField(fieldKey),
    })
    if (sectionName) items.push('separator', {
      name: 'Скрыть раздел', icon: '<span class="ag-icon ag-icon-eye-slash" aria-hidden="true"></span>',
      action: () => reportView.toggleSection(sectionName),
    })
    if (column?.getColDef().enableRowGroup) items.push('separator', column.isRowGroupActive() ? 'rowUnGroup' : 'rowGroup')
    else if (column?.getColDef().showRowGroup) items.push('separator', 'rowUnGroup')
    items.push('separator', { name: 'Выбрать столбцы', icon: '<span class="ag-icon ag-icon-columns" aria-hidden="true"></span>', action: () => setOpenColumnsRequest(value => value + 1) },
      { name: 'Сбросить столбцы', action: resetLayout, icon: '<span class="ag-icon ag-icon-cancel" aria-hidden="true"></span>' })
    return items
  }
  const findTabCell = (previous: CellPosition | null, backwards: boolean): CellPosition | false => {
    if (!api || !rowsReady) return false
    const visible = api.getAllDisplayedColumns()
    const count = api.getDisplayedRowCount()
    const direction = backwards ? -1 : 1
    const start = previous ? previous.rowIndex * visible.length + visible.indexOf(previous.column) : backwards ? count * visible.length : -1
    for (let index = start + direction; index >= 0 && index < count * visible.length; index += direction) {
      const rowIndex = Math.floor(index / visible.length), column = visible[index % visible.length]
      const node = api.getDisplayedRowAtIndex(rowIndex)
      if (!node?.data) return { rowIndex, column, rowPinned: null }
      const id = column.getColId()
      const row = getActionRow(node.data)
      const selectable = id.startsWith('ag-Grid-SelectionColumn') && props.selectable && (props.isRowSelectable?.(row) ?? true)
      const action = id === '__actions' || props.extraColumns?.some(extra => extra.key === id)
      if (selectable || action || (FIELD_BY_KEY.has(id as WeldFieldKey) && canEditCell(row, id as WeldFieldKey))) return { rowIndex, column, rowPinned: null }
    }
    return false
  }
  const context = useJournalCellContext(props, getActionRow, canEditCell, openMenu)
  const filterContext = useMemo(() => ({ report, columnFilters, onColumnFiltersChange: props.onColumnFiltersChange,
    deferModelChanges: true, onClosureSummary: canViewClosures ? (dimension: ClosureDimension, filter: WorkClosureFilter) => setClosureSummaryFilter({ dimension, filter }) : undefined }), [report, columnFilters, props.onColumnFiltersChange, canViewClosures])
  const progressServerSort = (target: Element) => {
    if (target.closest('button, input, .ag-header-cell-filter-button, .ag-header-cell-menu-button, .ag-header-cell-resize')) return false
    const id = target.closest('.ag-header-cell')?.getAttribute('col-id')
    const column = id ? api?.getColumn(id) : null
    if (!column?.isSortable()) return false
    if (column.isMoving() || Date.now() - lastHeaderMove.current < 50) return true
    api?.setFocusedHeader(column)
    const previous = sort && sort.fieldKey === id ? sort.direction : null
    const direction = previous === 'asc' ? 'desc' : previous === 'desc' ? null : 'asc'
    props.onSortChange?.(direction ? { fieldKey: id as WeldFieldKey, direction } : null)
    return true
  }
  const extrasContext = useMemo(() => ({ table: { rowsReady, extraColumns: props.extraColumns, rowActions: props.rowActions }, getActionRow }), [rowsReady, props.extraColumns, props.rowActions, getActionRow])
  return <JournalServerSelectionContext.Provider value={serverGrid.selectionContext}><JournalGridContext.Provider value={context}><JournalFilterContext.Provider value={filterContext}><JournalExtrasContext.Provider value={extrasContext}><JournalGroupAnchor.Provider value={groupAnchor}>
    <section data-weld-report-grid={report} data-welding-journal-grid={report === 'weldingJournal' ? '' : undefined} data-psto-grid={report === 'heatTreatment' ? '' : undefined} data-lnk-grid={report === 'lnk' ? '' : undefined} className="min-w-0 w-full journal-server-section" onContextMenuCapture={event => event.preventDefault()}>
      {closureSummaryFilter && canViewClosures && <WorkClosureSummary {...closureSummaryFilter} columnFilters={columnFilters}
        onClose={() => setClosureSummaryFilter(null)} onSelect={filter => {
          props.onColumnFiltersChange(withClosureColumnFilters(columnFilters, filter))
          setClosureSummaryFilter(null)
        }} />}
      {closureDialog && canViewClosures && (closureDialog.mode === 'card' || can('closures.edit')) ? <LargeDialogShell ariaLabel="Закрытие работ" onEscape={() => setClosureDialog(null)} maxWidthClassName="max-w-3xl">
        <div className="flex items-center justify-between border-b px-5 py-4">
          <div><h2 className="font-semibold text-slate-900">{closureDialog.mode === 'card' ? 'Карточка стыка · Закрытие работ' : closureDialog.mode === 'rateCode' ? 'Назначить расценки' : 'Указать КС3'}</h2>
          <p className="text-sm text-slate-500">{closureDialog.mode === 'card' ? [closureDialog.rows[0].line, closureDialog.rows[0].joint].filter(Boolean).join(' · ') : 'Выбрано стыков: ' + closureDialog.rows.length}</p></div>
          <Button variant="ghost" onClick={() => setClosureDialog(null)}>Закрыть</Button>
        </div>
        <div className="min-h-0 overflow-y-auto p-5"><WorkClosureEditor rows={closureDialog.rows} mode={closureDialog.mode} editable={can('closures.edit')}
          onDone={closureDialog.mode === 'card' ? undefined : () => setClosureDialog(null)} /></div>
      </LargeDialogShell> : null}
      <div className="journal-server-task-panels">{props.reportTaskPanels}</div>
      {viewId && !reportView.savedViews.some(item => item.id === viewId) ? <p role="status" className="px-3 py-1 text-sm text-slate-600">Этот сохранённый вид таблицы недоступен в вашем профиле. Применены условия отбора из ссылки.</p> : null}
      <JournalGridToolbar settingsLabel={profile.settingsLabel} summary={props.renderSummary?.(<JournalGroupingControls scope="journal" groups={groupings} onChange={ids => api?.setRowGroupColumns(ids)} />)} sections={viewSections} alwaysVisible={alwaysVisible} view={view}
        openColumnsRequest={openColumnsRequest} appearance={appearance}
        onAppearanceChange={appearance => updateSettings({ ...settingsRef.current, appearance })}
        onResetLayout={resetLayout}
        hasFilters={Object.values(columnFilters).some(Boolean)} onClearFilters={() => props.onColumnFiltersChange({})} />
      <div ref={pageTrack} className="journal-page-track">
      <div ref={pageStage} className="journal-page-stage">
      <div ref={frame} className={`journal-grid-frame grid-result-motion journal-theme-${appearance.theme} journal-density-${appearance.density} ${appearance.taskFill ? 'journal-task-fill' : ''} ${appearance.wrapText ? 'journal-wrap-text' : 'journal-no-wrap'} ${appearance.verticalLines ? 'journal-vertical-lines' : ''} ${appearance.stripes ? 'journal-stripes' : ''}`} data-journal-updating={!rowsReady ? '' : undefined} aria-label={profile.title} aria-busy={!rowsReady} onContextMenu={event => {
          event.preventDefault()
          setMenuInput(true)
          const groupRow = event.target instanceof Element ? event.target.closest<HTMLElement>('.ag-row-group') : null
          if (groupRow) {
            const node = api?.getDisplayedRowAtIndex(Number(groupRow.getAttribute('row-index')))
            if (node?.group) openGroupMenu(node, groupRow, { x: event.clientX, y: event.clientY })
            return
          }
          const cell = event.target instanceof Element ? event.target.closest<HTMLElement>('.ag-cell') : null
          const rowId = cell?.closest('[row-id]')?.getAttribute('row-id')
          const node = rowId ? api?.getRowNode(rowId) : null
          if (!node?.data || node.rowIndex == null || !cell) return
          const id = cell.getAttribute('col-id') ?? ''
          cell.focus({ preventScroll: true })
          api?.setFocusedCell(node.rowIndex, id)
          openMenu(node.data, { x: event.clientX, y: event.clientY, anchorElement: cell }, FIELD_BY_KEY.has(id as WeldFieldKey) ? id as WeldFieldKey : undefined)
        }}
        onPasteCapture={inlineEdit.paste}
        onPointerDownCapture={event => {
          if (event.button === 2 && event.target instanceof Element && event.target.closest('.ag-cell')) {
            // AG normally turns a right click outside a range into a new range.
            // Keep deliberate selections intact for the Copy command instead.
            event.preventDefault(); event.stopPropagation()
          } else if (event.button === 0) {
            setMenuInput(false)
            // AG focuses checkbox cells but deliberately skips its range
            // handler for widgets. A plain click must not leave an older
            // range painted as a second focus elsewhere in the table.
            if (!event.metaKey && !event.ctrlKey && !event.shiftKey
              && event.target instanceof Element && event.target.closest('.journal-server-checkbox')) api?.clearCellSelection()
          }
        }}
        onClickCapture={event => {
          if (event.target instanceof Element && event.target.closest('.journal-group-toggle')) groupMotion.begin()
          if (event.target instanceof Element && progressServerSort(event.target)) { event.preventDefault(); event.stopPropagation() }
        }}
        onKeyDownCapture={event => {
          setMenuInput(false)
          if (event.target instanceof Element && event.target.closest('.journal-inline-editor')) return
          if (inlineEnabled && ['Delete', 'Backspace'].includes(event.key) && event.target instanceof Element && event.target.closest('.ag-cell')
            && !event.target.closest('input, textarea, select, [contenteditable], .ag-menu')) {
            event.preventDefault(); event.stopPropagation(); inlineEdit.clear(); return
          }
          if (api && gridHeaderKeyboard(event, api, {
            toggleSelection: props.selectable ? () => serverGrid.selectionContext?.toggle() : undefined,
            openFilter: id => { popupColumn.current = id },
          })) return
          if ((event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) && event.target instanceof Element) {
            const cell = event.target.closest<HTMLElement>('.ag-cell')
            const row = cell?.closest<HTMLElement>('[row-index]')
            const node = row ? api?.getDisplayedRowAtIndex(Number(row.getAttribute('row-index'))) : null
            if (cell && node) {
              event.preventDefault(); event.stopPropagation()
              const rect = cell.getBoundingClientRect()
              const position = { x: rect.left, y: rect.bottom, anchorElement: cell }
              if (node.group) openGroupMenu(node, cell, position)
              else if (node.data) {
                const id = cell.getAttribute('col-id') as WeldFieldKey
                openMenu(node.data, position, FIELD_BY_KEY.has(id) ? id : undefined)
              }
              return
            }
          }
          if (event.target instanceof Element && event.target.closest('.ag-row-group') && ['ArrowLeft', 'ArrowRight', 'Enter', 'F2'].includes(event.key)) groupMotion.begin()
          if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey && event.target instanceof Element && progressServerSort(event.target)) {
            event.preventDefault(); event.stopPropagation(); return
          }
          if (!rowsReady && event.target instanceof Element && event.target.closest('.ag-row')
            && !['Escape', 'Tab'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); return }
          if (props.selectable && event.key === ' ' && !event.altKey && !event.ctrlKey && !event.metaKey
            && event.target instanceof Element
            && (event.shiftKey && event.target.matches('.journal-server-checkbox input[type=checkbox]') && Boolean(api?.getCellRanges()?.length)
              || !event.target.closest('button, a, input, textarea, select, [contenteditable], .ag-menu'))) {
            const cell = event.target.closest('.ag-cell')
            const row = cell?.closest('[row-index]')
            if (row) {
              // Journal checkboxes use exact server-backed selection, not AG's
              // loaded-row selection. Consume repeats and pending/stub presses
              // too, so holding Space cannot toggle twice or scroll the page.
              // Shift+Space also owns a range drawn through checkbox inputs;
              // cancel their native single-row toggle on keyup in that case.
              event.preventDefault(); event.stopPropagation()
              const node = api?.getDisplayedRowAtIndex(Number(row.getAttribute('row-index')))
              if (!event.repeat && !serverGrid.selectionContext?.pending) {
                if (event.shiftKey) serverGrid.selectRange()
                else if (node?.data) serverGrid.selectionContext?.toggle(node.data)
              }
              return
            }
          }
          if (event.target instanceof Element && isCopyShortcut(event.nativeEvent)) {
            // A pointer range can start on our native checkbox and leave focus
            // there. Filter checkboxes (including portals) still own their keys.
            const selectionCheckbox = event.target.matches('.journal-server-checkbox input[type="checkbox"]')
              && event.target.closest('.ag-cell, .ag-header-cell')
            if ((!event.target.closest('input') || selectionCheckbox)
              && !event.target.closest('textarea, [contenteditable=true], .ag-menu, .ag-popup-child, .journal-filter')) {
              event.preventDefault(); event.stopPropagation(); if (!event.repeat) copyRange(); return
            }
          }
          // AG closes its popup at document level without consuming Escape. Handle
          // it before that, otherwise the report clears filters in the same event.
          if (event.target instanceof Element && !event.target.closest('.ag-menu')) {
            const groupRow = event.target.closest<HTMLElement>('.ag-row-group')
            if (groupRow && ['Enter', 'F2'].includes(event.key)) {
              const groupNode = api?.getDisplayedRowAtIndex(Number(groupRow.getAttribute('row-index')))
              if (groupNode?.group) {
                event.preventDefault(); event.stopPropagation()
                const checkbox = event.target.closest('.ag-cell')?.querySelector<HTMLInputElement>('input[type=checkbox]')
                if (checkbox) { if (rowsReady && !checkbox.disabled) checkbox.click() }
                else {
                  // Expanding changes positional ranges. Keep the keyboard
                  // column instead of jumping to the group's title column.
                  const colId = event.target.closest('.ag-cell')?.getAttribute('col-id')
                  api?.clearCellSelection()
                  groupNode.setExpanded(!groupNode.expanded, event.nativeEvent, true)
                  if (colId && groupNode.rowIndex != null) api?.setFocusedCell(groupNode.rowIndex, colId)
                }
                return
              }
            }
            const headerCheckbox = event.target.closest('.ag-header-cell')?.querySelector<HTMLInputElement>('input[type=checkbox]:not(:disabled)')
            if (headerCheckbox && ['Enter', 'F2'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); if (rowsReady) headerCheckbox.click(); return }
            const cell = event.target.closest<HTMLElement>('.ag-cell')
            const rowElement = cell?.closest<HTMLElement>('[row-index]')
            const node = rowElement ? api?.getDisplayedRowAtIndex(Number(rowElement.getAttribute('row-index'))) : null
            const colId = cell?.getAttribute('col-id')
            if (cell && colId && event.key === 'Tab' && (colId === '__actions' || cell.querySelector('[data-joint-next-action-cell]'))) {
              const buttons = [...cell.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
              const current = buttons.indexOf(event.target as HTMLButtonElement)
              const next = current + (event.shiftKey ? -1 : 1)
              if (buttons.length && next >= 0 && next < buttons.length) { event.preventDefault(); event.stopPropagation(); buttons[next].focus({ preventScroll: true }); return }
            }
            if (cell && colId && node && ['Enter', 'F2'].includes(event.key)) {
              event.preventDefault(); event.stopPropagation()
              if (!rowsReady) return
              if (node.rowIndex != null) api?.setFocusedCell(node.rowIndex, colId)
              focus.remember()
              if (!node.group && inlineEdit.canEdit(node.data, colId as WeldFieldKey) && node.rowIndex != null) {
                api?.startEditingCell({ rowIndex: node.rowIndex, colKey: colId }); return
              }
              const control = (event.target.closest('button, input[type=checkbox]') ?? cell.querySelector('[data-joint-next-action-cell] button:last-of-type:not(:disabled)') ?? cell.querySelector('button:not(:disabled), input[type=checkbox]:not(:disabled)')) as HTMLElement | null
              if (control && !control.matches(':disabled')) control.click()
              else if (node.data && FIELD_BY_KEY.has(colId as WeldFieldKey) && canEditCell(getActionRow(node.data), colId as WeldFieldKey)) props.onEdit?.(getActionRow(node.data), colId as WeldFieldKey)
              else if (node.group) node.setExpanded(!node.expanded)
              return
            }
            // Nested buttons must not retain native arrow-key scrolling behavior.
            if (cell && colId && node?.rowIndex != null && event.key.startsWith('Arrow')) {
              api?.setFocusedCell(node.rowIndex, colId)
            }
          }
          if (event.key !== 'Escape' || !(event.target instanceof Element) || !event.target.closest('.ag-menu')) return
          event.preventDefault(); event.stopPropagation()
          api?.hidePopupMenu()
          api?.hideColumnFilter()
          if (popupColumn.current) api?.setFocusedHeader(popupColumn.current)
        }}>
        <AgGridReact<WeldRow>
          {...(report === 'weldingJournal' ? { readOnlyEdit: true, stopEditingWhenCellsLoseFocus: true, suppressStartEditOnTab: true,
            onCellEditRequest: inlineEdit.edit, onCellEditingStarted: inlineEdit.startEdit } : {})}
          initialState={groupSession.initialState}
          onGridPreDestroyed={event => groupSession.capture(event.api)}
          postProcessPopup={positionGridPopup}
          rowModelType="serverSide"
          // The document owns vertical scrolling. Keep AG's mirrored scrollbar
          // gutter stable when the last row comes into view beneath the heading.
          alwaysShowVerticalScroll
          cacheBlockSize={100} maxBlocksInCache={5} maxConcurrentDatasourceRequests={2} blockLoadDebounceMillis={0} purgeClosedRowNodes
          serverSideSortAllLevels suppressServerSideFullWidthLoadingRow
          ssrmExpandAllAffectsAllRows
          getChildCount={data => journalGroup(data)?.childCount ?? 0}
          onRowGroupOpened={serverGrid.groupOpened}
          theme={THEMES[appearance.theme]} columnDefs={columns} defaultColDef={defaultColDef}
          getRowId={({ data }) => serverGrid.getRowId(data)}
          onGridReady={event => { initialLayout.current = journalColumnLayout(event.api.getColumnState()); setApi(event.api) }}
          rowHeight={rowHeight}
          headerHeight={60} groupHeaderHeight={30} rowBuffer={8}
          animateRows={false} suppressScrollOnNewData enableFilterHandlers suppressMultiSort preventDefaultOnContextMenu suppressDragLeaveHidesColumns maintainColumnOrder
          cellSelection={CELL_SELECTION}
          onCellSelectionChanged={updateRangeSummary}
          onModelUpdated={serverGrid.modelUpdated}
          onStoreRefreshed={serverGrid.storeRefreshed}
          onCellFocused={focus.remember}
          tabToNextCell={({ backwards, previousCellPosition }) => findTabCell(previousCellPosition, backwards)}
          tabToNextHeader={({ backwards }) => { const next = findTabCell(null, backwards); if (!next) return false; api?.setFocusedCell(next.rowIndex, next.column); return true }}
          tabToNextGridContainer={({ nextContainer, backwards }) => nextContainer === 'gridBody' ? findTabCell(null, backwards) : undefined}
          groupDefaultExpanded={0} groupDisplayType="custom" suppressGroupChangesColumnVisibility
          onDisplayedColumnsChanged={event => updateGroupAnchor(event.api)}
          onColumnRowGroupChanged={event => {
            serverGrid.resetLayout()
            setGroupings(event.api.getRowGroupColumns().map(column => ({ id: column.getColId(), label: column.getColDef().headerName ?? column.getColId() })))
            updateGroupAnchor(event.api)
            captureLayout(); updateRangeSummary()
          }}
          onSortChanged={event => {
            if (!['uiColumnSorted', 'columnMenu'].includes(event.source)) return
            const sorted = event.api.getColumnState().find(column => column.sort)
            const next = sorted ? { fieldKey: sorted.colId as WeldFieldKey, direction: sorted.sort! } : null
            if (next?.fieldKey !== sort?.fieldKey || next?.direction !== sort?.direction) props.onSortChange?.(next)
          }}
          onColumnMenuVisibleChanged={event => { if (event.visible) popupColumn.current = event.column?.getColId() ?? null }}
          getColumnMenuItems={getColumnMenuItems}
          onColumnResized={event => { serverGrid.trimCache(); if (event.finished) captureLayout() }}
          onColumnMoved={event => { lastHeaderMove.current = Date.now(); if (event.finished) captureLayout() }} onColumnPinned={captureLayout}
          onBodyScroll={() => { serverGrid.trimCache() }}
          onCellDoubleClicked={event => {
            const field = event.column.getColId() as WeldFieldKey
            if (report === 'weldingJournal' && JOURNAL_INLINE_FIELDS.has(field)) return
            if (rowsReady && !event.node.group && event.data && FIELD_BY_KEY.has(field) && canEditCell(event.data, field) && !(event.event?.target as HTMLElement)?.closest('button')) props.onEdit?.(getActionRow(event.data), field)
          }}
          getRowClass={groupRowClass}
          overlayNoRowsTemplate='<span class="text-slate-500">Нет стыков по выбранным условиям</span>'
          localeText={LOCALE}
        />
        <JournalCellTooltip frame={frame} enabled />
        {props.journalServer?.error ? <div className="journal-update-notice journal-load-error" role="alert">
          <span title={props.journalServer.error.message}>Не удалось загрузить строки.</span>
          <button type="button" onClick={props.journalServer.retry}>Повторить загрузку</button>
        </div> : null}
      </div>
      <div data-journal-footer className="journal-footer rounded-b-xl border border-t-0 border-slate-200 bg-slate-50 px-3 text-xs text-slate-500">
        {inlineEnabled && inlineEdit.status.message && <span role={inlineEdit.status.error ? 'alert' : 'status'} className={`flex min-w-0 items-center gap-2 ${inlineEdit.status.error ? 'text-red-700' : ''}`} data-testid="journal-inline-status">
          <span className="truncate" title={inlineEdit.status.details ?? inlineEdit.status.message}>{inlineEdit.status.message}</span>
          {inlineEdit.status.error && <><button type="button" className="shrink-0 underline" onClick={inlineEdit.showError}>Подробнее</button><button type="button" className="shrink-0 rounded px-1 hover:bg-slate-200" aria-label="Закрыть сообщение о вводе в таблицу" title="Закрыть сообщение" onClick={inlineEdit.dismiss}>×</button></>}
        </span>}
        {props.journalServer.updatesAvailable ? <span className="journal-freshness-notice" role="status">
          <span>Есть обновления</span>
          <button type="button" onClick={props.journalServer.retry} disabled={!rowsReady}>Обновить таблицу</button>
        </span> : null}
        {!rowsReady && !props.journalServer?.error ? <span className="journal-footer-update" role="status">Обновление…</span> : null}
        <span className="journal-loaded-count">{props.totalCount === undefined ? 'Подсчёт…' : `Найдено: ${props.totalCount}`}</span>
        <div className="journal-footer-right">
        <div className="journal-range-summary" aria-label="Статистика выделения" title="Выбрано — записей галочками. Стыков, WDI и Сварка считаются по области, если она выделена, иначе по выбранным. После разделителя — статистика ячеек области, включая незагруженные строки.">
          {selectedRowIds.size > 0 ? <div className="flex items-center gap-2" aria-label={report !== 'weldingJournal' ? 'Действия с выбранными стыками' : undefined}>
            <span>Выбрано: <JournalSummaryValue label="Выбрано" value={selectedRowIds.size} /></span>
            {report !== 'weldingJournal' && props.getContextMenuItems ?
              <button type="button" data-journal-selection-actions className="journal-input text-sky-700 disabled:opacity-50" disabled={!rowMenu.selectionAvailable}
                onClick={event => {
                  const anchorElement = event.currentTarget
                  const rect = anchorElement.getBoundingClientRect()
                  rowMenu.openSelection({ x: rect.left, y: rect.bottom + 4, anchorElement, closeOnScroll: false })
                }}>Действия</button>
              : null}
          </div> : null}
          <JournalSelectionSummary ids={selectedRowIds} identity={props.journalServer?.identity} ready={rowsReady} range={serverGrid.summaryRange} recoverRevision={props.journalServer?.recoverRevision} expired={props.journalServer.revisionExpired} getSnapshot={props.journalServer.getSnapshot} />
          {serverGrid.rangeState || rangeSummary.count > 0 ? <div className="journal-cell-range-summary" aria-label="Статистика ячеек" data-separated={Boolean(selectedRowIds.size || serverGrid.summaryRange)}>
          {serverGrid.rangeState ? <span role="status">{serverGrid.rangeState}</span> : null}
          {!serverGrid.rangeState && rangeSummary.average !== null ? <span>Среднее: <JournalSummaryValue label="Среднее" value={formatJournalNumber(rangeSummary.average)} /></span> : null}
          {!serverGrid.rangeState && rangeSummary.count > 0 ? <span>Количество: <JournalSummaryValue label="Количество" value={rangeSummary.count} /></span> : null}
          {!serverGrid.rangeState && rangeSummary.numericCount > 0 ? <span>Сумма: <JournalSummaryValue label="Сумма" value={rangeSummary.exactSum === undefined ? formatJournalNumber(rangeSummary.sum) : formatSupportLengthDecimal(rangeSummary.exactSum)} /></span> : null}
          </div> : null}
        </div>
        </div>
      </div>
      </div>
      </div>
      <ContextActionMenu menu={rowMenu.menu} panelClassName="journal-context-menu" onClose={() => {
        const anchor = rowMenu.menu?.anchorElement
        rowMenu.close()
        requestAnimationFrame(() => {
          if (anchor instanceof HTMLButtonElement && anchor.hasAttribute('data-journal-selection-actions')) {
            if (anchor.isConnected && document.activeElement === document.body && !isModalDialogOpen()) anchor.focus({ preventScroll: true })
          } else focus.restore()
        })
      }} autoFocus={pointerMenu ? 'panel' : true} />
    </section>
  </JournalGroupAnchor.Provider></JournalExtrasContext.Provider></JournalFilterContext.Provider></JournalGridContext.Provider></JournalServerSelectionContext.Provider>
}
