import { useWorkspaceNavigation, useWorkspaceParam } from '@/lib/workspace-navigation'
import { deepEqual } from '@tanstack/react-router'
import { useSearchHistory } from '@/lib/use-search-history'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'
import { useWorkspaceFormGuard, useWorkspaceText, workspaceRecordId } from '@/lib/use-workspace-form-navigation'
import { useAccess } from '@/lib/security-context'
import { getTodayIsoDate } from '@/lib/date-format'
import { createEmptyWelderStampFilters, filterWelderStampRecords } from '@/lib/welder-stamp-filters'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FileText, Plus, Stamp, UsersRound } from 'lucide-react'
import { DialogHeader } from '@/components/dialog-header'
import { ReportPageHeader } from '@/components/report-page-header'
import { LargeDialogShell } from '@/components/large-dialog-shell'
import { SpecialistsRegistry } from '@/components/specialists-registry'
import { Button } from '@/components/ui/button'
import { WelderStampsCreatePanel } from '@/components/welder-stamps-create-panel'
import { WelderStampsFiltersPanel } from '@/components/welder-stamps-filters-panel'
import { WelderStampsRecordsTable } from '@/components/welder-stamps-records-table'
import { WelderStampSuspensionsPanel } from '@/components/welder-stamp-suspensions-panel'
import { hasWelderStampRangeFilters } from '@/lib/welder-stamp-filters'
import {
  groupWelderStampRecordsByStatus,
  type WelderStampRegistryStatus,
} from '@/lib/welder-stamp-registry-summary'
import type { WelderStampFilters, WelderStampRecord, WelderStampSuspensionRecord } from '@/lib/welder-stamp-types'
import { WelderStampExpandedDetails } from './welder-stamp-detail-panel'

export type WelderStampsRegistryProps = {
  onTasksVisibilityChange?: (visible: boolean) => void
  records: WelderStampRecord[]
  allRecords: WelderStampRecord[]
  suspensionRecords: WelderStampSuspensionRecord[]
  draft: WelderStampRecord
  suspensionDraft: WelderStampSuspensionRecord
  suspensionEditorOpenSignal?: number
  search: string
  filters: WelderStampFilters
  editingId: number | null
  onSearchChange: (value: string) => void
  onFiltersChange: (value: WelderStampFilters) => void
  onDraftChange: <K extends keyof WelderStampRecord>(field: K, value: WelderStampRecord[K]) => void
  onSuspensionDraftChange: (field: keyof WelderStampSuspensionRecord, value: string) => void
  onSave: () => boolean | Promise<boolean | undefined>
  onSaveSuspension: () => boolean | Promise<boolean | undefined>
  onReset: () => void
  onResetSuspension: () => void
  onEdit: (record: WelderStampRecord) => void
  onEditSuspension: (record: WelderStampSuspensionRecord) => void
  onArchive: (id: number) => void
  onRestore: (id: number) => void
  onArchivePermit: (recordId: number, permitKind: 'naks' | 'dls', permitId: string) => void
  onRestorePermit: (recordId: number, permitKind: 'naks' | 'dls', permitId: string) => void
  onDelete: (id: number) => void
  onDeleteSuspension: (id: number) => void
}

const WELDER_STAMP_STATUS_OPTIONS: Array<{
  id: WelderStampRegistryStatus
  label: string
  description: string
  activeClassName: string
}> = [
  { id: 'all', label: 'Все клейма', description: 'Все записи справочника без дополнительного ограничения по состоянию.', activeClassName: 'border-sky-300 bg-sky-50 text-sky-900' },
  { id: 'active', label: 'Действующие', description: 'Активные заполненные клейма без приостановки; до окончания допуска больше 30 дней.', activeClassName: 'border-emerald-300 bg-emerald-50 text-emerald-900' },
  { id: 'soon', label: 'Скоро истекают', description: 'До ближайшего действующего допуска НАКС осталось не более 30 дней.', activeClassName: 'border-amber-300 bg-amber-50 text-amber-900' },
  { id: 'expired', label: 'Истекли', description: 'Ближайший допуск НАКС уже истек.', activeClassName: 'border-rose-300 bg-rose-50 text-rose-900' },
  { id: 'archived', label: 'В архиве', description: 'Клейма, перенесенные в архив.', activeClassName: 'border-slate-400 bg-slate-100 text-slate-900' },
  { id: 'suspended', label: 'Приостановлены', description: 'Клейма с действующим периодом приостановки на текущую дату.', activeClassName: 'border-orange-300 bg-orange-50 text-orange-900' },
  { id: 'incomplete', label: 'Нужно заполнить', description: 'Активные записи, которые не проходят текущую проверку заполнения справочника.', activeClassName: 'border-violet-300 bg-violet-50 text-violet-900' },
]

const REGISTRY_TABS = [
  { id: 'registry', label: 'Клейма', Icon: Stamp },
  { id: 'specialists', label: 'Специалисты', Icon: UsersRound },
  { id: 'technologyCards', label: 'Технологические карты', Icon: FileText },
] as const

const stampRangeFields = Object.keys(createEmptyWelderStampFilters()) as (keyof WelderStampFilters)[]
const stampLocationKeys = ['tab', 'stamp', 'stampView', 'panel', 'permit', ...stampRangeFields]

type CardsRegistryComponent = typeof import('./technology-cards-registry')['TechnologyCardsRegistry']

export function WelderStampsRegistry({ header, taskPanels, onTasksVisibilityChange, ...props }: WelderStampsRegistryProps & { header?: ReactNode; taskPanels?: ReactNode }) {
  const [activeTab] = useWorkspaceParam('tab', REGISTRY_TABS.map(tab => tab.id), 'registry')
  const { params, update } = useWorkspaceNavigation(['q', 'filter'])
  const filtersByTab = useRef(new Map<string, { q: string | null; filter: string | null }>())
  function setActiveTab(tab: typeof activeTab) {
    if (tab === activeTab) return
    filtersByTab.current.set(activeTab, { q: params.get('q'), filter: params.get('filter') })
    const filters = filtersByTab.current.get(tab)
    update({ tab, q: filters?.q ?? null, filter: filters?.filter ?? null, card: null, specialist: null, panel: null, permit: null })
  }
  const [CardsRegistry, setCardsRegistry] = useState<CardsRegistryComponent>()
  const [cardsFailure, setCardsFailure] = useState<{ cause: unknown } | null>(null)
  const [registryOpened, setRegistryOpened] = useState(activeTab === 'registry')
  useEffect(() => { if (activeTab === 'registry') setRegistryOpened(true) }, [activeTab])
  useEffect(() => { onTasksVisibilityChange?.(activeTab === 'registry') }, [activeTab, onTasksVisibilityChange])
  useEffect(() => {
    if (activeTab !== 'technologyCards' || CardsRegistry) return
    let active = true
    // Commit the loaded tab immediately, including during same-route history updates.
    void import('./technology-cards-registry').then(module => {
      if (active) setCardsRegistry(() => module.TechnologyCardsRegistry)
    }, cause => { if (active) setCardsFailure({ cause }) })
    return () => { active = false }
  }, [activeTab, CardsRegistry])
  useEffect(() => {
    if ((props.suspensionEditorOpenSignal ?? 0) > 0) setActiveTab('registry')
  }, [props.suspensionEditorOpenSignal])

  if (activeTab === 'technologyCards' && cardsFailure) throw cardsFailure.cause
  return (
    <div className="min-w-0 space-y-4">
      <div role="tablist" aria-label="Разделы справочников" className="sticky top-0 z-40 flex h-14 gap-1 overflow-x-auto rounded-lg border border-slate-200 bg-white p-1.5 shadow-sm shadow-slate-100">
        {REGISTRY_TABS.map(({ id, label, Icon }, index) => (
          <button key={id} id={`stamp-tab-${id}`} type="button" role="tab" aria-label={label} aria-selected={activeTab === id}
            aria-controls={`stamp-panel-${id}`} tabIndex={activeTab === id ? 0 : -1}
            onClick={() => setActiveTab(id)}
            onKeyDown={event => {
              const next = event.key === 'ArrowRight' ? (index + 1) % REGISTRY_TABS.length
                : event.key === 'ArrowLeft' ? (index + REGISTRY_TABS.length - 1) % REGISTRY_TABS.length
                : event.key === 'Home' ? 0 : event.key === 'End' ? REGISTRY_TABS.length - 1 : undefined
              if (next === undefined) return
              event.preventDefault()
              setActiveTab(REGISTRY_TABS[next].id)
              document.getElementById(`stamp-tab-${REGISTRY_TABS[next].id}`)?.focus({ preventScroll: true })
            }}
            className={`inline-flex min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-1 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 sm:flex-none sm:gap-2 sm:px-3 sm:text-sm ${activeTab === id ? 'bg-sky-50 text-sky-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-800'}`}>
            <Icon aria-hidden="true" className="hidden h-4 w-4 shrink-0 sm:block" /><span className="min-w-0 break-words leading-4">{id === 'technologyCards' ? <><span className="sm:hidden">Техкарты</span><span className="hidden sm:inline">{label}</span></> : label}</span>
          </button>
        ))}
      </div>
      {activeTab === 'specialists' ? <div role="tabpanel" id="stamp-panel-specialists" aria-labelledby="stamp-tab-specialists"><SpecialistsRegistry /></div> : null}
      {/* Keep the registry mounted: switching to the reference must not reset
          filters, expanded cards or suspension editor state, or refetch data. */}
      <div id="stamp-panel-registry" role="tabpanel" aria-labelledby="stamp-tab-registry" hidden={activeTab !== 'registry'}>
        {(registryOpened || activeTab === 'registry') && <div className="space-y-4">
          {header ?? <ReportPageHeader title="Клейма" stickyLeft={0} fluid />}
          {taskPanels}
          <MemoizedWelderStampsRegistryContent {...props} />
        </div>}
      </div>
      <div id="stamp-panel-technologyCards" role="tabpanel" aria-labelledby="stamp-tab-technologyCards" hidden={activeTab !== 'technologyCards'}>
        {CardsRegistry ? <CardsRegistry active={activeTab === 'technologyCards'} /> :
          activeTab === 'technologyCards' ? <p role="status" className="text-sm text-slate-500">Загрузка ТК…</p> : null}
      </div>
    </div>
  )
}

const MemoizedWelderStampsRegistryContent = memo(WelderStampsRegistryContent)

function WelderStampsRegistryContent({
  records: suppliedRecords,
  allRecords,
  suspensionRecords,
  draft,
  suspensionDraft,
  suspensionEditorOpenSignal = 0,
  search: suppliedSearch,
  filters: suppliedFilters,
  editingId,
  onSearchChange: notifySearch,
  onFiltersChange: notifyFilters,
  onDraftChange,
  onSuspensionDraftChange,
  onSave,
  onSaveSuspension,
  onReset,
  onResetSuspension,
  onEdit,
  onEditSuspension,
  onArchive,
  onRestore,
  onArchivePermit,
  onRestorePermit,
  onDelete,
  onDeleteSuspension,
}: WelderStampsRegistryProps) {
  const {params,update} = useWorkspaceNavigation(stampLocationKeys)
  const {can}=useAccess()
  const canEdit = can('references.edit')
  const selectedRecordId=workspaceRecordId(params.get('stamp'))
  const current = useMemo(() => selectedRecordId ? allRecords.find(record => record.id === selectedRecordId) : undefined, [allRecords, selectedRecordId])
  const active=!params.has('tab') || params.get('tab')==='registry'
  const [search, setSearch] = useWorkspaceText('stampQ')
  const rangeValues = JSON.stringify(Object.fromEntries(stampRangeFields.map(key => [key, params.get(key) ?? ''])))
  const filters = useMemo(() => JSON.parse(rangeValues) as WelderStampFilters, [rangeValues])
  const suppliedMatches=search===suppliedSearch && Object.entries(filters).every(([k,v])=>suppliedFilters[k as keyof WelderStampFilters]===v)
  const records=useMemo(()=>suppliedMatches ? suppliedRecords:filterWelderStampRecords(allRecords,search,filters),[suppliedMatches,search,filters,allRecords,suppliedRecords])
  useEffect(()=>{if(active && search!==suppliedSearch)notifySearch(search)},[active,search,suppliedSearch,notifySearch])
  useEffect(()=>{if(active && Object.entries(filters).some(([k,v])=>suppliedFilters[k as keyof WelderStampFilters]!==v))notifyFilters(filters)},[active,filters,suppliedFilters,notifyFilters])
  const onSearchChange=(q:string)=>{ notifySearch(q);setSearch(q) }
  const rangeHistory = useSearchHistory(rangeValues)
  const onFiltersChange = (next: WelderStampFilters) => {
    notifyFilters(next)
    const cleared = (Object.keys(next) as (keyof WelderStampFilters)[]).some(key => filters[key] && !next[key])
    const replace = rangeHistory.replace(cleared ? '' : JSON.stringify(next))
    update(Object.fromEntries(Object.entries(next).map(([key, value]) => [key, value || null])), { replace })
  }
  const creating=params.get('panel')==='new-stamp'
  const isEditorOpen=active && canEdit && (creating || params.get('stampView')==='edit' && !!current)
  const editorIdentity=isEditorOpen ? creating?'new':String(selectedRecordId) : ''
  const opened = useRef('')
  const [originalDraft, setOriginalDraft] = useState<WelderStampRecord | null>(null)

  const [isEditorSaving, setIsEditorSaving] = useState(false)
  const editorSavingRef = useRef(false)
  const [statusFilter,setStatusFilter]=useWorkspaceParam('stampFilter',WELDER_STAMP_STATUS_OPTIONS.map(option=>option.id),'all')
  const editorFocusPermitId=params.get('permit')
  const dirtyEditor = isEditorOpen && originalDraft !== null && !deepEqual(originalDraft, draft)
  const allowLeave=useWorkspaceFormGuard(dirtyEditor,isEditorSaving,['tab','stamp','stampView','panel'])
  function rememberDraft() {
    if (!originalDraft) setOriginalDraft(draft)
  }
  useEffect(()=>{
    if (opened.current===editorIdentity) return
    opened.current = editorIdentity
    setOriginalDraft(null)
    if (creating && isEditorOpen) onReset()
    else if (isEditorOpen && current) onEdit(current)
  },[editorIdentity,current,creating,isEditorOpen,onReset,onEdit])
  const hasRangeFilters = hasWelderStampRangeFilters(filters)
  const hasSearchOrRangeFilters = Boolean(search.trim()) || hasRangeFilters
  const today = getTodayIsoDate()
  const recordsByStatus = useMemo(
    () => groupWelderStampRecordsByStatus(records, { suspensions: suspensionRecords, today }),
    [records, suspensionRecords, today],
  )
  const visibleRecords = recordsByStatus[statusFilter]
  const suspensionStampOptions = useMemo(
    () =>
      Array.from(
        new Set(
          allRecords
            .map((record) => String(record.naksStamp ?? '').trim())
            .filter(Boolean),
        ),
      ).sort((left, right) => left.localeCompare(right, 'ru')),
    [allRecords],
  )



  function openCreateDialog() { update({tab:'registry',panel:'new-stamp',stampView:null,permit:null}) }
  const openEditDialog=useCallback((record:WelderStampRecord,focusPermitId?:string)=>{
    if(canEdit) update({tab:'registry',stamp:String(record.id),stampView:'edit',panel:null,permit:focusPermitId??null})
  },[canEdit,update])
  function closeEditorDialog() {
    if (!editorSavingRef.current) update({panel:null,stampView:null,permit:null})
  }

  async function saveAndCloseEditorDialog() {
    if (editorSavingRef.current) return false
    editorSavingRef.current = true
    setIsEditorSaving(true)
    try {
      const saved = await onSave()
      if (saved) { allowLeave(); update({panel:null,stampView:null,permit:null}) }
      return saved
    } finally {
      editorSavingRef.current = false
      setIsEditorSaving(false)
    }
  }

  const selectRecord = useStableEventCallback((record: WelderStampRecord) => {
    update({ tab: 'registry', stamp: record.id === selectedRecordId ? null : String(record.id), stampView: null })
  })
  return (
    <section className="w-full min-w-0 max-w-full space-y-4 overflow-hidden rounded-md border border-slate-200 bg-white p-4 shadow-sm shadow-slate-100">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Справочник клейм сварщиков</h2>
          <p className="mt-1 text-sm text-slate-500">
            Здесь хранятся клейма НАКС, внутренние клейма и допуски по способу сварки, группе материалов, диаметрам и сроку действия.
          </p>
        </div>
        <Button type="button" disabled={!canEdit} onClick={openCreateDialog}>
          <Plus className="mr-2 h-4 w-4" />
          Добавить клеймо
        </Button>
      </div>

      <WelderStampsFiltersPanel search={search} filters={filters} onSearchChange={onSearchChange} onFiltersChange={onFiltersChange} onFieldBlur={rangeHistory.finish} />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-7" aria-label="Сводка по состоянию клейм">
        {WELDER_STAMP_STATUS_OPTIONS.map((option) => {
          const active = statusFilter === option.id
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => setStatusFilter(option.id)}
              title={option.description}
              aria-pressed={active}
              className={`flex min-h-14 min-w-0 items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors ${
                active
                  ? option.activeClassName
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-white'
              }`}
            >
              <span className="min-w-0 break-words text-xs font-semibold leading-4">{option.label}</span>
              <span className="text-lg font-semibold tabular-nums">{recordsByStatus[option.id].length}</span>
            </button>
          )
        })}
      </div>

      {active && current && !visibleRecords.some(record => record.id === current.id) && <div>
        <div className="mb-2 flex items-center justify-between text-sm text-slate-600">
          Выбранное клеймо за пределами текущего отбора
          <Button size="sm" variant="ghost" onClick={() => selectRecord(current)}>Скрыть карточку</Button>
        </div>
        <WelderStampExpandedDetails record={current} onEdit={openEditDialog} onArchive={onArchive} onRestore={onRestore}
          onArchivePermit={onArchivePermit} onRestorePermit={onRestorePermit} onDelete={onDelete} />
      </div>}
      <div
        role="region"
        aria-label="Таблица клейм — горизонтальная прокрутка"
        tabIndex={0}
        className="min-w-0 overflow-x-auto rounded-md border border-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-500"
      >
        <WelderStampsRecordsTable
          records={visibleRecords}
          emptyMessage={hasSearchOrRangeFilters || statusFilter !== 'all' ? 'По выбранным фильтрам клейма не найдены.' : 'Пока нет добавленных клейм.'}
          editingId={editingId}
          selectedId={selectedRecordId}
          onSelect={selectRecord}
          onEdit={openEditDialog}
          onArchive={onArchive}
          onRestore={onRestore}
          onArchivePermit={onArchivePermit}
          onRestorePermit={onRestorePermit}
          onDelete={onDelete}
        />
      </div>

      <div className="space-y-4 border-t border-slate-200 pt-4">
        <WelderStampSuspensionsPanel
          records={current && params.get('stampView') === 'suspensions' ? suspensionRecords.filter(s=>s.naksStamp===current.naksStamp) : suspensionRecords}
          expandForStamp={!!current && params.get('stampView')==='suspensions'}
          onExpandForStamp={current ? open=>update({stampView:open?'suspensions':null}) : undefined}
          stampOptions={suspensionStampOptions}
          draft={suspensionDraft}
          openEditorSignal={suspensionEditorOpenSignal}
          onDraftChange={onSuspensionDraftChange}
          onSave={onSaveSuspension}
          onReset={onResetSuspension}
          onEdit={onEditSuspension}
          onDelete={onDeleteSuspension}
        />
      </div>

      {active && params.has('stamp') && !current && <p role="status">
        {allRecords.length ? 'Клеймо по ссылке не найдено.' : 'Клеймо по ссылке пока не найдено.'}
        {' '}<button type="button" className="underline" onClick={() => update({ stamp: null, stampView: null, permit: null })}>Закрыть карточку</button>
      </p>}
      {active && (creating || params.get('stampView') === 'edit') && !canEdit && <p role="status">Доступ к редактированию клейм не предоставлен.</p>}
      {isEditorOpen ? (
        <LargeDialogShell onEscape={closeEditorDialog} maxWidthClassName="max-w-[1080px]" maxHeightClassName="max-h-[90vh]" overlayClassName="z-[80] bg-slate-950/30">
          <DialogHeader
            title={editingId === null ? 'Добавление клейма' : 'Редактирование клейма'}
            subtitle="Клеймо НАКС, внутреннее клеймо и допуски по способу сварки, группе материалов, диаметрам и сроку действия."
            onClose={closeEditorDialog}
            closeDisabled={isEditorSaving}
          />
          <div className="overflow-y-auto px-5 py-5">
            {isEditorSaving ? <p role="status" className="mb-3 text-sm text-sky-800">Сохраняем клеймо…</p> : null}
            <fieldset disabled={isEditorSaving}>
            <WelderStampsCreatePanel
              draft={draft}
              editingId={editingId}
              initialFocusPermitId={editorFocusPermitId}
              records={allRecords}
              onDraftChange={(key, value) => { rememberDraft(); onDraftChange(key, value) }}
              onSave={saveAndCloseEditorDialog}
              onReset={() => { rememberDraft(); onReset() }}
            />
            </fieldset>
          </div>
        </LargeDialogShell>
      ) : null}
    </section>
  )
}
