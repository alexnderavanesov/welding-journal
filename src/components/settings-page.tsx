import { workspaceParams, workspaceAnchor } from '@/lib/workspace-address'
import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import { useWorkspaceFormGuard, useWorkspaceText } from '@/lib/use-workspace-form-navigation'
import { Input } from '@/components/ui/input'
import { CUSTOM_DOCUMENT_TYPES, isCustomDocumentType } from '@/lib/custom-document-types'
import { useCustomDocumentNames, saveCustomDocumentNames } from '@/lib/custom-document-settings'
import { overflowTitle } from '@/lib/overflow-title'
import { AssignmentWarningSettingsPanel } from '@/components/assignment-warning-settings-panel'
import { Checkbox } from '@/components/ui/checkbox'
import type { Permission } from '@/lib/access-permissions'
import { Select } from '@/components/ui/select'
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  CheckCircle2,
  ChevronDown,
  Database,
  Download,
  FileText,
  Hash,
  Inbox,
  LockKeyhole,
  Layers3,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { DialogHeader } from '@/components/dialog-header'
import { buttonVariants } from '@/components/ui/button'
import { AcceptedWarningsSettingsPanel } from '@/components/accepted-warnings-settings-panel'
import { RuleSettingsTabs, RuleConnections } from '@/components/rule-settings-navigation'
import { SettingsDirtyContext, SettingsDraftActions, useSettingsDirty, useSettingsDraft, persistSettingsDraft } from '@/components/settings-draft'
import { PROJECT_SETTING_KEYS } from '@/lib/project-settings-remote'
import { RULE_SETTINGS_TABS, getRuleSettingsTarget, getRuleSettingsTab, type RuleSettingsTab } from '@/lib/rule-settings-navigation'
import { DocumentTemplateLoadBoundary } from '@/components/document-template-load-boundary'
import { DocumentTemplateBuilder } from '@/components/document-template-builder'
import { LargeDialogShell } from '@/components/large-dialog-shell'
import {
  RkExposureTableEditorDialog,
  WdiTableEditorDialog,
} from '@/components/settings-reference-table-dialogs'
import {
  analyzeDocumentTemplateReplacement,
  deleteDocumentTemplate,
  DOCUMENT_TEMPLATE_TYPES,
  formatFileSize,
  getWeldingJournalTemplateOptions,
  loadDocumentTemplate,
  loadDocumentTemplateInventory,
  cleanupDocumentTemplateFiles,
  parseDocumentTemplateFile,
  saveDocumentTemplate,
  updateDocumentTemplateConstructor,
  updateDocumentTemplateOptions,
  type DocumentTemplateConstructorConfig,
  type DocumentTemplateId,
  type DocumentTemplateReplacementAnalysis,
  type StoredDocumentTemplate,
  type TemplateUploadInfo,
  type WeldingJournalTemplateOptions,
} from '@/lib/document-template-storage'
import { WELDING_JOURNAL_DOCUMENT_SPLIT_MODES } from '@/lib/welding-journal-document-splitting'
import {
  loadGeneratedDocumentSequence,
  resetGeneratedDocumentSequence,
} from '@/lib/generated-document-storage'
import type { GeneratedDocumentType } from '@/server/generated-documents'
import {
  LAYERED_CONTROL_DOCUMENT_TYPES,
  isGeneratedDocumentType,
  isLayeredControlDocumentType,
  isManualGeneratedDocumentType,
} from '@/lib/generated-document-types'
import { getLayeredControlDocumentProfile } from '@/lib/layered-control-documents'
import {
  loadSystemDocumentSequence,
  resetStoredSystemDocumentSequence,
} from '@/lib/system-document-sequence-storage'
import {
  LNK_CONCLUSION_TEMPLATE_PROFILES,
  isLnkConclusionTemplateId,
  isSystemDocumentTemplateId,
} from '@/lib/system-document-template-types'
import {
  REQUEST_NAMING_PATTERN_FIELDS,
  REQUEST_CONCLUSION_DEFAULT_SETTINGS,
  REQUEST_CONCLUSION_NAMING_KINDS,
  buildSystemNameFromPattern,
  parseRequestNamingPattern,
  saveRequestConclusionSettings,
  serializeRequestNamingPattern,
  useRequestConclusionSettings,
  type RequestConclusionNamingKind,
  type RequestNamingPatternField,
  type RequestNamingPatternPart,
  type RequestConclusionSettings,
} from '@/lib/request-conclusion-settings'
import { supportsDocumentNumberStages, type DocumentNumberStage } from '@/lib/system-document-sequence-id'
import { ContextActionMenu, type ContextActionMenuState } from '@/components/context-action-menu'
import {
  DEFAULT_DISPATCHER_SETTINGS,
  DISPATCHER_SETTING_ACTION_HELP,
  DISPATCHER_SETTING_HELP,
  DISPATCHER_SETTING_GROUPS,
  OPTIONAL_DISPATCHER_SETTING_IDS,
  MIN_DISPATCHER_REMINDER_DAYS,
  getDispatcherSettingCode,
  getDispatcherSettingTaskTypeLabel,
  isDispatcherReminderSettingId,
  saveDispatcherReminderSettings,
  saveDispatcherSettings,
  useDispatcherReminderSettings,
  useDispatcherSettings,
  type DispatcherReminderSettingId,
  type DispatcherReminderSettings,
  type DispatcherSettingGroup,
  type DispatcherSettingId,
  type DispatcherSettings,
} from '@/lib/dispatcher-settings'
import {
  DISPATCHER_BACKGROUND_REFRESH_ENABLED,
  saveDispatcherBackgroundSettings,
  useDispatcherBackgroundSettings,
} from '@/lib/dispatcher-background-settings'
import {
  DEFAULT_SYSTEM_INDEX_SETTINGS,
  getSystemIndexValidationError,
  normalizeSystemIndexLetter,
  saveSystemIndexSettings,
  useSystemIndexSettings,
  type SystemIndexKey,
  type SystemIndexSettings,
} from '@/lib/system-index-settings'
import {
  saveControlProcessSettingsAndWait,
  useControlProcessSettings,
  type ControlProcessSettings,
} from '@/lib/control-process-settings'
import {
  saveOtherSettingsAndWait,
  useOtherSettings,
  WDI_CALCULATION_RULE_PRESETS,
  type WdiCalculationRules,
  type WdiCalculationMode,
  type WdiConnectionCalculationRule,
} from '@/lib/other-settings'
import {
  isSystemDataListOption,
  getDataListOptionInputError,
  normalizeDataListOption,
  saveDataListSettingsAndWait,
  type DataListSettings,
  useDataListSettings,
} from '@/lib/data-list-settings'
import {
  SAVE_CHECK_SETTING_GROUPS,
  getSaveCheckSettingCode,
  isRequiredSaveCheckSetting,
  saveSaveCheckSettings,
  useSaveCheckSettings,
  type SaveCheckSettingId,
  type SaveCheckSettings,
} from '@/lib/save-check-settings'
import { SAVE_CHECK_SETTING_HELP } from '@/lib/save-check-settings-help'
import {
  SYSTEM_RULE_CATALOG,
  LNK_RESULT_POLICY_GUIDE_ROWS,
  getSystemRuleTargetId,
} from '@/lib/system-rule-catalog'
import { useAccess, useSecurityGuard } from '@/lib/security-context'
import { useConfirmAction } from '@/lib/confirm-action-context'
import { getWeldDataUsageSummary, type WeldDataUsageSummary } from '@/server/weld-read-api'
import {
  previewWdiRecalculation,
  recalculateWdi,
} from '@/server/wdi-recalculation'
import type { WdiRecalculationPreview } from '@/lib/wdi-recalculation'
import { GENERATED_DOCUMENT_STORAGE_EVENT } from '@/lib/document-storage-events'
import {
  DISPATCHER_BACKGROUND_STATUS_QUERY_KEY,
  DISPATCHER_TASK_SNAPSHOT_QUERY_KEY,
  scheduleWeldDataRefresh,
  invalidateWeldPageQueries,
  WELD_DATA_USAGE_QUERY_KEY,
} from '@/lib/weld-query-utils'
import {
  getDispatcherBackgroundStatus,
  refreshDispatcherBackgroundNow,
} from '@/server/dispatcher-background-task-functions'

const SETTINGS_TABS = [
  {
    id: 'templates',
    label: 'Документы',
    icon: FileText,
    searchKeywords: 'Excel конструктор ЖСР чек-лист ЗНИ заявка заключение загрузка шаблона',
  },
  {
    id: 'requests',
    label: 'Заявки и заключения',
    icon: Inbox,
    searchKeywords: 'название имя нумерация номер дата заявки заключения ЛНК ПСТО ТВМТ разделение проект шифр линия стык пересборка история',
  },
  {
    id: 'data',
    label: 'Данные',
    icon: Database,
    searchKeywords: 'способ сварки тип соединения группа материалов вид испытаний списки справочники',
  },
  {
    id: 'indexes',
    label: 'Системные индексы',
    icon: Hash,
    searchKeywords: 'S F R W Y ремонт вырез катушка приставка буквенные индексы',
  },
  {
    id: 'rules',
    label: 'Правила и проверки',
    icon: ShieldCheck,
    searchKeywords: 'СП ЗВ ДЗ системные правила защиты ввода диспетчер напоминания принятые исключения фоновой пересчет',
  },
  {
    id: 'other',
    label: 'Расчет дюймов',
    icon: SlidersHorizontal,
    searchKeywords: 'WDI ВДИ D T диаметр толщина таблица дюйм-диаметров пересчет Прочее',
  },
  {
    id: 'processes',
    label: 'Процессы контроля',
    icon: Layers3,
    searchKeywords: 'послойный НК до ТО ПСТО ВИК ПВК РК экспозиция диаметр включить выключить',
  },
] as const

type SettingsTabId = (typeof SETTINGS_TABS)[number]['id']
const TAB_AREA = { templates: 'templates', requests: 'numbering', data: 'data', indexes: 'indexes', other: 'wdi', processes: 'processes', rules: 'checks' } as const
const RULE_AREA = { system: 'checks', input: 'checks', tasks: 'dispatcher', warnings: 'assignmentWarnings', exceptions: 'exceptions', parameters: 'dispatcher' } as const
type SettingsSearchEntry = {
  id: string
  tabId: SettingsTabId
  title: string
  description: string
  targetId: string
  searchText: string
}
type ProtectedSettingsChange = (action: () => void | Promise<void>) => Promise<boolean>
type PendingDocumentTemplateReplacement = {
  templateId: DocumentTemplateId
  templateLabel: string
  currentTemplate: StoredDocumentTemplate
  parsedTemplate: TemplateUploadInfo & { fileData: ArrayBuffer }
  analysis: DocumentTemplateReplacementAnalysis
}
const DANGEROUS_SAVE_CHECK_SETTING_IDS = new Set<SaveCheckSettingId>(['manualJointName'])
const EMPTY_WELD_DATA_USAGE: WeldDataUsageSummary = {
  rowsCount: 0,
  leadingLetterIndexedRowsCount: 0,
  weldingTypes: [],
  connectionTypes: [],
  materialGroups: [],
  testTypes: [],
}

function buildSettingsSearchEntries(): SettingsSearchEntry[] {
  const sections: SettingsSearchEntry[] = SETTINGS_TABS.map((tab) => ({
    id: `tab:${tab.id}`,
    tabId: tab.id,
    title: tab.label,
    description: 'Открыть раздел настроек.',
    targetId: `settings-panel-${tab.id}`,
    searchText: `${tab.label} ${tab.searchKeywords}`,
  }))
  const dispatcher = DISPATCHER_SETTING_GROUPS.flatMap((group) => group.items.map((item) => ({
    id: `dispatcher:${item.id}`,
    tabId: 'rules' as const,
    title: `${getDispatcherSettingCode(item.id)} · ${item.label}`,
    description: `${group.title}. ${item.description}`,
    targetId: `dispatcher-setting-${item.id}`,
    searchText: `${getDispatcherSettingCode(item.id)} ${item.label} ${item.description} ${group.title}`,
  })))
  const saveChecks = SAVE_CHECK_SETTING_GROUPS.flatMap((group) => group.items.map((item) => ({
    id: `save-check:${item.id}`,
    tabId: 'rules' as const,
    title: `${getSaveCheckSettingCode(item.id)} · ${item.label}`,
    description: `${group.title}. ${item.description}`,
    targetId: `save-check-setting-${item.id}`,
    searchText: `${getSaveCheckSettingCode(item.id)} ${item.label} ${item.description} ${group.title}`,
  })))
  const systemRules: SettingsSearchEntry[] = SYSTEM_RULE_CATALOG.map((rule) => ({
    id: `system-rule:${rule.code}`,
    tabId: 'rules',
    title: `${rule.code} · ${rule.title}`,
    description: rule.condition,
    targetId: getSystemRuleTargetId(rule.code),
    searchText: `${rule.code} ${rule.code.replace('-', '')} ${rule.title} ${rule.condition} ${rule.correction} ${rule.examples.join(' ')} ${rule.aliases.join(' ')}`,
  }))
  const extra: SettingsSearchEntry[] = [
    { id: 'assignment-warnings', tabId: 'rules', title: 'Предупреждения при назначении контроля', description: 'УЗК при малом Д мин и РК на угловом стыке.', targetId: 'rules-warnings', searchText: 'Предупреждения назначения УЗК РК С У Т Д мин диаметр порог текст подтверждение' },
    { id: 'accepted-exceptions', tabId: 'rules', title: 'Принятые исключения', description: 'Реестр принятых решений и согласований.', targetId: 'rules-accepted-exceptions', searchText: 'Принятые исключения согласования контроль досрочные катушки' },
    { id: 'dispatcher-background', tabId: 'rules', title: 'Параметры диспетчера', description: 'Фоновый расчет кодов.', targetId: 'rules-dispatcher-background', searchText: 'Параметры диспетчера фоновой пересчет обновление' },
    { id: 'dls-requirement', tabId: 'rules', title: 'Требовать ДЛС для официальных клейм', description: 'Применимость требования ДЛС в дополнение к НАКС.', targetId: 'rules-dls-requirement', searchText: 'ДЛС допуск требовать параметры СП-02' },
  ]
  return [...sections, ...dispatcher, ...saveChecks, ...systemRules, ...extra]
}

function getInitialRuleTarget() {
  return typeof window === 'undefined' ? undefined : getRuleSettingsTarget(window.location.hash)
}

export function SettingsPage({
  onOpenReportRowIds,
  onCancelEarlyCoil,
}: {
  onCancelEarlyCoil?: (sourceId: number) => void
  onOpenReportRowIds?: (
    rowIds: number[],
    targetReport: 'weldingJournal' | 'lnk' | 'heatTreatment',
    message?: string,
  ) => void
} = {}) {
  const { can } = useAccess()
  const ruleVisible = (id: RuleSettingsTab) => id === 'parameters' ? can('checks.view') || can('dispatcher.view') : can(`${RULE_AREA[id]}.view`)
  const tabVisible = (id: SettingsTabId) => id === 'rules' ? RULE_SETTINGS_TABS.some(tab => ruleVisible(tab.id)) : can(`${TAB_AREA[id]}.view`)
  const visibleTabs = SETTINGS_TABS.filter(tab => tabVisible(tab.id))
  const { params, update } = useWorkspaceNavigation()
  const initialTarget = getInitialRuleTarget()
  const resolveTab = (tabId: string | null, ruleTarget: string | undefined) => visibleTabs.find(tab => tab.id === tabId)?.id
    ?? (ruleTarget && tabVisible('rules') ? 'rules' : visibleTabs[0]?.id ?? 'templates')
  const activeTab = resolveTab(params.get('tab'), initialTarget)
  const allowedRules = RULE_SETTINGS_TABS.filter(tab => ruleVisible(tab.id))
  const ruleTab = allowedRules.find(tab => tab.id === params.get('section'))?.id
    ?? allowedRules.find(tab => tab.id === getRuleSettingsTab(initialTarget))?.id ?? allowedRules[0]?.id ?? 'system'
  const [visitedRuleTabs, setVisitedRuleTabs] = useState<Set<RuleSettingsTab>>(() => new Set([getRuleSettingsTab(getInitialRuleTarget()) ?? 'system']))
  useEffect(() => {
    if (activeTab === 'rules') {
      setVisitedRuleTabs(current => current.has(ruleTab) ? current : new Set([...current, ruleTab]))
    }
  }, [activeTab, ruleTab])
  const [busySources, setBusySources] = useState<Set<string>>(() => new Set())
  const [dirtySources, setDirtySources] = useState<Set<string>>(() => new Set())
  const dirtyTabs = useMemo(() => new Set([...dirtySources].map(source => source.split('.')[0] as SettingsTabId)), [dirtySources])
  const dirtyRuleTabs = useMemo(() => new Set([...dirtySources].filter(source => source.startsWith('rules.')).map(source => source.split('.')[1] as RuleSettingsTab)), [dirtySources])
  const [pendingNavigation, setPendingNavigation] = useState<{ tabId: SettingsTabId; targetId?: string } | null>(null)
  const [settingsSearch, setSettingsSearch] = useWorkspaceText('q')
  const allowLeave = useWorkspaceFormGuard(
    [...dirtySources].some(source => !['templates.constructor','other.table-editor','processes.rk-editor'].includes(source)),
    busySources.size > 0,
    url => resolveTab(url.searchParams.get('tab'), getRuleSettingsTarget(url.hash)),
  )
  const [pendingScrollTarget, setPendingScrollTarget] = useState<string | null>(() => {
    return getInitialRuleTarget() ?? null
  })
  const settingsSearchEntries = useMemo(buildSettingsSearchEntries, [])
  const normalizedSettingsSearch = settingsSearch.trim().toLocaleLowerCase('ru-RU')
  const matchingSettingsEntries = normalizedSettingsSearch
    ? settingsSearchEntries.filter(entry => tabVisible(entry.tabId) && (entry.tabId !== 'rules' || ruleVisible(getRuleSettingsTab(entry.targetId) ?? 'system'))).filter((entry) => entry.searchText.toLocaleLowerCase('ru-RU').includes(normalizedSettingsSearch)).slice(0, 10)
    : []
  const needsWeldDataUsage = activeTab === 'data' || activeTab === 'indexes'
  const weldDataUsageQuery = useQuery({
    queryKey: WELD_DATA_USAGE_QUERY_KEY,
    queryFn: () => getWeldDataUsageSummary(),
    enabled: needsWeldDataUsage,
    staleTime: 15_000,
  })
  const weldDataUsage = weldDataUsageQuery.data ?? EMPTY_WELD_DATA_USAGE
  const { requireSettingsChangePassword } = useSecurityGuard()
  const runProtectedSettingsChange = useCallback<ProtectedSettingsChange>(
    async (action) => {
      const area = activeTab === 'rules' ? RULE_AREA[ruleTab] : TAB_AREA[activeTab]
      if (!can(`${area}.edit` as Permission)) { window.alert('Нет права изменять этот подраздел настроек.'); return false }
      if (!(await requireSettingsChangePassword())) return false
      await action()
      return true
    },
    [requireSettingsChangePassword, activeTab, ruleTab, can],
  )

  const updateTabDirty = useCallback((tabId: string, dirty: boolean, busy = false) => {
    setBusySources(current => {
      if (current.has(tabId) === busy) return current
      const next = new Set(current)
      if (busy) next.add(tabId); else next.delete(tabId)
      return next
    })
    setDirtySources((current) => {
      if (current.has(tabId) === dirty) return current
      const next = new Set(current)
      if (dirty) next.add(tabId)
      else next.delete(tabId)
      return next
    })
  }, [])
  const handleIndexesDirtyChange = useCallback((dirty: boolean) => updateTabDirty('indexes', dirty), [updateTabDirty])
  const handleRequestsDirtyChange = useCallback((dirty: boolean) => updateTabDirty('requests', dirty), [updateTabDirty])
  const handleOtherDirtyChange = useCallback((dirty: boolean) => updateTabDirty('other', dirty), [updateTabDirty])
  const handleWarningsDirtyChange = useCallback((dirty: boolean) => updateTabDirty('rules.warnings', dirty), [updateTabDirty])

  const commitNavigation = (tabId: SettingsTabId, targetId?: string) => {
    const subtab = tabId === 'rules' ? getRuleSettingsTab(targetId) ?? ruleTab : null
    if (subtab) setVisitedRuleTabs(current => new Set([...current, subtab]))
    update({ ...(activeTab !== tabId ? { group: null, template: null, profile: null, type: null, stage: null, openPatterns: null, panel: null, builderTab: null, sheet: null } : {}),
      tab: tabId, section: subtab, rule: targetId && subtab && targetId !== 'rules-' + subtab ? targetId : null, q: null }, { hash: '' })
    setPendingScrollTarget(targetId ?? null)
  }
  const navigateToSettings = (tabId: SettingsTabId, targetId?: string) => {
    if (busySources.size || !tabVisible(tabId)) return
    if (tabId !== activeTab && dirtyTabs.has(activeTab)) { setPendingNavigation({ tabId, targetId }); return }
    commitNavigation(tabId, targetId)
  }
  useEffect(() => { if (params.get('rule')) setPendingScrollTarget(getRuleSettingsTarget('#' + params.get('rule')) ?? null) }, [params.get('rule')])
  useEffect(() => {
    const openRule = (event: HashChangeEvent) => {
      if (event.oldURL && event.newURL && workspaceAnchor(new URL(event.oldURL).hash) === workspaceAnchor(new URL(event.newURL).hash)) return
      const target = getRuleSettingsTarget(window.location.hash)
      if (!target) return
      const query = workspaceParams(window.location)
      // A legacy hash-only link already selects its rule. Restoring it with
      // Back must leave the following history entry available for Forward.
      if (!query.has('tab') && !query.has('section')) setPendingScrollTarget(target)
      else navigateToSettings('rules', target)
    }
    window.addEventListener('hashchange', openRule)
    return () => window.removeEventListener('hashchange', openRule)
  }, [navigateToSettings])

  useEffect(() => {
    if (!pendingScrollTarget) return
    const frameId = window.requestAnimationFrame(() => {
      const target = document.getElementById(pendingScrollTarget)
      target?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
      target?.animate?.(
        [{ outline: '2px solid rgba(14, 165, 233, 0)' }, { outline: '2px solid rgba(14, 165, 233, 0.65)' }, { outline: '2px solid rgba(14, 165, 233, 0)' }],
        { duration: 1400 },
      )
      setPendingScrollTarget(null)
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [activeTab, pendingScrollTarget])

  useEffect(() => {
    if (dirtyTabs.size === 0) return
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [dirtyTabs])

  return (
    <SettingsDirtyContext.Provider value={updateTabDirty}><div className="space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white">
        <fieldset disabled={busySources.size > 0} data-settings-navigation className="min-w-0 sticky top-0 z-30 rounded-t-xl border-b border-slate-200 bg-white/95 px-4 py-3 backdrop-blur-sm sm:px-5">
          <div className="relative mb-2.5 max-w-xl">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={settingsSearch}
              onChange={(event) => setSettingsSearch(event.target.value)}
              placeholder="Найти настройку, код ЗВ/ДЗ/СП или описание"
              className="h-10 w-full rounded-md border border-slate-200 bg-slate-50 pl-9 pr-9 text-sm text-slate-900 outline-none focus:border-sky-400 focus:bg-white focus:ring-2 focus:ring-sky-100"
              aria-label="Поиск по настройкам"
            />
            {settingsSearch ? (
              <button type="button" onClick={() => setSettingsSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-200" aria-label="Очистить поиск">
                <X className="h-4 w-4" />
              </button>
            ) : null}
            {normalizedSettingsSearch ? (
              <div className="absolute left-0 right-0 top-11 z-40 max-h-80 overflow-auto rounded-md border border-slate-200 bg-white p-1 shadow-xl">
                {matchingSettingsEntries.length ? matchingSettingsEntries.map((entry) => (
                  <button key={entry.id} type="button" onClick={() => navigateToSettings(entry.tabId, entry.targetId)} className="block w-full rounded px-3 py-2 text-left hover:bg-sky-50">
                    <span className="block text-sm font-semibold text-slate-900">{entry.title}</span>
                    <span className="mt-0.5 line-clamp-2 block text-xs leading-5 text-slate-500">{entry.description}</span>
                  </button>
                )) : <div className="px-3 py-4 text-sm text-slate-500">Настройка не найдена.</div>}
              </div>
            ) : null}
          </div>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {visibleTabs.map((tab) => {
              const Icon = tab.icon
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-label={tab.label}
                  onClick={() => navigateToSettings(tab.id)}
                  className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'border-sky-100 bg-sky-50 text-sky-700'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-sky-200 hover:bg-sky-50 hover:text-sky-700'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                  {tab.label}
                  {dirtyTabs.has(tab.id) ? <span className="h-2 w-2 rounded-full bg-amber-400" title="Есть несохраненные изменения" aria-label="Есть несохранённые изменения" /> : null}
                </button>
              )
            })}
          </div>
          {activeTab === 'rules' ? <RuleSettingsTabs dirtyTabs={dirtyRuleTabs} allowed={RULE_SETTINGS_TABS.filter(tab => ruleVisible(tab.id)).map(tab => tab.id)} value={ruleTab} onChange={tab => navigateToSettings('rules', `rules-${tab}`)} /> : null}
        </fieldset>

        {params.get('tab') && !visibleTabs.some(tab => tab.id === params.get('tab')) && <p role="status" className="px-5 py-3 text-sm">Запрошенный раздел настроек недоступен.</p>}
        {activeTab === 'rules' && params.get('section') && !allowedRules.some(tab => tab.id === params.get('section')) && <p role="status" className="px-5 py-3 text-sm">Запрошенный подраздел правил недоступен.</p>}
        {pendingNavigation ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-950">
            <span>В разделе «{SETTINGS_TABS.find((tab) => tab.id === activeTab)?.label}» есть несохраненные изменения.</span>
            <div className="flex gap-2">
              <button type="button" onClick={() => setPendingNavigation(null)} className="rounded-md border border-amber-200 bg-white px-3 py-1.5 text-xs font-semibold">Остаться</button>
              <button
                type="button"
                onClick={() => {
                  const next = pendingNavigation
                  setPendingNavigation(null)
                  allowLeave()
                  commitNavigation(next.tabId, next.targetId)
                }}
                className={buttonVariants({ variant: 'warning', size: 'sm', className: 'text-xs' })}
              >
                Перейти без сохранения
              </button>
            </div>
          </div>
        ) : null}

        <fieldset disabled={activeTab !== 'rules' && activeTab !== 'templates' && !can(`${TAB_AREA[activeTab]}.edit`)} id={`settings-panel-${activeTab}`} className="scroll-mt-48 rounded-b-xl bg-slate-50/50 p-4 sm:p-5">
          {!tabVisible(activeTab) ? <p>Доступ к настройкам не предоставлен.</p> : activeTab === 'templates' ? (
            <DocumentTemplatesSettings runProtectedSettingsChange={runProtectedSettingsChange} />
          ) : activeTab === 'data' && weldDataUsageQuery.isPending ? (
            <SettingsDataLoading />
          ) : activeTab === 'data' && weldDataUsageQuery.error ? (
            <SettingsDataError error={weldDataUsageQuery.error} />
          ) : activeTab === 'data' ? (
            <DataSettingsPanel usage={weldDataUsage} runProtectedSettingsChange={runProtectedSettingsChange} />
          ) : activeTab === 'requests' ? (
            <RequestConclusionSettingsPanel
              runProtectedSettingsChange={runProtectedSettingsChange}
              onDirtyChange={handleRequestsDirtyChange}
            />
          ) : activeTab === 'indexes' ? (
            weldDataUsageQuery.isPending ? (
              <SettingsDataLoading />
            ) : weldDataUsageQuery.error ? (
              <SettingsDataError error={weldDataUsageQuery.error} />
            ) : (
              <SystemIndexesSettingsPanel
                rowsCount={weldDataUsage.rowsCount}
                leadingLetterIndexedRowsCount={weldDataUsage.leadingLetterIndexedRowsCount}
                runProtectedSettingsChange={runProtectedSettingsChange}
                onDirtyChange={handleIndexesDirtyChange}
              />
            )
          ) : activeTab === 'rules' ? (
            RULE_SETTINGS_TABS.filter(tab => ruleVisible(tab.id)).map(tab => <fieldset disabled={tab.id !== 'parameters' && !can(`${RULE_AREA[tab.id]}.edit`)} key={tab.id} id={`rules-${tab.id}`} role="tabpanel" aria-labelledby={`rules-tab-${tab.id}`} hidden={ruleTab !== tab.id} className="scroll-mt-48">
              {(visitedRuleTabs.has(tab.id) || ruleTab === tab.id) ? tab.id === 'system' ? <SystemRulesSettingsPanel focusTargetId={pendingScrollTarget} onNavigate={target => navigateToSettings('rules', target)} />
                : tab.id === 'input' ? <SaveChecksSettingsPanel runProtectedSettingsChange={runProtectedSettingsChange} focusTargetId={pendingScrollTarget} onNavigate={target => navigateToSettings('rules', target)} />
                : tab.id === 'tasks' ? <DispatcherSettingsPanel runProtectedSettingsChange={runProtectedSettingsChange} focusTargetId={pendingScrollTarget} onNavigate={target => navigateToSettings('rules', target)} />
                : tab.id === 'warnings' ? <AssignmentWarningSettingsPanel runProtectedSettingsChange={runProtectedSettingsChange} onDirtyChange={handleWarningsDirtyChange} />
                : tab.id === 'exceptions' ? <div id="rules-accepted-exceptions" className="scroll-mt-48"><AcceptedWarningsSettingsPanel runProtectedSettingsChange={runProtectedSettingsChange} onCancelEarlyCoil={onCancelEarlyCoil} /></div>
                : <div className="space-y-4">{can('checks.view') ? <fieldset disabled={!can('checks.edit')}><DlsRequirementSettingsPanel runProtectedSettingsChange={async action => { if (!can('checks.edit')) return false; await action(); return true }} /></fieldset> : null}{can('dispatcher.view') ? <div id="rules-dispatcher-background" className="scroll-mt-48"><DispatcherSettingsPanel backgroundOnly runProtectedSettingsChange={runProtectedSettingsChange} focusTargetId={pendingScrollTarget} onNavigate={target => navigateToSettings('rules', target)} /></div> : null}</div>
                : null}
            </fieldset>)
          ) : activeTab === 'other' ? (
            <OtherSettingsPanel runProtectedSettingsChange={runProtectedSettingsChange} onDirtyChange={handleOtherDirtyChange} />
          ) : activeTab === 'processes' ? (
            <ControlProcessesSettingsPanel
              runProtectedSettingsChange={runProtectedSettingsChange}
              onOpenReportRowIds={onOpenReportRowIds}
            />
          ) : (
            null
          )}
        </fieldset>
      </section>
    </div></SettingsDirtyContext.Provider>
  )
}

function DlsRequirementSettingsPanel({ runProtectedSettingsChange }: { runProtectedSettingsChange: ProtectedSettingsChange }) {
  const saved = useSaveCheckSettings()
  const draft = useSettingsDraft('rules.parameters.dls', saved, runProtectedSettingsChange,
    value => persistSettingsDraft(PROJECT_SETTING_KEYS.saveCheck, value, saveSaveCheckSettings))
  const settings = draft.value
  return <section id="rules-dls-requirement" className="scroll-mt-48 rounded-lg border border-slate-200 bg-white p-4">
    <label className="flex cursor-pointer items-start gap-3">
      <Checkbox className="mt-1" checked={settings.officialDls}
        aria-label="Требовать ДЛС для официальных клейм"
        disabled={draft.busy} onChange={event => draft.change({ ...settings, officialDls: event.currentTarget.checked })} />
      <span><span className="block text-sm font-semibold text-slate-900">Требовать ДЛС для официальных клейм</span>
        <span className="mt-1 block text-sm text-slate-600">При включении СП-02 проверяет и НАКС, и ДЛС на дату сварки. При выключении ДЛС не требуется; НАКС, материалы, способы, размеры и отстранения по-прежнему проверяются.</span>
        <span className="mt-2 block text-xs text-slate-500">Общее требование журнала. Переключение не изменяет стыки и допуски; задачи СП-02 пересчитываются. Напоминание о сроке ДЛС настраивается отдельно в ДЗ-05.</span>
      </span>
    </label>
    <div className="mt-3"><SettingsDraftActions draft={draft} /></div>
  </section>
}

function SystemRulesSettingsPanel({ focusTargetId, onNavigate }: { focusTargetId: string | null; onNavigate: (target: string) => void }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(focusTargetId ? [focusTargetId] : []))
  useEffect(() => { if (focusTargetId) setExpanded(current => new Set([...current, focusTargetId])) }, [focusTargetId])
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 px-1 py-1">
        <div><h3 className="text-base font-semibold text-slate-900">Системные правила</h3>
          <p className="mt-1 text-sm text-slate-500">Обязательны для всех операций. Раскройте правило, чтобы увидеть условия, примеры и связи.</p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600"><LockKeyhole className="h-3 w-3" />Всегда действуют</span>
      </div>
      <div className="divide-y divide-slate-200 overflow-clip rounded-lg border border-slate-200 bg-white">
      {SYSTEM_RULE_CATALOG.map((rule) => (
        <article key={rule.code} id={getSystemRuleTargetId(rule.code)} tabIndex={-1} className="scroll-mt-48 px-4 py-3 outline-none">
          <button type="button" className="flex w-full items-center justify-between gap-3 text-left" aria-expanded={expanded.has(getSystemRuleTargetId(rule.code))} aria-controls={`${getSystemRuleTargetId(rule.code)}-details`} onClick={() => setExpanded(current => { const next = new Set(current); const id = getSystemRuleTargetId(rule.code); if (next.has(id)) next.delete(id); else next.add(id); return next })}>
            <h4 aria-label={`${rule.code} · ${rule.title}`} className="flex min-w-0 items-center gap-3 text-sm font-medium text-slate-900"><span className="shrink-0 rounded bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-600">{rule.code}</span><span><span className="sr-only"> · </span>{rule.title}</span></h4>
            <ChevronDown className={`h-4 w-4 shrink-0 ${expanded.has(getSystemRuleTargetId(rule.code)) ? 'rotate-180' : ''}`} />
          </button>
          {!expanded.has(getSystemRuleTargetId(rule.code)) ? <p className="mt-1.5 line-clamp-1 text-xs leading-5 text-slate-500">{rule.condition}</p> : null}
          {expanded.has(getSystemRuleTargetId(rule.code)) ? <div id={`${getSystemRuleTargetId(rule.code)}-details`}><dl className="mt-3 space-y-3 text-sm leading-6">
            {[
              ['Условие', rule.condition],
              ['Что делает система', rule.effect],
              ['Как исправить', rule.correction],
            ].map(([label, description]) => (
              <div key={label}>
                <dt className="font-semibold text-slate-700">{label}</dt>
                <dd className="text-slate-600">{description}</dd>
              </div>
            ))}
            <div>
              <dt className="font-semibold text-slate-700">Примеры</dt>
              <dd><ul className="list-disc space-y-1 pl-5 text-slate-600">{rule.examples.map((example) => <li key={example}>{example}</li>)}</ul></dd>
            </div>
          </dl>
          {rule.code === 'СП-07' ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="mb-2 text-left font-semibold text-slate-700">Допустимые результаты по СП-07</caption>
                <thead><tr>{['Метод', 'Условие', 'Результаты'].map((label) => <th key={label} scope="col" className="border-b p-2">{label}</th>)}</tr></thead>
                <tbody>{LNK_RESULT_POLICY_GUIDE_ROWS.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} className="border-b p-2 text-slate-600">{cell}</td>)}</tr>)}</tbody>
              </table>
            </div>
          ) : null}</div> : null}
          <RuleConnections code={rule.code} expanded={expanded.has(getSystemRuleTargetId(rule.code))} onNavigate={onNavigate} />
        </article>
      ))}
      </div>
      <p className="px-1 text-xs leading-5 text-slate-500">Корректность календарной даты и граница 01.01.2024 проверяются системой без отдельного кода.</p>
    </div>
  )
}

function SettingsDataLoading() {
  return (
    <div className="rounded-md border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
      Загружаем сведения об использовании значений...
    </div>
  )
}

function SettingsDataError({ error }: { error: unknown }) {
  return (
    <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
      Не удалось загрузить сведения об использовании значений:{' '}
      {error instanceof Error ? error.message : 'неизвестная ошибка'}
    </div>
  )
}

function OtherSettingsPanel({
  runProtectedSettingsChange,
  onDirtyChange,
}: {
  runProtectedSettingsChange: ProtectedSettingsChange
  onDirtyChange: (dirty: boolean) => void
}) {
  const saved = useOtherSettings()
  const editor = useSettingsDraft('other.settings', saved, runProtectedSettingsChange, value => saveOtherSettingsAndWait(value))
  const settings = editor.value
  const queryClient = useQueryClient()
  const confirmAction = useConfirmAction()
  const {params, update} = useWorkspaceNavigation()
  const canEditTable = useAccess().can('wdi.edit')
  const isWdiEditorOpen = params.get('panel') === 'wdi-table' && canEditTable
  const setIsWdiEditorOpen = (open: boolean) => update({ panel: open ? 'wdi-table' : null })
  const [isWdiRulesExpanded, setIsWdiRulesExpanded] = useState(false)
  const wdiRulesDraft = settings.wdiCalculationRules
  const setWdiRulesDraft = (next: WdiCalculationRules | ((current: WdiCalculationRules) => WdiCalculationRules)) => editor.change(current => ({
    ...current, wdiCalculationRules: typeof next === 'function' ? next(current.wdiCalculationRules) : next,
  }))
  const [recalculationMessage, setRecalculationMessage] = useState('')
  const [wdiPreview, setWdiPreview] = useState<WdiRecalculationPreview | null>(null)
  const [wdiPreviewError, setWdiPreviewError] = useState<string | null>(null)
  const [isLoadingWdiPreview, setIsLoadingWdiPreview] = useState(false)
  const [isRecalculatingWdi, setIsRecalculatingWdi] = useState(false)
  const savedWdiCalculationKey = JSON.stringify({
    mode: settings.wdiCalculationMode,
    rules: settings.wdiCalculationRules,
    table: settings.wdiTable,
  })
  const wdiRulesDirty = editor.dirty

  useEffect(() => {
    onDirtyChange(wdiRulesDirty)
    return () => onDirtyChange(false)
  }, [onDirtyChange, wdiRulesDirty])


  useEffect(() => {
    setWdiPreview(null)
    setWdiPreviewError(null)
  }, [savedWdiCalculationKey])

  function updateWdiCalculationMode(mode: WdiCalculationMode) {
    editor.change({ ...settings, wdiCalculationMode: mode })
  }

  const saveWdiTable = async (table: NonNullable<typeof settings.wdiTable>) => {
    editor.change({ ...settings, wdiCalculationMode: 'table', wdiTable: table })
    return true
  }

  function updateWdiRule(
    group: keyof WdiCalculationRules,
    field: keyof WdiConnectionCalculationRule,
    value: string,
  ) {
    setWdiRulesDraft((current) => ({
      ...current,
      [group]: {
        ...current[group],
        [field]: value,
      },
    }))
    setWdiPreview(null)
    setIsWdiRulesExpanded(true)
  }


  async function openWdiRecalculationPreview() {
    setWdiPreviewError(null)
    setIsLoadingWdiPreview(true)
    try {
      setWdiPreview(await previewWdiRecalculation())
    } catch (error) {
      setWdiPreviewError(getErrorMessage(error, 'Не удалось проверить пересчет WDI.'))
    } finally {
      setIsLoadingWdiPreview(false)
    }
  }

  async function confirmWdiRecalculation() {
    if (!wdiPreview || wdiPreview.changed === 0) return
    const confirmed = await confirmAction({
      title: 'Пересчитать WDI во всех стыках',
      itemName: `Будет изменено стыков: ${wdiPreview.changed}`,
      description: 'Система применит сохраненный метод расчета ко всем стыкам проекта одной операцией.',
      warning: 'Текущие значения WDI в этих стыках будут заменены. Отменить массовое изменение автоматически нельзя.',
      confirmLabel: 'Пересчитать WDI',
      tone: 'warning',
    })
    if (!confirmed) return

    setWdiPreviewError(null)
    setIsRecalculatingWdi(true)
    try {
      const saved = await runProtectedSettingsChange(async () => {
        await recalculateWdi({
          data: {
            calculationSignature: wdiPreview.calculationSignature,
            sourceSignature: wdiPreview.sourceSignature,
          },
        })
      })
      if (!saved) return
      scheduleWeldDataRefresh(queryClient)
      window.dispatchEvent(new Event(GENERATED_DOCUMENT_STORAGE_EVENT))
      setRecalculationMessage(`WDI пересчитан. Обновлено стыков: ${wdiPreview.changed}.`)
      setWdiPreview(await previewWdiRecalculation())
    } catch (error) {
      setWdiPreviewError(getErrorMessage(error, 'Не удалось пересчитать WDI.'))
    } finally {
      setIsRecalculatingWdi(false)
    }
  }

  return (
    <fieldset disabled={editor.busy} className="min-w-0 space-y-6">
      <div className="rounded-md border border-slate-300 bg-slate-100/80 p-4 shadow-sm shadow-slate-200/60">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-5 w-5 text-slate-500" />
          <h3 className="text-base font-semibold text-slate-900">Расчет дюймов</h3>
        </div>
        <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
          Режим расчета WDI, таблица дюйм-диаметров, выбор диаметра и толщины и пересчет сохраненных стыков.
        </p>
      </div>

      <section className="overflow-hidden rounded-md border border-slate-300 bg-white shadow-sm shadow-slate-200/60">
        <div className="border-b border-slate-300 bg-slate-100 px-4 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-lg font-semibold text-slate-900">Расчет WDI</h4>
              <p className="mt-1 text-sm leading-5 text-slate-500">
                Режим расчета, справочник D/T и правило выбора исходных диаметра и толщины.
              </p>
            </div>
            <span className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-600">
              {getWdiModeLabel(settings.wdiCalculationMode)}
            </span>
          </div>
        </div>
        <div className="divide-y divide-slate-200">
          <section className="p-4">
            <div>
              <div className="text-xs font-semibold uppercase text-slate-400">1. Режим</div>
              <h5 className="mt-1 text-base font-semibold text-slate-900">Режим расчета</h5>
              <p className="mt-1 text-sm leading-5 text-slate-500">
                Определяет, вводится WDI вручную или рассчитывается системой во всех рабочих разделах.
              </p>
            </div>
            <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
              <WdiModeCard
                title="Пользовательский"
                description="WDI вводится вручную в форме и в импорте."
                active={settings.wdiCalculationMode === 'manual'}
                onClick={() => updateWdiCalculationMode('manual')}
              />
              <WdiModeCard
                title="Системный: D / 25,4"
                description="Расчетный диаметр выбирается по настроенному правилу и делится на 25,4."
                active={settings.wdiCalculationMode === 'formula'}
                onClick={() => updateWdiCalculationMode('formula')}
              />
              <WdiModeCard
                title="Системный: таблица D/T"
                description="Диаметр и толщина выбираются по правилу, затем WDI находится в таблице D/T."
                active={settings.wdiCalculationMode === 'table'}
                onClick={() => {
                  if (!settings.wdiTable) {
                    setIsWdiEditorOpen(true)
                    return
                  }
                  updateWdiCalculationMode('table')
                }}
              />
            </div>
          </section>

          <section className="p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div>
                <div className="text-xs font-semibold uppercase text-slate-400">2. Справочник</div>
                <h5 className="mt-1 text-base font-semibold text-slate-900">Таблица дюйм-диаметров D/T</h5>
                <p className="mt-1 text-sm leading-5 text-slate-500">
                  Значения для системного табличного режима WDI.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsWdiEditorOpen(true)}
                className="inline-flex items-center justify-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800 shadow-sm shadow-sky-100/50 hover:bg-sky-100"
              >
                <SlidersHorizontal className="h-4 w-4" />
                {settings.wdiTable ? 'Редактировать справочник' : 'Заполнить справочник'}
              </button>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <WdiSettingFact label="Состояние" value={settings.wdiTable ? 'Настроена' : 'Не настроена'} />
              <WdiSettingFact label="Диаметры" value={settings.wdiTable ? String(settings.wdiTable.diameters.length) : '—'} />
              <WdiSettingFact label="Толщины" value={settings.wdiTable ? String(settings.wdiTable.thicknesses.length) : '—'} />
            </div>
          </section>

          <section className="overflow-hidden">
            <button
              type="button"
              aria-expanded={isWdiRulesExpanded}
              onClick={() => setIsWdiRulesExpanded((current) => !current)}
              className={`flex w-full justify-between gap-4 px-4 text-left hover:bg-slate-50 ${
                isWdiRulesExpanded ? 'items-start py-4' : 'items-center py-2.5'
              }`}
            >
              <span className={`min-w-0 ${isWdiRulesExpanded ? '' : 'flex items-center gap-3'}`}>
                {isWdiRulesExpanded ? (
                  <span className="block shrink-0">
                    <span className="block text-xs font-semibold uppercase text-slate-400">3. Правило расчета</span>
                    <span className="mt-1 block text-base font-semibold text-slate-900">
                      Выбор диаметра и толщины
                    </span>
                  </span>
                ) : (
                  <span className="block shrink-0 text-sm font-semibold text-slate-900">3. Правило расчета</span>
                )}
                {isWdiRulesExpanded ? (
                  <>
                    <span className="mt-1 block text-sm leading-5 text-slate-500">
                      Отдельные правила для соединений типа «У» и остальных типов.
                    </span>
                    <span className="mt-2 block text-xs leading-5 text-slate-600">
                      <span className="font-semibold text-slate-800">У:</span> {formatWdiRuleSummary(settings.wdiCalculationRules.branch)}{' '}
                      <span className="font-semibold text-slate-800">Другие:</span> {formatWdiRuleSummary(settings.wdiCalculationRules.other)}
                    </span>
                  </>
                ) : (
                  <span className="hidden min-w-0 truncate border-l border-slate-200 pl-3 text-xs text-slate-500 md:block">
                    У: {formatWdiRuleCompact(settings.wdiCalculationRules.branch)} · Другие: {formatWdiRuleCompact(settings.wdiCalculationRules.other)}
                  </span>
                )}
              </span>
              <span className={`flex shrink-0 items-center gap-2 text-sm font-semibold text-slate-600 ${isWdiRulesExpanded ? 'pt-0.5' : ''}`}>
                {isWdiRulesExpanded ? 'Скрыть' : 'Настроить'}
                <ChevronDown className={`h-4 w-4 transition-transform ${isWdiRulesExpanded ? 'rotate-180' : ''}`} />
              </span>
            </button>

            {isWdiRulesExpanded ? (
              <div className="border-t border-slate-200 bg-slate-50/60 px-4 py-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <p className="max-w-3xl text-sm leading-5 text-slate-500">
                    Толщина участвует только в табличном режиме. Пресет заполняет поля, после чего их можно изменить вручную.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <WdiRulePresetButton label="Dmax / У: Dmin" onClick={() => setWdiRulesDraft(cloneWdiRules(WDI_CALCULATION_RULE_PRESETS.current))} />
                    <WdiRulePresetButton label="Все минимальные" onClick={() => setWdiRulesDraft(cloneWdiRules(WDI_CALCULATION_RULE_PRESETS.minimum))} />
                    <WdiRulePresetButton label="Все максимальные" onClick={() => setWdiRulesDraft(cloneWdiRules(WDI_CALCULATION_RULE_PRESETS.maximum))} />
                  </div>
                </div>

                <div className="mt-4 overflow-x-auto rounded-md border border-slate-200 bg-white">
                  <div className="min-w-[760px]">
                    <div className="grid grid-cols-[180px_repeat(3,minmax(0,1fr))] gap-3 border-b border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-500">
                      <div>Группа соединений</div>
                      <div>Расчетный диаметр</div>
                      <div>Толщина для таблицы</div>
                      <div>Если D1 = D2</div>
                    </div>
                    <WdiRuleConstructorRow
                      title="Тип начинается с У"
                      rule={wdiRulesDraft.branch}
                      onChange={(field, value) => updateWdiRule('branch', field, value)}
                    />
                    <WdiRuleConstructorRow
                      title="Другие и пустой тип"
                      rule={wdiRulesDraft.other}
                      onChange={(field, value) => updateWdiRule('other', field, value)}
                    />
                  </div>
                </div>

                <div className="mt-3 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm leading-5 text-slate-600">
                  <div><span className="font-semibold text-slate-800">Тип У:</span> {formatWdiRuleSummary(wdiRulesDraft.branch)}</div>
                  <div className="mt-1"><span className="font-semibold text-slate-800">Другие типы:</span> {formatWdiRuleSummary(wdiRulesDraft.other)}</div>
                </div>

                <div className="mt-4 border-t border-amber-200 pt-4">
                  <div className="flex flex-col gap-3 rounded-md border border-amber-200 bg-amber-50/70 p-3 md:flex-row md:items-center md:justify-between">
                    <div className="max-w-3xl">
                      <div className="text-sm font-semibold text-slate-900">Сохраненные значения WDI</div>
                      {wdiRulesDirty ? (
                        <p className="mt-1 text-xs font-semibold text-amber-800">Сначала сохраните изменения настроек WDI.</p>
                      ) : settings.wdiCalculationMode === 'manual' ? (
                        <p className="mt-1 text-xs font-semibold text-slate-500">Пересчет доступен только в системном режиме.</p>
                      ) : (
                        <p className="mt-1 text-xs text-slate-600">Предварительная проверка сравнит сохраненные WDI с текущим методом без изменения данных.</p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={wdiRulesDirty || settings.wdiCalculationMode === 'manual' || isLoadingWdiPreview}
                      onClick={() => void openWdiRecalculationPreview()}
                      className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md border border-amber-300 bg-white px-3 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      <RefreshCw className={`h-4 w-4 ${isLoadingWdiPreview ? 'animate-spin' : ''}`} />
                      {isLoadingWdiPreview ? 'Проверяем...' : 'Проверить и пересчитать WDI'}
                    </button>
                  </div>
                  {wdiPreviewError && !wdiPreview ? (
                    <div className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{wdiPreviewError}</div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      </section>

      {isWdiEditorOpen ? (
        <WdiTableEditorDialog table={settings.wdiTable} onClose={() => setIsWdiEditorOpen(false)} onSave={saveWdiTable} saveLabel="Применить к настройкам" />
      ) : null}
      {wdiPreview ? (
        <WdiRecalculationPreviewDialog
          preview={wdiPreview}
          error={wdiPreviewError}
          isRecalculating={isRecalculatingWdi}
          onClose={() => {
            if (!isRecalculatingWdi) setWdiPreview(null)
          }}
          onRecalculate={() => void confirmWdiRecalculation()}
        />
      ) : null}
      {recalculationMessage ? <p role="status" className="text-sm text-slate-700">{recalculationMessage}</p> : null}
      <SettingsDraftActions draft={editor} label="Сохранить настройки WDI" />
    </fieldset>
  )
}

function ControlProcessesSettingsPanel({
  runProtectedSettingsChange,
  onOpenReportRowIds,
}: {
  runProtectedSettingsChange: ProtectedSettingsChange
  onOpenReportRowIds?: (
    rowIds: number[],
    targetReport: 'weldingJournal' | 'lnk' | 'heatTreatment',
    message?: string,
  ) => void
}) {
  const saved = useControlProcessSettings()
  const savedOther = useOtherSettings()
  const queryClient = useQueryClient()
  const confirmAction = useConfirmAction()
  const editor = useSettingsDraft('processes.switches', saved, runProtectedSettingsChange, async (value, assertCurrent) => {
    for (const key of Object.keys(value) as (keyof ControlProcessSettings)[]) {
      if (key !== 'pvkGoodOnly' || value[key] === saved[key]) continue
      const confirmation = getControlProcessSettingConfirmation(value[key])
      if (!await confirmAction({ ...confirmation, tone: 'warning' })) return false
    }
    assertCurrent()
    await saveControlProcessSettingsAndWait(value)
    await queryClient.invalidateQueries({ queryKey: ['control-process-settings-overview'] })
  })
  const rkEditor = useSettingsDraft('processes.rk', savedOther, runProtectedSettingsChange, value => saveOtherSettingsAndWait(value))
  const settings = editor.value, otherSettings = rkEditor.value
  const [message, setMessage] = useState<string | null>(null)
  const {params, update} = useWorkspaceNavigation()
  const canEditTable = useAccess().can('processes.edit')
  const isRkExposureEditorOpen = params.get('panel') === 'rk-table' && canEditTable
  const setIsRkExposureEditorOpen = (open: boolean) => update({ panel: open ? 'rk-table' : null })

  const saveRkExposureTable = async (table: NonNullable<typeof otherSettings.rkExposureTable>) => {
    rkEditor.change({ ...otherSettings, rkExposureTable: table })
    return true
  }
  function changeProcessSetting(key: keyof ControlProcessSettings, enabled: boolean) {
    setMessage(null)
    editor.change({ ...settings, [key]: enabled })
  }

  return (
    <fieldset disabled={editor.busy || rkEditor.busy} className="min-w-0 space-y-6">
      <div className="rounded-md border border-slate-300 bg-slate-100/80 p-4 shadow-sm shadow-slate-200/60">
        <div className="flex items-center gap-2">
          <Layers3 className="h-5 w-5 text-slate-500" />
          <h3 className="text-base font-semibold text-slate-900">Процессы контроля</h3>
        </div>
        <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
          Процессы контроля и допустимая последовательность их оформления. Изменения доступны пользователям с правом редактирования процессов контроля.
        </p>
      </div>

      <section className="overflow-hidden rounded-md border border-slate-300 bg-white shadow-sm shadow-slate-200/60">
        <div className="border-b border-slate-200 bg-slate-100 px-4 py-3">
          <h4 className="text-sm font-semibold text-slate-900">Доступность процессов</h4>
        </div>
        <div className="divide-y divide-slate-200">
          <ControlProcessToggle
            title="ПВК — только годен"
            description="Разрешать только годный результат для ПВК и ПВК до ТО."
            detail="Дубль-контроль этим переключателем не ограничивается. Сохранённые негодные результаты остаются в истории. При послойном назначении действуют отдельные ограничения всех четырёх методов, включая дубли."
            checked={settings.pvkGoodOnly}
            disabled={editor.busy}
            busy={editor.busy}
            onChange={(enabled) => void changeProcessSetting('pvkGoodOnly', enabled)}
          />

        </div>
        {message ? (
          <div className={`border-t px-4 py-3 text-sm ${message.startsWith('Не удалось') || message.includes('нельзя')
            ? 'border-rose-200 bg-rose-50 text-rose-700'
            : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
            {message}
          </div>
        ) : null}
      </section>

      <section className="overflow-hidden rounded-md border border-slate-300 bg-white shadow-sm shadow-slate-200/60">
        <div className="border-b border-slate-200 bg-slate-100 px-4 py-3">
          <h4 className="text-sm font-semibold text-slate-900">Параметры РК</h4>
          <p className="mt-1 text-sm leading-5 text-slate-500">
            Справочники, которые используются при оформлении радиографического контроля.
          </p>
        </div>
        <div className="p-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div className="max-w-4xl">
              <h5 className="text-sm font-semibold text-slate-900">Экспозиции по диаметрам</h5>
              <p className="mt-1 text-sm leading-5 text-slate-500">
                Таблица задает варианты снимков или координат мерного пояса для РК. Диаметр строки действует до следующего диаметра,
                а знак «+» отмечает вариант по умолчанию. Замена таблицы не переписывает уже сохраненные описания дефектов.
              </p>
            </div>
            <span className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${
              otherSettings.rkExposureTable
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-slate-50 text-slate-500'
            }`}>
              {otherSettings.rkExposureTable ? 'настроено' : 'не настроено'}
            </span>
          </div>
          <div className="mt-4 flex flex-col gap-3 border-t border-slate-200 pt-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 text-sm text-slate-600">
              <div className="font-semibold text-slate-800">Справочник снимков РК</div>
              <div className="mt-1">
                {otherSettings.rkExposureTable
                  ? `${otherSettings.rkExposureTable.entries.length} диапазонов · ${otherSettings.rkExposureTable.entries.reduce((sum, entry) => sum + entry.options.length, 0)} вариантов`
                  : 'Справочник пока не заполнен.'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsRkExposureEditorOpen(true)}
              className="inline-flex items-center justify-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800 shadow-sm shadow-sky-100/50 hover:bg-sky-100"
            >
              <SlidersHorizontal className="h-4 w-4" />
              {otherSettings.rkExposureTable ? 'Редактировать справочник' : 'Заполнить справочник'}
            </button>
          </div>
        </div>
      </section>

      {isRkExposureEditorOpen ? (
        <RkExposureTableEditorDialog
          saveLabel="Применить к настройкам"
          table={otherSettings.rkExposureTable}
          onClose={() => setIsRkExposureEditorOpen(false)}
          onSave={saveRkExposureTable}
        />
      ) : null}
      <SettingsDraftActions draft={editor} label="Сохранить процессы контроля" />
      <SettingsDraftActions draft={rkEditor} label="Сохранить справочник РК" />
    </fieldset>
  )
}

function ControlProcessToggle({
  title,
  description,
  detail,
  checked,
  disabled,
  busy,
  warning = false,
  actionLabel,
  onAction,
  onChange,
}: {
  title: string
  description: string
  detail: string
  checked: boolean
  disabled: boolean
  busy: boolean
  warning?: boolean
  actionLabel?: string
  onAction?: () => void
  onChange: (checked: boolean) => void
}) {
  return (
    <div className={`transition-colors ${disabled ? 'bg-slate-50' : 'hover:bg-slate-50'}`}>
      <label className={`flex gap-4 p-4 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="peer sr-only"
        />
        <span className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full border transition-colors ${
          checked ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-slate-200'
        } ${disabled ? 'opacity-60' : ''}`} aria-hidden="true">
          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-slate-900">{title}</span>
            <span className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${checked
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-slate-200 bg-slate-100 text-slate-500'}`}>
              {busy ? 'сохраняется...' : checked ? 'включено' : 'выключено'}
            </span>
          </span>
          <span className="mt-1 block text-sm leading-5 text-slate-600">{description}</span>
          <span className={`mt-2 block text-xs leading-5 ${warning ? 'font-semibold text-amber-700' : 'text-slate-500'}`}>
            {detail}
          </span>
        </span>
      </label>
      {actionLabel && onAction ? (
        <div className="-mt-2 pb-4 pl-[4.75rem] pr-4">
          <button
            type="button"
            onClick={onAction}
            className="mt-2 inline-flex items-center rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-50"
          >
            {actionLabel}
          </button>
        </div>
      ) : null}
    </div>
  )
}

function getControlProcessSettingConfirmation(
  enabled: boolean,
) {
  return enabled
      ? {
          title: 'Включить «ПВК — только годен»',
          itemName: 'Наш ПВК на обоих этапах',
          description: 'Новые негодные результаты нашего ПВК будут недоступны. Дубль-контроль сохраняет обычные правила.',
          warning: 'Исторические негодные результаты сохраняются.',
          confirmLabel: 'Включить',
        }
      : {
          title: 'Выключить «ПВК — только годен»',
          itemName: 'Наш ПВК на обоих этапах',
          description: 'Для обычного ПВК снова доступны негодные результаты по действующим правилам ремонта.',
          warning: 'Ограничения при явном послойном назначении продолжают действовать.',
          confirmLabel: 'Выключить',
        }
}

function WdiRulePresetButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
    >
      {label}
    </button>
  )
}

function WdiSettingFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-3">
      <div className="text-xs font-semibold text-slate-500">{label}</div>
      <div className="mt-1 text-sm font-semibold text-slate-900">{value}</div>
    </div>
  )
}

function WdiRuleConstructorRow({
  title,
  rule,
  onChange,
}: {
  title: string
  rule: WdiConnectionCalculationRule
  onChange: (field: keyof WdiConnectionCalculationRule, value: string) => void
}) {
  const selectClassName = 'h-10 w-full rounded-md border-slate-200 bg-white py-1 pl-3 pr-8 text-sm text-slate-800'
  return (
    <div className="grid grid-cols-[180px_repeat(3,minmax(0,1fr))] gap-3 border-b border-slate-100 px-3 py-3 last:border-b-0">
      <div className="flex items-center text-sm font-semibold text-slate-800">{title}</div>
      <Select
        value={rule.diameter}
        onChange={(event) => onChange('diameter', event.target.value)}
        className={selectClassName}
        aria-label={`${title}: расчетный диаметр`}
      >
        <option value="min">Dmin</option>
        <option value="max">Dmax</option>
      </Select>
      <Select
        value={rule.thickness}
        onChange={(event) => onChange('thickness', event.target.value)}
        className={selectClassName}
        aria-label={`${title}: толщина`}
      >
        <option value="linked">T выбранного диаметра</option>
        <option value="min">Tmin независимо</option>
        <option value="max">Tmax независимо</option>
      </Select>
      <Select
        value={rule.equalDiameterThickness}
        disabled={rule.thickness !== 'linked'}
        onChange={(event) => onChange('equalDiameterThickness', event.target.value)}
        className={`${selectClassName} disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400`}
        aria-label={`${title}: толщина при равных диаметрах`}
      >
        <option value="min">Tmin</option>
        <option value="max">Tmax</option>
      </Select>
    </div>
  )
}

function WdiRecalculationPreviewDialog({
  preview,
  error,
  isRecalculating,
  onClose,
  onRecalculate,
}: {
  preview: WdiRecalculationPreview
  error: string | null
  isRecalculating: boolean
  onClose: () => void
  onRecalculate: () => void
}) {


  return (
    <LargeDialogShell onEscape={onClose} escapeDisabled={isRecalculating} maxWidthClassName="max-w-[1040px]" maxHeightClassName="max-h-[90vh]" overlayClassName="z-[150] bg-slate-950/35">
      <DialogHeader
        title={(
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Предварительный пересчет WDI</span>
            <span className={`text-base ${getWdiDeltaToneClassName(preview.wdiDelta)}`}>
              Изменение WDI {formatSignedWdiDelta(preview.wdiDelta)}
            </span>
          </span>
        )}
        subtitle="Данные еще не изменены"
        onClose={onClose}
      />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
          Проверьте изменения перед массовым пересчетом. Подтверждение заменит сохраненное WDI во всех отмеченных ниже стыках.
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <WdiPreviewMetric label="Всего стыков" value={preview.total} />
          <WdiPreviewMetric label="Изменится" value={preview.changed} tone="warning" />
          <WdiPreviewMetric label="Без изменений" value={preview.unchanged} />
          <WdiPreviewMetric label="Будет заполнено" value={preview.filled} tone="success" />
          <WdiPreviewMetric label="Будет очищено" value={preview.cleared} tone="danger" />
        </div>
        {error ? (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>
        ) : null}
        {preview.examples.length > 0 ? (
          <div className="overflow-hidden rounded-md border border-slate-200">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] table-fixed text-sm">
                <thead className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <tr>
                    <th className="w-[150px] px-3 py-2">Проект / титул</th>
                    <th className="w-[180px] px-3 py-2">Линия</th>
                    <th className="w-[130px] px-3 py-2">Стык</th>
                    <th className="w-[130px] px-3 py-2">Было WDI</th>
                    <th className="px-3 py-2">Станет WDI по текущему методу расчета</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.examples.map((example) => (
                    <tr key={example.id} className="text-slate-700">
                      <td className="break-words px-3 py-2">{[example.projectTitle, example.subtitleCode].filter(Boolean).join(' / ') || '—'}</td>
                      <td className="break-words px-3 py-2">{example.line || '—'}</td>
                      <td className="break-words px-3 py-2">{example.joint || `ID ${example.id}`}</td>
                      <td className="px-3 py-2 font-semibold text-slate-600">{formatWdiPreviewValue(example.before)}</td>
                      <td className="px-3 py-2 font-semibold text-sky-800">{formatWdiPreviewValue(example.after)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {preview.examplesTruncated ? (
              <div className="border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                Показаны первые {preview.examples.length} изменений из {preview.changed}.
              </div>
            ) : null}
          </div>
        ) : (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            Все сохраненные значения уже соответствуют текущему методу расчета WDI.
          </div>
        )}
      </div>
      <div className="flex flex-col-reverse gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-end">
        <button
          type="button"
          disabled={isRecalculating}
          onClick={onClose}
          className="rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Закрыть
        </button>
        <button
          type="button"
          disabled={preview.changed === 0 || isRecalculating}
          onClick={onRecalculate}
          className={buttonVariants({ variant: 'warning' })}
        >
          <RefreshCw className={`h-4 w-4 ${isRecalculating ? 'animate-spin' : ''}`} />
          {isRecalculating ? 'Пересчитываем...' : `Пересчитать ${preview.changed} стыков`}
        </button>
      </div>
    </LargeDialogShell>
  )
}

function WdiPreviewMetric({ label, value, tone = 'neutral' }: { label: string; value: number; tone?: 'neutral' | 'warning' | 'success' | 'danger' }) {
  const toneClassName = {
    neutral: 'border-slate-200 bg-slate-50 text-slate-900',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    danger: 'border-rose-200 bg-rose-50 text-rose-900',
  }[tone]
  return (
    <div className={`rounded-md border px-3 py-3 ${toneClassName}`}>
      <div className="text-2xl font-semibold">{value}</div>
      <div className="mt-1 text-xs font-medium">{label}</div>
    </div>
  )
}

function cloneWdiRules(rules: WdiCalculationRules): WdiCalculationRules {
  return {
    branch: { ...rules.branch },
    other: { ...rules.other },
  }
}

function formatWdiRuleSummary(rule: WdiConnectionCalculationRule) {
  const diameter = rule.diameter === 'min' ? 'Dmin' : 'Dmax'
  if (rule.thickness === 'min') return `${diameter}; в таблице используется Tmin независимо от диаметра.`
  if (rule.thickness === 'max') return `${diameter}; в таблице используется Tmax независимо от диаметра.`
  return `${diameter}; в таблице используется T выбранного материала, при D1 = D2 — ${rule.equalDiameterThickness === 'min' ? 'Tmin' : 'Tmax'}.`
}

function formatWdiRuleCompact(rule: WdiConnectionCalculationRule) {
  const diameter = rule.diameter === 'min' ? 'Dmin' : 'Dmax'
  if (rule.thickness === 'min') return `${diameter} / Tmin`
  if (rule.thickness === 'max') return `${diameter} / Tmax`
  return `${diameter} / T материала / D1 = D2: ${rule.equalDiameterThickness === 'min' ? 'Tmin' : 'Tmax'}`
}

function formatWdiPreviewValue(value: number | null) {
  return value === null
    ? 'не рассчитано'
    : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format(value)
}

function formatSignedWdiDelta(value: number) {
  const formatted = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format(Math.abs(value))
  if (value > 0) return `+${formatted}`
  if (value < 0) return `−${formatted}`
  return '0'
}

function getWdiDeltaToneClassName(value: number) {
  if (value > 0) return 'text-emerald-700'
  if (value < 0) return 'text-rose-700'
  return 'text-slate-500'
}

function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

function WdiModeCard({
  title,
  description,
  active,
  onClick,
}: {
  title: string
  description: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-md border p-3 text-left transition-colors ${
        active ? 'border-sky-200 bg-sky-50 text-slate-900' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      <span className="flex items-center gap-2">
        <span className={`h-3 w-3 rounded-full border ${active ? 'border-sky-700 bg-sky-700' : 'border-slate-300 bg-white'}`} />
        <span className="text-sm font-semibold">{title}</span>
      </span>
      <span className="mt-2 block text-sm leading-5 text-slate-500">{description}</span>
    </button>
  )
}

function getWdiModeLabel(mode: WdiCalculationMode) {
  if (mode === 'formula') return 'системный: D / 25,4'
  if (mode === 'table') return 'системный: таблица D/T'
  return 'пользовательский'
}

function DataSettingsPanel({
  usage,
  runProtectedSettingsChange,
}: {
  usage: WeldDataUsageSummary
  runProtectedSettingsChange: ProtectedSettingsChange
}) {
  const settings = useDataListSettings()
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [drafts, setDrafts] = useState<Record<DataListSettingsKey, string>>({
    weldingTypes: '',
    connectionTypes: '',
    materialGroups: '',
    testTypes: '',
  })
  const [message, setMessage] = useState<string | null>(null)
  const pendingValues = Object.values(drafts).some(value => value.length > 0)
  useSettingsDirty('data.values', pendingValues, saving)
  const resetValues = () => { setDrafts({ weldingTypes: '', connectionTypes: '', materialGroups: '', testTypes: '' }); setMessage(null) }
  const savePendingValues = async () => {
    const next = { ...settings }
    const errors: string[] = []
    for (const config of DATA_LIST_CONFIGS) {
      if (!drafts[config.key]) continue
      const value = normalizeDataListOption(drafts[config.key])
      const error = !value ? 'Введите значение.' : getDataListOptionInputError(config.key, value)
      if (error) errors.push(`${config.title}: ${error}`)
      else if (next[config.key].includes(value)) errors.push(`${config.title}: значение ${value} уже есть в списке.`)
      else next[config.key] = [...next[config.key], value]
    }
    if (errors.length) { setMessage(errors.join(' ')); return false }
    if (await saveListChange(next, 'Новые значения справочников сохранены.')) { resetValues(); return true }
    return false
  }
  const usageCountsByKey: Record<DataListSettingsKey, Map<string, number>> = {
    weldingTypes: new Map(usage.weldingTypes),
    connectionTypes: usage.connectionTypes.reduce((counts, [value, count]) => {
      const type = normalizeDataListOption(value)
      counts.set(type, (counts.get(type) ?? 0) + count)
      return counts
    }, new Map<string, number>()),
    materialGroups: new Map(usage.materialGroups),
    testTypes: new Map(usage.testTypes),
  }

  async function saveListChange(next: DataListSettings, success: string) {
    if (savingRef.current) return false
    savingRef.current = true
    setSaving(true)
    try {
      const saved = await runProtectedSettingsChange(() => saveDataListSettingsAndWait(next, settings))
      if (saved) setMessage(success)
      return saved
    } catch (error) {
      setMessage(getErrorMessage(error, 'Не удалось сохранить список. Повторите изменение.'))
      return false
    } finally { savingRef.current = false; setSaving(false) }
  }

  async function addListValue(config: DataListConfig) {
    const nextValue = normalizeDataListOption(drafts[config.key])
    const values = settings[config.key]
    if (!nextValue) {
      setMessage(`Введите значение для списка “${config.title}”.`)
      return
    }
    const inputError = getDataListOptionInputError(config.key, nextValue)
    if (inputError) {
      setMessage(`${config.title}: ${inputError}`)
      return
    }
    if (values.includes(nextValue)) {
      setMessage(`Значение ${nextValue} уже есть в списке.`)
      return
    }

    const saved = await saveListChange({ ...settings, [config.key]: [...values, nextValue] }, `Добавлено значение ${nextValue}.`)
    if (!saved) return
    setDrafts((current) => ({ ...current, [config.key]: '' }))
  }

  async function removeListValue(config: DataListConfig, value: string) {
    const values = settings[config.key]
    if (isSystemDataListOption(config.key, value)) {
      setMessage(`${value} — обязательное значение. Удалить его нельзя.`)
      return
    }
    const usageCount = usageCountsByKey[config.key].get(value) ?? 0
    if (usageCount > 0) {
      setMessage(`Нельзя удалить ${value}: ${config.usedValueText} используется в стыках (${usageCount}).`)
      return
    }

    await saveListChange({ ...settings, [config.key]: values.filter((item) => item !== value) }, `Значение ${value} удалено из списка.`)
  }

  function renderListValue(config: DataListConfig, value: string) {
    const usageCount = usageCountsByKey[config.key].get(value) ?? 0
    const system = isSystemDataListOption(config.key, value)
    return (
      <span
        key={value}
        className={`inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-semibold ${
          usageCount > 0 ? 'border-sky-100 bg-sky-50 text-sky-900' : 'border-slate-200 bg-slate-50 text-slate-800'
        }`}
      >
        <span>{value}</span>
        {usageCount > 0 ? (
          <span className="rounded border border-sky-200 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-slate-500">
            стыков: {usageCount}
          </span>
        ) : null}
        {!system ? <button
          type="button"
          disabled={saving}
          onClick={() => removeListValue(config, value)}
          className={`rounded border bg-white px-1.5 py-0.5 text-xs font-semibold transition-colors ${
            usageCount > 0
              ? 'border-slate-200 text-slate-400 hover:bg-slate-50'
              : 'border-sky-200 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700'
          }`}
          aria-label={`Удалить ${value}`}
          title={usageCount > 0 ? `Нельзя удалить: используется в стыках (${usageCount})` : `Удалить ${value}`}
        >
          ×
        </button> : null}
      </span>
    )
  }

  return (
    <div className="space-y-6">
      <div className="rounded-md border border-slate-300 bg-slate-100/80 p-4 shadow-sm shadow-slate-200/60">
        <div className="flex items-center gap-2">
          <Database className="h-5 w-5 text-slate-500" />
          <h3 className="text-base font-semibold text-slate-900">Данные</h3>
        </div>
        <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
          Здесь настраиваются выпадающие списки для рабочих форм и импорта. Любой тип соединения можно удалить, пока нет стыков с этим типом.
          Способы сварки РАД/РД и группы материалов М01/М05/М11 обязательны; остальные значения можно добавлять и удалять, пока они не используются в стыках.
        </p>
      </div>

      {DATA_LIST_CONFIGS.map((config) => {
        const inputError = getDataListOptionInputError(config.key, drafts[config.key])
        const hasRestrictedAlphabet = config.key !== 'testTypes'

        return (
          <section key={config.key} aria-labelledby={`data-list-${config.key}-title`} className="rounded-md border border-slate-300 bg-white shadow-sm shadow-slate-200/60">
            <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 md:flex-row md:items-start md:justify-between">
              <div>
                <h4 id={`data-list-${config.key}-title`} className="text-base font-semibold text-slate-900">{config.title}</h4>
                <p className="mt-1 max-w-3xl text-sm leading-5 text-slate-500">{config.description}</p>
                <p className="mt-2 max-w-3xl text-xs leading-5 text-slate-500">{config.protectionHint}</p>
              </div>
            </div>

            <div className="space-y-4 p-4">
              {settings[config.key].length > 0 ? (
                <div className="flex flex-wrap gap-2">{settings[config.key].map((value) => renderListValue(config, value))}</div>
              ) : (
                <div className="rounded-md border border-dashed border-slate-200 bg-slate-50 px-3 py-3 text-sm text-slate-500">
                  {config.emptyListText}
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor={`data-list-${config.key}-input`} className="block text-sm font-semibold text-slate-700">Новое значение</label>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,360px)_auto] sm:items-start sm:justify-start">
                  <input
                    id={`data-list-${config.key}-input`}
                    disabled={saving}
                    aria-describedby={inputError || hasRestrictedAlphabet ? `data-list-${config.key}-hint` : undefined}
                    type="text"
                    value={drafts[config.key]}
                    onChange={(event) => {
                      setDrafts((current) => ({ ...current, [config.key]: event.target.value }))
                      setMessage(null)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        void addListValue(config)
                      }
                    }}
                    placeholder={config.placeholder}
                    aria-invalid={inputError ? true : undefined}
                    className={`h-10 w-full rounded-md border bg-white px-3 text-sm text-slate-900 shadow-sm shadow-slate-200/50 focus:outline-none focus:ring-2 ${
                      inputError
                        ? 'border-rose-300 focus:border-rose-400 focus:ring-rose-100'
                        : 'border-slate-300 focus:border-sky-400 focus:ring-sky-100'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => addListValue(config)}
                    disabled={saving || Boolean(inputError)}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    <Plus className="h-4 w-4" />
                    Добавить
                  </button>
                </div>
                {inputError ? (
                  <p id={`data-list-${config.key}-hint`} className="text-xs leading-5 text-rose-600">{inputError}</p>
                ) : hasRestrictedAlphabet ? (
                  <p id={`data-list-${config.key}-hint`} className="text-xs leading-5 text-slate-500">{config.inputHint ?? 'Разрешены кириллические буквы, цифры и пробелы.'}</p>
                ) : null}
              </div>
            </div>
          </section>
        )
      })}

      {message ? <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">{message}</div> : null}
      <SettingsDraftActions label="Сохранить новые значения" draft={{ dirty: pendingValues, stale: false, busy: saving, message: '', save: savePendingValues, reset: resetValues }} />
    </div>
  )
}

type DataListSettingsKey = 'weldingTypes' | 'connectionTypes' | 'materialGroups' | 'testTypes'

type DataListConfig = {
  key: DataListSettingsKey
  title: string
  description: string
  protectionHint: string
  inputHint?: string
  placeholder: string
  emptyListText: string
  usedValueText: string
}

const DATA_LIST_CONFIGS: DataListConfig[] = [
  {
    key: 'weldingTypes',
    title: 'Способ сварки',
    description:
      'Пользователь сможет выбрать только значения из этого списка. Список применяется в сварочном журнале, карточках клейм и проверке импорта.',
    protectionHint: 'Уже созданные записи не переименовываются автоматически, но при новом вводе будет применяться актуальный список.',
    placeholder: 'Например: МП',
    emptyListText: '',
    usedValueText: 'этот способ сварки',
  },
  {
    key: 'connectionTypes',
    title: 'Тип соединения',
    description:
      'Пользователь выбирает одно значение из этого списка в меню создания и редактирования стыка. Это одиночный выбор, не набор галочек.',
    protectionHint: 'Если тип соединения уже используется в стыках, удалить его из настроек нельзя.',
    inputHint: 'Первая буква — кириллическая «С», «У» или «Т». Типы Т используются для соединений трубы с опорой. Далее — кириллические буквы, цифры и пробелы.',
    placeholder: 'Например: С2 или У17',
    emptyListText: 'Список пуст. Добавьте типы соединений, которые используются на проекте.',
    usedValueText: 'этот тип соединения',
  },
  {
    key: 'materialGroups',
    title: 'Группа материалов',
    description:
      'В стыке можно выбрать одну группу для обеих сторон или две разные: первая относится к D1/T1, вторая — к D2/T2. Поле находится в разделе “Сварка” после “Тип соединения”.',
    protectionHint: 'Если группа материалов уже используется в стыках, удалить ее из настроек нельзя.',
    inputHint: 'Первая буква — только кириллическая «М». Далее — кириллические буквы, цифры и пробелы. Латинская «M» не подходит.',
    placeholder: 'Например: М02',
    emptyListText: '',
    usedValueText: 'эта группа материалов',
  },
  {
    key: 'testTypes',
    title: 'Вид испытаний',
    description:
      'На вкладке «Испытания» стыка можно выбрать несколько видов. В «Закрытии работ» каждый вид доступен под этим же названием в карточке, при массовом заполнении и в фильтре журнала.',
    protectionHint: 'Удаление доступно, пока вид испытаний не используется в стыках или закрытии работ.',
    placeholder: 'Например: ГИ',
    emptyListText: 'Список пуст. Добавьте виды испытаний, которые используются на проекте.',
    usedValueText: 'этот вид испытаний',
  },
]

const SYSTEM_INDEX_ROWS: Array<{
  id: SystemIndexKey
  title: string
  description: string
}> = [
  {
    id: 'shopJoint',
    title: 'Базовые стыки S',
    description: 'Первая буква для стыков этой группы при ручном вводе и импорте.',
  },
  {
    id: 'fieldJoint',
    title: 'Базовые стыки F',
    description: 'Первая буква для второй группы базовых стыков, статистики и фильтров.',
  },
  {
    id: 'repair',
    title: 'Ремонт',
    description: 'Индекс повторного стыка после результата «ремонт».',
  },
  {
    id: 'cutout',
    title: 'Вырез',
    description: 'Индекс повторного стыка после результата «вырез».',
  },
  {
    id: 'coil',
    title: 'Катушка',
    description: 'Индекс стыков катушки, которые диспетчер создает парой.',
  },
]

function SystemIndexesSettingsPanel({
  rowsCount,
  leadingLetterIndexedRowsCount,
  runProtectedSettingsChange,
  onDirtyChange,
}: {
  rowsCount: number
  leadingLetterIndexedRowsCount: number
  runProtectedSettingsChange: ProtectedSettingsChange
  onDirtyChange: (dirty: boolean) => void
}) {
  const settings = useSystemIndexSettings()
  const editor = useSettingsDraft('indexes.editor', settings, runProtectedSettingsChange,
    value => persistSettingsDraft(PROJECT_SETTING_KEYS.systemIndex, value, saveSystemIndexSettings))
  const draft = editor.value, setDraft = editor.change
  const canEditIndexLetters = rowsCount === 0
  const validationError = getSystemIndexValidationError(draft)
  const hasChanges = editor.dirty
  const indexLettersChanged = SYSTEM_INDEX_ROWS.some((row) => draft[row.id] !== settings[row.id])
  const canSave = hasChanges && !editor.stale && !editor.busy && !validationError && (canEditIndexLetters || !indexLettersChanged)

  useEffect(() => {
    onDirtyChange(hasChanges)
    return () => onDirtyChange(false)
  }, [hasChanges, onDirtyChange])

  const updateDraft = (id: SystemIndexKey, value: string) => {
    setDraft((current) => ({
      ...current,
      [id]: normalizeSystemIndexLetter(value),
    }))
  }

  const resetDraft = () => setDraft((current) => ({
    ...DEFAULT_SYSTEM_INDEX_SETTINGS,
    allowLeadingLetterIndex: current.allowLeadingLetterIndex,
  }))

  const saveDraft = async () => {
    if (!canSave) return
    await editor.save()
  }

  return (
    <fieldset disabled={editor.busy} className="min-w-0 space-y-6">
      <div className="rounded-md border border-slate-300 bg-slate-100/80 p-4 shadow-sm shadow-slate-200/60">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Hash className="h-5 w-5 text-slate-500" />
              <h3 className="text-base font-semibold text-slate-900">Системные индексы</h3>
            </div>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
              Индексы используются в именах стыков, задачах диспетчера, проверках цепочек, импорте и статистике. Менять их можно только до
              появления первого стыка в проекте.
            </p>
            <div className={`mt-3 inline-flex rounded-md border px-3 py-1.5 text-xs font-semibold ${canEditIndexLetters ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
              {canEditIndexLetters ? 'Проект пустой: буквы можно изменить' : `Буквы индексов закреплены: в проекте стыков ${rowsCount}`}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!canEditIndexLetters}
              onClick={resetDraft}
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Вернуть S/F/R/W/Y
            </button>
            <button
              type="button"
              disabled={!canSave}
              onClick={saveDraft}
              className={buttonVariants({ className: 'px-3' })}
            >
              Сохранить настройки
            </button>
          </div>
        </div>
      </div>

      <div className="overflow-hidden rounded-md border border-slate-300 bg-white shadow-sm shadow-slate-200/60">
        <div className="hidden grid-cols-[minmax(190px,1fr)_96px_minmax(260px,2fr)] gap-3 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase text-slate-400 md:grid">
          <div>Индекс</div>
          <div>Буква</div>
          <div>Где применяется</div>
        </div>
        <div className="divide-y divide-slate-100">
          {SYSTEM_INDEX_ROWS.map((row) => (
            <div key={row.id} className="grid grid-cols-1 items-start gap-3 px-4 py-3 md:grid-cols-[minmax(190px,1fr)_96px_minmax(260px,2fr)] md:items-center">
              <div>
                <div className="text-sm font-semibold text-slate-900">{row.title}</div>
                <div className="mt-1 text-xs text-slate-500">По умолчанию: {DEFAULT_SYSTEM_INDEX_SETTINGS[row.id]}</div>
              </div>
              <div>
                <div className="mb-1 text-xs font-semibold uppercase text-slate-400 md:hidden">Буква</div>
                <input
                  type="text"
                  value={draft[row.id]}
                  disabled={!canEditIndexLetters}
                  onChange={(event) => updateDraft(row.id, event.target.value)}
                  className="h-10 w-14 rounded-md border border-slate-300 bg-white text-center font-mono text-lg font-semibold text-slate-900 shadow-sm shadow-slate-200/50 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-100 disabled:bg-slate-50 disabled:text-slate-400"
                  aria-label={row.title}
                  maxLength={1}
                  inputMode="text"
                />
              </div>
              <div className="text-sm leading-5 text-slate-600">{row.description}</div>
            </div>
          ))}
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-3 rounded-md border border-sky-200 bg-sky-50/70 p-4">
        <Checkbox
          checked={draft.allowLeadingLetterIndex}
          onChange={(event) => setDraft((current) => ({
            ...current,
            allowLeadingLetterIndex: event.target.checked,
          }))}
          className="mt-0.5"
        />
        <span>
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
            <span>Разрешать буквенный индекс перед номером стыка</span>
            <span className="inline-flex shrink-0 items-center rounded-md border border-sky-200 bg-white px-2 py-0.5 text-xs font-semibold text-sky-800">
              Стыков: {leadingLetterIndexedRowsCount}
            </span>
          </span>
          <span className="mt-1 block text-sm leading-5 text-slate-600">
            Разрешает создавать и импортировать имена с одной латинской буквой после S/F, например FB01 или SB43.
            Ранее созданные такие стыки и их цепочки остаются корректными, даже если настройку потом выключить.
          </span>
        </span>
      </label>

      {validationError ? (
        <div className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {validationError}
        </div>
      ) : null}
      <SettingsDraftActions draft={editor} canSave={!!canSave} label="Сохранить настройки" />
    </fieldset>
  )
}

function DocumentTemplatesSettings({ runProtectedSettingsChange }: { runProtectedSettingsChange: ProtectedSettingsChange }) {
  const { can } = useAccess()
  const { params, update } = useWorkspaceNavigation()
  const customNames = useCustomDocumentNames()
  const nameEditor = useSettingsDraft('templates.names', customNames, runProtectedSettingsChange, saveCustomDocumentNames)
  const templateTypes = DOCUMENT_TEMPLATE_TYPES.map(template => isCustomDocumentType(template.id) ? { ...template, label: customNames[template.id] } : template)
  const templateGroup = (id: DocumentTemplateId) => isCustomDocumentType(id) ? 'custom' : isManualGeneratedDocumentType(id) ? 'general' : 'system'
  const profile = params.get('profile')
  const requested = params.get('template') === 'lnkConclusion'
    ? isLnkConclusionTemplateId(profile) ? profile : 'lnkConclusionVik'
    : params.get('template')
  const activeTemplateId = templateTypes.find(type => type.id === requested)?.id ?? (params.get('group') === 'system' ? 'lnkRequest' : params.get('group') === 'custom' ? 'custom1' : 'weldingJournal')
  const activeGroup = templateGroup(activeTemplateId)
  const setActiveTemplateId = (id: DocumentTemplateId) => update({ tab: 'templates', group: templateGroup(id),
    template: isLnkConclusionTemplateId(id) ? 'lnkConclusion' : id, profile: isLnkConclusionTemplateId(id) ? id : null,
    panel: null, builderTab: null, sheet: null })
  const [uploads, setUploads] = useState<Partial<Record<DocumentTemplateId, Omit<StoredDocumentTemplate, 'fileData'> & { fileData?: ArrayBuffer }>>>({})
  const [missingUploads, setMissingUploads] = useState<Partial<Record<DocumentTemplateId, Omit<StoredDocumentTemplate, 'fileData'>>>>({})
  const [storageWarnings, setStorageWarnings] = useState<Partial<Record<DocumentTemplateId, string>>>({})
  const [isCleaningFiles, setIsCleaningFiles] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [templateLoadError, setTemplateLoadError] = useState<string | null>(null)
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(true)
  const [templateLoadAttempt, setTemplateLoadAttempt] = useState(0)
  const [templateFileError, setTemplateFileError] = useState<{ id: DocumentTemplateId; message: string } | null>(null)
  const [templateFileLoadAttempt, setTemplateFileLoadAttempt] = useState(0)
  const [nextDocumentNumber, setNextDocumentNumber] = useState<number | null>(null)
  const [beforeHeatTreatmentNumber, setBeforeHeatTreatmentNumber] = useState<number | null>(null)
  const [sequenceMenu, setSequenceMenu] = useState<ContextActionMenuState>(null)
  const [isResettingDocumentNumber, setIsResettingDocumentNumber] = useState(false)
  const [isUploadingTemplate, setIsUploadingTemplate] = useState(false)
  const [optionDrafts, setOptionDrafts] = useState<Partial<Record<DocumentTemplateId, { value: WeldingJournalTemplateOptions; version: string }>>>({})
  const [savingOptions, setSavingOptions] = useState(false)
  const savingOptionsRef = useRef(false)
  const [optionMessage, setOptionMessage] = useState('')
  useSettingsDirty('templates.options', Object.keys(optionDrafts).length > 0, savingOptions)
  const [pendingTemplateReplacement, setPendingTemplateReplacement] =
    useState<PendingDocumentTemplateReplacement | null>(null)
  const templateFileInputRef = useRef<HTMLInputElement>(null)
  const templateFileMenuRef = useRef<HTMLDetailsElement>(null)
  const confirmAction = useConfirmAction()
  const activeTemplate = templateTypes.find((template) => template.id === activeTemplateId) ?? templateTypes[0]
  const activeUpload = uploads[activeTemplateId]
  const activeFile = activeUpload?.fileData === undefined ? undefined : activeUpload as StoredDocumentTemplate
  const builderRequested = params.get('panel') === 'builder'
  const builderAllowed = builderRequested && can('templates.edit')
  const [openedBuilder, setOpenedBuilder] = useState<StoredDocumentTemplate | null>(null)
  const fileForBuilder = activeFile && ['xls', 'xlsx'].includes(activeFile.fileType) ? activeFile : null
  // Keep the exact file/version on which this draft started until its editor closes.
  const builderTemplate = builderAllowed ? openedBuilder?.id === activeTemplateId ? openedBuilder : fileForBuilder : null
  useEffect(() => {
    if (!builderAllowed) setOpenedBuilder(null)
    else if (openedBuilder?.id !== activeTemplateId) setOpenedBuilder(fileForBuilder)
  }, [builderAllowed, openedBuilder, activeTemplateId, fileForBuilder])
  const closeBuilder = () => update({ panel: null, builderTab: null, sheet: null })
  const needsTemplateFile = Boolean(activeUpload && !activeFile)
  const missingUpload = missingUploads[activeTemplateId]
  const savedDocumentOptions = getWeldingJournalTemplateOptions(
    isManualGeneratedDocumentType(activeTemplateId)
      ? (activeUpload ?? missingUpload)?.options?.[activeTemplateId]
      : undefined,
  )
  const activeOptionDraft = optionDrafts[activeTemplateId]
  const documentOptions = activeOptionDraft?.value ?? savedDocumentOptions
  const optionsStale = !!activeOptionDraft && activeOptionDraft.version !== String(activeUpload?.version ?? '')
  const clearOptionDraft = (id: DocumentTemplateId) => setOptionDrafts(current => { const next = { ...current }; delete next[id]; return next })
  const saveOptions = async () => {
    if (!activeOptionDraft || optionsStale || savingOptionsRef.current) return false
    savingOptionsRef.current = true; setSavingOptions(true); setOptionMessage('')
    try {
      const done = await runProtectedSettingsChange(async () => {
        const savedTemplate = await updateDocumentTemplateOptions(activeTemplateId, { [activeTemplateId]: activeOptionDraft.value }, activeOptionDraft.version)
        if (!savedTemplate) throw new Error('Шаблон больше не найден.')
        setUploads(current => ({ ...current, [activeTemplateId]: savedTemplate }))
      })
      if (done) { clearOptionDraft(activeTemplateId); setOptionMessage('Параметры документа сохранены.') }
      return done
    } catch (error) { setOptionMessage(getErrorMessage(error, 'Не удалось сохранить параметры документа.')); return false }
    finally { savingOptionsRef.current = false; setSavingOptions(false) }
  }


  useEffect(() => {
    let isMounted = true
    setIsLoadingTemplates(true)
    setTemplateLoadError(null)
    loadDocumentTemplateInventory()
      .then((inventory) => {
        if (isMounted) { setUploads(inventory.templates); setMissingUploads(inventory.missing); setStorageWarnings(inventory.storageWarnings) }
      })
      .catch((error) => {
        if (isMounted) {
          setTemplateLoadError(error instanceof Error ? error.message : 'Не удалось загрузить сохраненные шаблоны.')
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingTemplates(false)
      })
    return () => {
      isMounted = false
    }
  }, [templateLoadAttempt])

  useEffect(() => {
    if (!needsTemplateFile) return
    let current = true
    const requestedVersion = activeUpload?.version
    setTemplateFileError(null)
    loadDocumentTemplate(activeTemplateId).then(template => {
      if (!current) return
      // Read metadata and bytes from one server snapshot. If another operator
      // replaced it, option drafts retain their old version and become stale.
      setUploads(uploads => {
        const entry = uploads[activeTemplateId]
        // A save/delete can settle in the same React batch, before cleanup.
        if (!entry || entry.fileData !== undefined || entry.version !== requestedVersion) return uploads
        const next = { ...uploads }
        if (template) next[activeTemplateId] = template
        else delete next[activeTemplateId]
        return next
      })
    }).catch(error => {
      if (current) setTemplateFileError({ id: activeTemplateId, message: getErrorMessage(error, 'Не удалось загрузить файл шаблона.') })
    })
    return () => { current = false }
  }, [activeTemplateId, needsTemplateFile, activeUpload?.version, templateFileLoadAttempt])

  useEffect(() => {
    if (!isGeneratedDocumentType(activeTemplateId) && !isSystemDocumentTemplateId(activeTemplateId)) {
      setNextDocumentNumber(null)
      return
    }
    let isMounted = true
    setNextDocumentNumber(null)
    setBeforeHeatTreatmentNumber(null)
    const loadSequence = isGeneratedDocumentType(activeTemplateId)
      ? loadGeneratedDocumentSequence(activeTemplateId)
      : loadSystemDocumentSequence(activeTemplateId)
    loadSequence
      .then((result) => {
        if (isMounted) {
          setNextDocumentNumber(result.nextNumber)
          setBeforeHeatTreatmentNumber('beforeHeatTreatmentNextNumber' in result ? result.beforeHeatTreatmentNextNumber as number | null : null)
        }
      })
      .catch((error) => {
        if (isMounted) {
          setUploadError(error instanceof Error ? error.message : 'Не удалось загрузить номер следующего документа.')
        }
      })
    return () => {
      isMounted = false
    }
  }, [activeTemplateId])

  useEffect(() => {
    templateFileMenuRef.current?.removeAttribute('open')
  }, [activeTemplateId])

  const handleTemplateUploadRequest = async () => {
    if (!can('templates.edit') || (activeUpload && !activeFile)) return
    setUploadError(null)
    const allowed = await runProtectedSettingsChange(() => undefined)
    if (!allowed) return
    templateFileMenuRef.current?.removeAttribute('open')
    templateFileInputRef.current?.click()
  }

  const handleTemplateUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !can('templates.edit') || (activeUpload && !activeFile)) return

    setUploadError(null)
    setIsUploadingTemplate(true)
    try {
      const parsedTemplate = await parseDocumentTemplateFile(file)
      if (missingUpload) {
        const confirmed = await confirmAction({
          title: `Восстановить файл шаблона «${activeTemplate.label}»?`,
          itemName: `${missingUpload.fileName} → ${file.name}`,
          description: 'Сохранённые назначения ячеек, повторяемый блок и параметры документа останутся без изменений. Система проверит их адреса в загружаемом файле.',
          warning: 'Исходный файл отсутствует, поэтому сравнить оформление и расположение содержимого нельзя. Загружайте исходный файл с прежней структурой; после восстановления проверьте конструктор.',
          confirmLabel: 'Восстановить файл', tone: 'warning',
        })
        if (!confirmed) return
        const savedTemplate = await saveDocumentTemplate(activeTemplateId, parsedTemplate, {
          expectedVersion: String(missingUpload.version ?? ''), recoverMissingFile: true,
        })
        setStorageWarnings(current => ({ ...current, [activeTemplateId]: savedTemplate.storageWarning }))
        setUploads(current => ({ ...current, [activeTemplateId]: savedTemplate }))
        setMissingUploads(current => { const next = { ...current }; delete next[activeTemplateId]; return next })
        return
      }
      if (activeFile) {
        const analysis = await analyzeDocumentTemplateReplacement(activeFile, parsedTemplate)
        if (analysis.status === 'incompatible') {
          setPendingTemplateReplacement({
            templateId: activeTemplateId,
            templateLabel: activeTemplate.label,
            currentTemplate: activeFile,
            parsedTemplate,
            analysis,
          })
          return
        }

        const mappingDescription =
          analysis.status === 'adjusted'
            ? `Настройки будут перенесены на лист «${analysis.targetSheetName}» со сдвигом строк ${formatTemplateOffset(analysis.rowOffset)} и столбцов ${formatTemplateOffset(analysis.columnOffset)}.`
            : analysis.bindingCount > 0
              ? `Все назначения конструктора сохранены: ${analysis.retainedBindingCount} из ${analysis.bindingCount}.`
              : 'У текущего шаблона нет назначений ячеек, поэтому перенос не требуется.'
        const confirmed = await confirmAction({
          title: `Заменить шаблон «${activeTemplate.label}»?`,
          itemName: `${activeFile.fileName} → ${file.name}`,
          description:
            'Система проверила листы, назначенные ячейки, повторяемый блок и объединения. Новый файл станет активным только после успешного сохранения.',
          warning: mappingDescription,
          confirmLabel: 'Заменить шаблон',
          tone: 'warning',
        })
        if (!confirmed) return

        const savedTemplate = await saveDocumentTemplate(activeTemplateId, parsedTemplate, {
          constructorConfig: analysis.constructorConfig,
          expectedVersion: String(activeFile.version ?? ''),
        })
        setStorageWarnings(current => ({ ...current, [activeTemplateId]: savedTemplate.storageWarning }))
        setUploads((currentUploads) => ({
          ...currentUploads,
          [activeTemplateId]: savedTemplate,
        }))
        return
      }

      const savedTemplate = await saveDocumentTemplate(activeTemplateId, parsedTemplate, {
        constructorConfig: null,
        expectedVersion: null,
      })
      setStorageWarnings(current => ({ ...current, [activeTemplateId]: savedTemplate.storageWarning }))
      setUploads((currentUploads) => ({
        ...currentUploads,
        [activeTemplateId]: savedTemplate,
      }))
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Не удалось прочитать шаблон.')
    } finally {
      setIsUploadingTemplate(false)
    }
  }

  const savePendingTemplateReplacement = async (
    constructorConfig: DocumentTemplateConstructorConfig | null,
  ) => {
    const pending = pendingTemplateReplacement
    if (!pending) return
    setUploadError(null)
    setIsUploadingTemplate(true)
    try {
      const savedTemplate = await saveDocumentTemplate(
        pending.templateId,
        pending.parsedTemplate,
        {
          constructorConfig,
          expectedVersion: String(pending.currentTemplate.version ?? ''),
        },
      )
      setUploads((currentUploads) => ({
        ...currentUploads,
        [pending.templateId]: savedTemplate,
      }))
      setStorageWarnings(current => ({ ...current, [pending.templateId]: savedTemplate.storageWarning }))
      setPendingTemplateReplacement(null)
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Не удалось заменить шаблон.')
    } finally {
      setIsUploadingTemplate(false)
    }
  }

  const handleResetConstructorAndReplace = async () => {
    const pending = pendingTemplateReplacement
    if (!pending) return
    const confirmed = await confirmAction({
      title: `Сбросить конструктор «${pending.templateLabel}»?`,
      itemName: `${pending.currentTemplate.fileName} → ${pending.parsedTemplate.fileName}`,
      description:
        'Новый файл будет сохранен, но все назначения ячеек и повторяемого блока этого шаблона удалятся.',
      warning:
        'Используйте этот вариант только если структура Excel действительно создана заново и перенос старых адресов не нужен.',
      confirmLabel: 'Заменить и сбросить',
      tone: 'danger',
    })
    if (confirmed) await savePendingTemplateReplacement(null)
  }

  const handleDocumentOptionChange = (optionKey: keyof WeldingJournalTemplateOptions, value: WeldingJournalTemplateOptions[keyof WeldingJournalTemplateOptions]) => {
    if (!activeUpload || !isManualGeneratedDocumentType(activeTemplateId) || savingOptionsRef.current) return
    setOptionMessage('')
    const next = { ...documentOptions, [optionKey]: value }
    if (JSON.stringify(next) === JSON.stringify(savedDocumentOptions)) clearOptionDraft(activeTemplateId)
    else setOptionDrafts(current => ({ ...current, [activeTemplateId]: { value: next, version: current[activeTemplateId]?.version ?? String(activeUpload.version ?? '') } }))
  }

  const handleTemplateDownload = () => {
    if (!activeFile) return

    const blob = new Blob([activeFile.fileData], { type: getTemplateMimeType(activeFile.fileType) })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = activeFile.fileName || `${activeTemplate.label}.${activeFile.fileType || 'xlsx'}`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  const handleTemplateDelete = async () => {
    if (!activeUpload) return
    if (!can('templates.delete')) return

    const confirmed = await confirmAction({
      title: 'Удалить шаблон документа?',
      itemName: `${activeTemplate.label} · ${activeUpload.fileName}`,
      description: 'Общий исходный файл и настройки конструктора будут удалены для всех пользователей проекта.',
      warning:
        isLayeredControlDocumentType(activeTemplateId)
          ? 'Заключения и их номера сохранятся, названия вернутся к стандартному виду. До загрузки шаблона предпросмотр Excel будет недоступен.'
          : 'Данные стыков и уже созданные записи истории не изменятся, но новые документы этого типа нельзя будет сформировать до загрузки нового шаблона.',
      confirmLabel: 'Удалить шаблон',
      tone: 'danger',
    })
    if (!confirmed) return

    setUploadError(null)
    try {
      const result = await deleteDocumentTemplate(activeTemplateId, String(activeUpload.version ?? ''))
      setStorageWarnings(current => ({ ...current, [activeTemplateId]: result.storageWarning }))
      setUploads((currentUploads) => {
        const nextUploads = { ...currentUploads }
        delete nextUploads[activeTemplateId]
        return nextUploads
      })
      if (builderRequested) closeBuilder()
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Не удалось удалить шаблон.')
    }
  }

  const handleDocumentSequenceReset = async (stage: DocumentNumberStage = 'main') => {
    if (!can('numbering.edit')) return
    if (!isGeneratedDocumentType(activeTemplateId) && !isSystemDocumentTemplateId(activeTemplateId)) return
    const isSystemDocument = isSystemDocumentTemplateId(activeTemplateId)
    const confirmed = await confirmAction({
      title: 'Обнулить счетчик документов?',
      itemName: `${activeTemplate.label}${supportsDocumentNumberStages(activeTemplateId) ? ` · ${stage === 'main' ? 'Основной этап' : 'До ТО'}` : ''}`,
      description: 'Подбор номера следующего нового документа начнётся с 001. Другие счётчики не изменятся.',
      warning: activeTemplateId === 'weldingJournal'
        ? 'Новый ЖСР получит первый свободный номер начиная с 001. Номера существующих линий зарезервированы, в том числе у линий, временно скрытых из реестра.'
        : isSystemDocument
          ? 'Имена уже созданных заявок и заключений не изменятся. Если сочетание системного имени и даты уже занято, система пропустит такой номер, чтобы не объединить разные документы.'
          : 'Номера уже сформированных документов не изменятся. Поэтому после обнуления в истории могут появиться документы с одинаковыми порядковыми номерами.',
      confirmLabel: 'Обнулить счетчик',
      tone: 'danger',
    })
    if (!confirmed) return

    setIsResettingDocumentNumber(true)
    setUploadError(null)
    try {
      const result = isSystemDocument
        ? await resetStoredSystemDocumentSequence(activeTemplateId, stage)
        : await resetGeneratedDocumentSequence(activeTemplateId as GeneratedDocumentType)
      if (stage === 'beforeHeatTreatment') setBeforeHeatTreatmentNumber(result.nextNumber)
      else setNextDocumentNumber(result.nextNumber)
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Не удалось обнулить счетчик документов.')
    } finally {
      setIsResettingDocumentNumber(false)
    }
  }

  return (
    <div className="space-y-6">
      <input
        ref={templateFileInputRef}
        disabled={!can('templates.edit')}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={handleTemplateUpload}
      />
      <ContextActionMenu menu={sequenceMenu} autoFocus onClose={() => setSequenceMenu(null)} />
      <div className="rounded-md border border-slate-300 bg-slate-100/80 px-4 py-3 shadow-sm shadow-slate-200/60">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <div className="flex items-center gap-2">
            <Upload className="h-5 w-5 text-slate-500" />
            <h3 className="text-base font-semibold text-slate-900">Документы</h3>
          </div>
          <p className="text-sm leading-5 text-slate-600">
            Загрузите оформленный Excel и назначьте его ячейкам поля в конструкторе. Поддерживаются повторяемые строки и группы.
          </p>
        </div>

        {uploadError ? (
          <div className="mt-3 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {uploadError}
          </div>
        ) : null}
      </div>

      <DocumentTemplateLoadBoundary
        isLoading={isLoadingTemplates}
        error={templateLoadError}
        onRetry={() => setTemplateLoadAttempt((current) => current + 1)}
      >
      <div className="flex gap-5 overflow-x-auto border-b border-slate-200 px-1" role="tablist" aria-label="Группы шаблонов документов">
        {([{ id: 'general', label: 'Общие', first: 'weldingJournal' }, { id: 'custom', label: 'Пользовательские', first: 'custom1' }, { id: 'system', label: 'Системные', first: 'lnkRequest' }] as const).map(group => <button
          key={group.id} type="button" role="tab" aria-label={group.label} aria-selected={activeGroup === group.id}
          onClick={() => setActiveTemplateId(group.first)}
          className={`flex shrink-0 items-center gap-2 border-b-2 py-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-400 ${activeGroup === group.id ? 'border-sky-600 text-sky-800' : 'border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-900'}`}>
          {group.label}{((group.id === 'custom' && nameEditor.dirty) || Object.keys(optionDrafts).some(id => templateGroup(id as DocumentTemplateId) === group.id)) ? <span className="h-2 w-2 rounded-full bg-amber-400" aria-label="Есть несохранённые изменения" /> : null}
        </button>)}
      </div>
      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <div className="self-start rounded-md border border-slate-300 bg-white p-2 shadow-sm shadow-slate-200/60">
          {templateTypes.filter(template => templateGroup(template.id) === activeGroup).map((templateType) => {
            if (
              isLayeredControlDocumentType(templateType.id) &&
              templateType.id !== LAYERED_CONTROL_DOCUMENT_TYPES[0]
            ) {
              return null
            }
            if (templateType.id === LAYERED_CONTROL_DOCUMENT_TYPES[0]) {
              const isActive = isLayeredControlDocumentType(activeTemplateId)
              const uploadedCount = LAYERED_CONTROL_DOCUMENT_TYPES.filter(
                (id) => Boolean(uploads[id]),
              ).length
              return (
                <button
                  key="layeredControl"
                  type="button"
                  onClick={() => setActiveTemplateId(
                    isLayeredControlDocumentType(activeTemplateId)
                      ? activeTemplateId
                      : LAYERED_CONTROL_DOCUMENT_TYPES[0],
                  )}
                  className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-3 text-left transition-colors ${
                    isActive ? 'bg-sky-50 text-sky-700' : 'text-slate-600 hover:bg-sky-50 hover:text-sky-700'
                  }`}
                >
                  <span>
                    <span className="block text-sm font-semibold">Послойный НК</span>
                    <span className={`mt-1 block text-xs ${isActive ? 'text-sky-700' : 'text-slate-500'}`}>
                      Четыре формы ВИК и ПВК по кромкам и слоям.
                    </span>
                  </span>
                  {uploadedCount > 0 ? (
                    <span className="mt-0.5 shrink-0 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                      {uploadedCount}/{LAYERED_CONTROL_DOCUMENT_TYPES.length}
                    </span>
                  ) : null}
                </button>
              )
            }
            if (
              isLnkConclusionTemplateId(templateType.id) &&
              templateType.id !== LNK_CONCLUSION_TEMPLATE_PROFILES[0].id
            ) {
              return null
            }
            if (templateType.id === LNK_CONCLUSION_TEMPLATE_PROFILES[0].id) {
              const isActive = isLnkConclusionTemplateId(activeTemplateId)
              const uploadedCount = LNK_CONCLUSION_TEMPLATE_PROFILES.filter(
                (profile) => Boolean(uploads[profile.id]),
              ).length
              return (
                <button
                  key="lnkConclusion"
                  type="button"
                  onClick={() =>
                    setActiveTemplateId(
                      isLnkConclusionTemplateId(activeTemplateId)
                        ? activeTemplateId
                        : LNK_CONCLUSION_TEMPLATE_PROFILES[0].id,
                    )
                  }
                  className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-3 text-left transition-colors ${
                    isActive ? 'bg-sky-50 text-sky-700' : 'text-slate-600 hover:bg-sky-50 hover:text-sky-700'
                  }`}
                >
                  <span>
                    <span className="block text-sm font-semibold">Заключения ЛНК</span>
                    <span className={`mt-1 block text-xs ${isActive ? 'text-sky-700' : 'text-slate-500'}`}>
                      Отдельные формы ВИК, РК, УЗК и ПВК.
                    </span>
                  </span>
                  {uploadedCount > 0 ? (
                    <span
                      className="mt-0.5 shrink-0 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700"
                    >
                      {uploadedCount}/{LNK_CONCLUSION_TEMPLATE_PROFILES.length}
                    </span>
                  ) : null}
                </button>
              )
            }
            const isActive = activeTemplateId === templateType.id
            const hasUpload = Boolean(uploads[templateType.id])
            return (
              <button
                key={templateType.id}
                type="button"
                onClick={() => setActiveTemplateId(templateType.id)}
                className={`flex w-full items-start justify-between gap-3 rounded-xl px-3 py-3 text-left transition-colors ${
                  isActive ? 'bg-sky-50 text-sky-700' : 'text-slate-600 hover:bg-sky-50 hover:text-sky-700'
                }`}
              >
                <span>
                  <span className="flex items-center gap-2 break-words text-sm font-semibold">{templateType.label}{optionDrafts[templateType.id] ? <span className="h-2 w-2 rounded-full bg-amber-400" aria-label="Есть несохранённые изменения" /> : null}</span>
                  <span className={`mt-1 block text-xs ${isActive ? 'text-sky-700' : 'text-slate-500'}`}>{templateType.description}</span>
                </span>
                {hasUpload ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : null}
              </button>
            )
          })}
        </div>

        <div className="rounded-md border border-slate-300 bg-white shadow-sm shadow-slate-200/60">
          {isLnkConclusionTemplateId(activeTemplateId) ? (
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Форма заключения
              </div>
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Форма заключения ЛНК">
                {LNK_CONCLUSION_TEMPLATE_PROFILES.map((profile) => {
                  const isActive = activeTemplateId === profile.id
                  return (
                    <button
                      key={profile.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTemplateId(profile.id)}
                      className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors ${
                        isActive
                          ? 'border-sky-100 bg-sky-50 text-sky-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-sky-800'
                      }`}
                    >
                      {profile.label}
                      {uploads[profile.id] ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      ) : null}
                    </button>
                  )
                })}
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-500">
                Заключение ТВМТ настраивается отдельно в своем пункте после документов ПСТО.
              </p>
            </div>
          ) : null}
          {isLayeredControlDocumentType(activeTemplateId) ? (
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                Форма послойного заключения
              </div>
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Форма послойного НК">
                {LAYERED_CONTROL_DOCUMENT_TYPES.map((type) => {
                  const profile = getLayeredControlDocumentProfile(type)
                  const isActive = activeTemplateId === type
                  return (
                    <button
                      key={type}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setActiveTemplateId(type)}
                      className={`inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors ${
                        isActive
                          ? 'border-sky-100 bg-sky-50 text-sky-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-sky-300 hover:text-sky-800'
                      }`}
                    >
                      {profile.templateLabel}
                      {uploads[type] ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      ) : null}
                    </button>
                  )
                })}
              </div>
              <p className="mt-2 text-xs leading-5 text-slate-500">
                По каждому подходящему У-стыку система ведет четыре независимых номера. Заявки не создаются.
              </p>
            </div>
          ) : null}
          <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 flex-1">
              {isCustomDocumentType(activeTemplateId) ? <label className="block max-w-xl space-y-1.5">
                <span className="text-xs font-medium text-slate-500">Название документа</span>
                <Input
                  aria-label={`Название пользовательского документа ${CUSTOM_DOCUMENT_TYPES.indexOf(activeTemplateId) + 1}`}
                  name={`document-template-title-${activeTemplateId}`}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={100}
                  disabled={!can('templates.edit') || nameEditor.busy}
                  className="document-template-title-input rounded-lg border-slate-200 font-medium shadow-none focus-visible:border-sky-400 focus-visible:ring-sky-100"
                  value={nameEditor.value[activeTemplateId]}
                  onChange={event => nameEditor.change({ ...nameEditor.value, [activeTemplateId]: event.target.value })}
                />
              </label> : <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-slate-500" />
                <h4 className="text-base font-semibold text-slate-900">{activeTemplate.label}</h4>
              </div>}
              <p className="mt-1 text-sm text-slate-500">{activeTemplate.description}</p>
            </div>
            {activeUpload ? (
              <div className="flex flex-wrap gap-2">
                {['xlsx', 'xls'].includes(activeUpload.fileType) ? (
                  <button
                    type="button"
                    disabled={!can('templates.edit') || !activeFile}
                    onClick={() => { if (activeFile) update({tab:'templates', template:isLnkConclusionTemplateId(activeTemplateId) ? 'lnkConclusion' : activeTemplateId, profile:isLnkConclusionTemplateId(activeTemplateId) ? activeTemplateId : null, panel:'builder', builderTab:'content'}) }}
                    className="inline-flex items-center justify-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-800 transition-colors hover:border-sky-300 hover:bg-sky-100"
                  >
                    <SlidersHorizontal className="h-4 w-4" />
                    Открыть конструктор
                  </button>
                ) : null}
                <details
                  ref={templateFileMenuRef}
                  className="relative"
                >
                  <summary
                    className="inline-flex h-full min-h-10 cursor-pointer list-none items-center justify-center rounded-md border border-slate-200 bg-white px-3 text-slate-600 hover:bg-slate-50 hover:text-slate-900 [&::-webkit-details-marker]:hidden"
                    title="Управление файлом шаблона"
                    aria-label="Управление файлом шаблона"
                  >
                    <MoreHorizontal className="h-5 w-5" />
                  </summary>
                  <div className="absolute right-0 z-30 mt-2 w-64 overflow-hidden rounded-md border border-slate-200 bg-white p-1.5 shadow-xl shadow-slate-300/40">
                    <button
                      type="button"
                      disabled={!activeFile}
                      onClick={() => {
                        templateFileMenuRef.current?.removeAttribute('open')
                        handleTemplateDownload()
                      }}
                      className="flex w-full items-start gap-3 rounded px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-sky-50 hover:text-sky-900"
                    >
                      <Download className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        <span className="block font-semibold">Скачать шаблон</span>
                        <span className="mt-0.5 block text-xs leading-4 text-slate-500">
                          Скачать текущий исходный файл без изменений.
                        </span>
                      </span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      disabled={isUploadingTemplate || !can('templates.edit') || !activeFile}
                      onClick={() => void handleTemplateUploadRequest()}
                      className="flex w-full items-start gap-3 rounded px-3 py-2.5 text-left text-sm text-slate-700 hover:bg-amber-50 hover:text-amber-900 disabled:opacity-50"
                    >
                      <Upload className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        <span className="block font-semibold">
                          {isUploadingTemplate ? 'Загружаю...' : 'Заменить файл шаблона'}
                        </span>
                        <span className="mt-0.5 block text-xs leading-4 text-slate-500">
                          Потребуются права изменения настроек и подтверждение.
                        </span>
                      </span>
                    </button>
                    <div className="my-1 border-t border-slate-100" />
                    <button
                      type="button"
                      disabled={!can('templates.delete')}
                      onClick={() => {
                        templateFileMenuRef.current?.removeAttribute('open')
                        void handleTemplateDelete()
                      }}
                      className="flex w-full items-start gap-3 rounded px-3 py-2.5 text-left text-sm text-rose-700 hover:bg-rose-50"
                    >
                      <Trash2 className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        <span className="block font-semibold">Удалить шаблон</span>
                        <span className="mt-0.5 block text-xs leading-4 text-rose-600">
                          Потребуются права удаления и подтверждение.
                        </span>
                      </span>
                    </button>
                  </div>
                </details>
              </div>
            ) : (
              <button
                type="button"
                disabled={isUploadingTemplate || !can('templates.edit')}
                onClick={() => void handleTemplateUploadRequest()}
                className={buttonVariants({ className: 'px-3' })}
              >
                <Upload className="h-4 w-4" />
                {isUploadingTemplate ? 'Загружаю...' : missingUpload ? 'Восстановить файл шаблона' : 'Загрузить первый шаблон'}
              </button>
            )}
          </div>

          <div className="space-y-6">
            {activeUpload && !activeFile ? <div role={templateFileError?.id === activeTemplateId ? 'alert' : 'status'} className="m-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              {templateFileError?.id === activeTemplateId ? <>
                <p>{templateFileError.message}</p>
                <button type="button" className={buttonVariants({ className: 'mt-2' })} onClick={() => setTemplateFileLoadAttempt(attempt => attempt + 1)}>Повторить загрузку файла</button>
                <button type="button" className={buttonVariants({ className: 'ml-2 mt-2' })} onClick={() => setTemplateLoadAttempt(attempt => attempt + 1)}>Обновить список шаблонов</button>
              </> : 'Загружаем выбранный файл шаблона. Сведения и параметры уже доступны.'}
            </div> : null}
            {(storageWarnings[activeTemplateId] || activeUpload?.storageWarning) && !missingUpload ? <div role="status" className="m-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <p>{storageWarnings[activeTemplateId] || activeUpload?.storageWarning}</p>
              <button type="button" disabled={isCleaningFiles || !can('templates.delete')} className={buttonVariants({ className: 'mt-2' })} onClick={async () => {
                if (!can('templates.delete')) return
                setIsCleaningFiles(true)
                try {
                  await cleanupDocumentTemplateFiles(activeTemplateId)
                  setStorageWarnings(current => ({ ...current, [activeTemplateId]: undefined }))
                  setUploads(current => current[activeTemplateId] ? { ...current, [activeTemplateId]: { ...current[activeTemplateId]!, storageWarning: undefined } } : current)
                } catch (error) { setStorageWarnings(current => ({ ...current, [activeTemplateId]: error instanceof Error ? error.message : 'Не удалось очистить файлы.' })) }
                finally { setIsCleaningFiles(false) }
              }}>{isCleaningFiles ? 'Очищаю…' : 'Повторить очистку файлов'}</button>
            </div> : null}
            {(activeUpload && isGeneratedDocumentType(activeTemplateId)) ||
            isLayeredControlDocumentType(activeTemplateId) ||
            isSystemDocumentTemplateId(activeTemplateId) ? (
              <div className="flex flex-col gap-3 border-b border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-slate-600">
                    <Hash className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Нумерация документов</div>
                    <p className="mt-0.5 text-xs leading-5 text-slate-500">
                      {supportsDocumentNumberStages(activeTemplateId) ? <span className="mb-1 flex flex-wrap gap-2">
                        <span className="rounded-md border border-sky-100 bg-sky-50 px-2 py-0.5 text-sky-800">Основной: <strong>{nextDocumentNumber ?? '…'}</strong></span>
                        <span className="rounded-md border border-amber-100 bg-amber-50 px-2 py-0.5 text-amber-800">До ТО: <strong>{beforeHeatTreatmentNumber ?? '…'}</strong></span>
                      </span> : <>Следующий новый {isLnkConclusionTemplateId(activeTemplateId) ? 'документ этой формы' : 'документ'} получит номер{' '}
                      <span className="font-semibold text-slate-800">{nextDocumentNumber ?? '…'}</span>.</>}
                      {isSystemDocumentTemplateId(activeTemplateId)
                        ? ' Пользовательское имя и изменение состава существующего документа счетчик не расходуют. При приведении пользовательского имени к системному выделяется следующий номер.'
                        : activeTemplateId === 'weldingJournal' ? ' Номер сохраняется за линией, в том числе пока у неё нет подходящих стыков.'
                        : ' Повторное формирование существующего документа сохраняет его номер.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(event) => {
                    if (!supportsDocumentNumberStages(activeTemplateId)) { void handleDocumentSequenceReset(); return }
                    const rect = event.currentTarget.getBoundingClientRect()
                    setSequenceMenu({ x: rect.left, y: rect.bottom + 4, anchorElement: event.currentTarget, heading: 'Какой счётчик обнулить?', items: (['main', 'beforeHeatTreatment'] as const).map(stage => ({
                      id: stage, label: stage === 'main' ? 'Основной этап' : 'До ТО', icon: Hash,
                      description: `Следующий номер: ${(stage === 'main' ? nextDocumentNumber : beforeHeatTreatmentNumber) ?? '…'}`,
                      onSelect: () => { setSequenceMenu(null); void handleDocumentSequenceReset(stage) },
                    })) })
                  }}
                  aria-haspopup={supportsDocumentNumberStages(activeTemplateId) ? 'menu' : undefined}
                  aria-expanded={supportsDocumentNumberStages(activeTemplateId) ? Boolean(sequenceMenu) : undefined}
                  disabled={!can('numbering.edit') || isResettingDocumentNumber || nextDocumentNumber === null}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Hash className="h-4 w-4" />
                  {isResettingDocumentNumber ? 'Обнуляю...' : 'Обнулить счетчик'}
                  {supportsDocumentNumberStages(activeTemplateId) ? <ChevronDown className="h-4 w-4" /> : null}
                </button>
              </div>
            ) : null}
            {isManualGeneratedDocumentType(activeTemplateId) ? (
              <WeldingJournalTemplateOptionsPanel
                showSplitMode={activeTemplateId !== 'weldingJournal'}
                disabled={!activeUpload || !can('templates.edit') || savingOptions}
                documentLabel={activeTemplate.label}
                options={documentOptions}
                onChange={handleDocumentOptionChange}
              />
            ) : null}



            {missingUpload ? <div role="status" className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <p className="flex items-center gap-2 font-semibold"><AlertTriangle aria-hidden="true" className="h-4 w-4 shrink-0" />Файл шаблона отсутствует</p>
              <p>Запись «{missingUpload.fileName}» и настройки конструктора сохранены. Загрузите файл повторно через «Восстановить файл шаблона»: назначения ячеек, повторяемые строки и параметры документа сохранятся.</p>
              <p className="text-xs leading-5 text-amber-800">Назначений ячеек: {missingUpload.constructorConfig?.bindings.length ?? 0}. До восстановления открыть конструктор и скачать файл нельзя. Если шаблон изменился в другом окне, восстановление остановится без перезаписи.</p>
            </div> : activeUpload ? (
              <TemplateUploadPreview upload={activeUpload} />
            ) : (
              <EmptyTemplateState />
            )}
            {isManualGeneratedDocumentType(activeTemplateId) ? <div className="px-4 pb-4"><SettingsDraftActions label="Сохранить параметры документа" draft={{
              dirty: !!activeOptionDraft, stale: optionsStale, busy: savingOptions, message: optionMessage,
              save: saveOptions, reset: () => { clearOptionDraft(activeTemplateId); setOptionMessage('') },
            }} /></div> : null}
          </div>
        </div>
      </div>
      {activeGroup === 'custom' ? <SettingsDraftActions draft={nameEditor} canSave={can('templates.edit')} label="Сохранить названия документов" /> : null}
      </DocumentTemplateLoadBoundary>
      {builderRequested && !builderTemplate && !isLoadingTemplates && !needsTemplateFile ? <p role="alert">Конструктор этого шаблона недоступен. <button type="button" onClick={closeBuilder}>Закрыть</button></p> : null}
      {builderTemplate ? (
        <DocumentTemplateBuilder
          key={builderTemplate.id}
          template={builderTemplate}
          onClose={closeBuilder}
          onSave={async (config: DocumentTemplateConstructorConfig) => {
            return runProtectedSettingsChange(async () => {
              const savedTemplate = await updateDocumentTemplateConstructor(
                builderTemplate.id,
                config,
                String(builderTemplate.version ?? ''),
              )
              if (!savedTemplate) throw new Error('Шаблон больше не найден.')
              setUploads((currentUploads) => ({
                ...currentUploads,
                [savedTemplate.id]: savedTemplate,
              }))
            })
          }}
        />
      ) : null}
      {pendingTemplateReplacement ? (
        <DocumentTemplateReplacementDialog
          replacement={pendingTemplateReplacement}
          isSaving={isUploadingTemplate}
          onClose={() => setPendingTemplateReplacement(null)}
          onApply={(constructorConfig) => void savePendingTemplateReplacement(constructorConfig)}
          onReset={() => void handleResetConstructorAndReplace()}
        />
      ) : null}
    </div>
  )
}

function DocumentTemplateReplacementDialog({
  replacement,
  isSaving,
  onClose,
  onApply,
  onReset,
}: {
  replacement: PendingDocumentTemplateReplacement
  isSaving: boolean
  onClose: () => void
  onApply: (constructorConfig: DocumentTemplateConstructorConfig) => void
  onReset: () => void
}) {
  const [sheetName, setSheetName] = useState(
    replacement.analysis.targetSheetName
      ?? replacement.analysis.candidateSheetNames[0]
      ?? '',
  )
  const [rowOffset, setRowOffset] = useState(replacement.analysis.rowOffset)
  const [columnOffset, setColumnOffset] = useState(replacement.analysis.columnOffset)
  const [analysis, setAnalysis] = useState(replacement.analysis)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [mappingDirty, setMappingDirty] = useState(false)



  const checkMapping = async () => {
    setIsAnalyzing(true)
    try {
      const nextAnalysis = await analyzeDocumentTemplateReplacement(
        replacement.currentTemplate,
        replacement.parsedTemplate,
        {
          sheetName,
          rowOffset,
          columnOffset,
        },
      )
      setAnalysis(nextAnalysis)
      setMappingDirty(false)
    } finally {
      setIsAnalyzing(false)
    }
  }

  const canApply =
    !isSaving
    && !isAnalyzing
    && !mappingDirty
    && analysis.status !== 'incompatible'
    && Boolean(analysis.constructorConfig)

  return (
    <LargeDialogShell onEscape={onClose} escapeDisabled={isSaving}
      maxWidthClassName="max-w-[820px]"
      maxHeightClassName="max-h-[90vh]"
      overlayClassName="z-[150] bg-slate-950/35"
      panelRadiusClassName="rounded-lg"
      panelClassName="overflow-hidden"
    >
      <DialogHeader
        title={`Проверить перенос конструктора «${replacement.templateLabel}»`}
        subtitle={`${replacement.currentTemplate.fileName} → ${replacement.parsedTemplate.fileName}`}
        onClose={() => {
          if (!isSaving) onClose()
        }}
      />

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-950">
          Новый Excel пока не активен. Система обнаружила структурные отличия и не будет удалять старый шаблон,
          пока перенос не пройдет проверку или вы явно не выберете сброс конструктора.
        </div>

        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_150px_150px_auto] sm:items-end">
          <label className="space-y-1.5">
            <span className="block text-xs font-semibold uppercase text-slate-500">Лист нового Excel</span>
            <Select
              value={sheetName}
              onChange={(event) => {
                setSheetName(event.target.value)
                setMappingDirty(true)
              }}
              className="h-10 w-full rounded-md border-slate-200 bg-white py-1 pl-3 pr-8 text-sm text-slate-800"
            >
              {analysis.candidateSheetNames.map((candidateSheetName) => (
                <option key={candidateSheetName} value={candidateSheetName}>{candidateSheetName}</option>
              ))}
            </Select>
          </label>
          <label className="space-y-1.5">
            <span className="block text-xs font-semibold uppercase text-slate-500">Сдвиг строк</span>
            <input
              type="number"
              value={rowOffset}
              onChange={(event) => {
                setRowOffset(Number(event.target.value) || 0)
                setMappingDirty(true)
              }}
              className="h-10 w-full rounded-md border-slate-200 bg-white px-3 text-sm text-slate-800"
            />
          </label>
          <label className="space-y-1.5">
            <span className="block text-xs font-semibold uppercase text-slate-500">Сдвиг столбцов</span>
            <input
              type="number"
              value={columnOffset}
              onChange={(event) => {
                setColumnOffset(Number(event.target.value) || 0)
                setMappingDirty(true)
              }}
              className="h-10 w-full rounded-md border-slate-200 bg-white px-3 text-sm text-slate-800"
            />
          </label>
          <button
            type="button"
            disabled={isAnalyzing || isSaving || !sheetName}
            onClick={() => void checkMapping()}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 text-sm font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${isAnalyzing ? 'animate-spin' : ''}`} />
            Проверить
          </button>
        </div>

        <div className={`rounded-md border px-4 py-3 ${
          analysis.status === 'incompatible' || mappingDirty
            ? 'border-rose-200 bg-rose-50'
            : 'border-emerald-200 bg-emerald-50'
        }`}>
          <div className={`text-sm font-semibold ${
            analysis.status === 'incompatible' || mappingDirty
              ? 'text-rose-900'
              : 'text-emerald-900'
          }`}>
            {mappingDirty
              ? 'Параметры изменены. Нажмите «Проверить».'
              : analysis.status === 'incompatible'
                ? `Перенесено назначений: ${analysis.retainedBindingCount} из ${analysis.bindingCount}`
                : `Все назначения сохранены: ${analysis.retainedBindingCount} из ${analysis.bindingCount}`}
          </div>
          {!mappingDirty && analysis.issues.length > 0 ? (
            <ul className="mt-2 space-y-1.5 text-sm leading-5 text-rose-700">
              {analysis.issues.map((issue) => (
                <li key={`${issue.code}:${issue.message}`}>• {issue.message}</li>
              ))}
            </ul>
          ) : null}
          {!mappingDirty && analysis.status !== 'incompatible' ? (
            <p className="mt-1 text-sm leading-5 text-emerald-700">
              Лист, назначения ячеек, повторяемый блок и объединения совместимы.
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col-reverse gap-3 border-t border-slate-100 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          disabled={isSaving}
          onClick={onReset}
          className="inline-flex items-center justify-center rounded-md border border-rose-200 bg-white px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
        >
          Заменить без настроек
        </button>
        <div className="flex justify-end gap-3">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="rounded-md border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={!canApply}
            onClick={() => {
              if (analysis.constructorConfig) onApply(analysis.constructorConfig)
            }}
            className={buttonVariants()}
          >
            {isSaving ? 'Сохраняю...' : 'Перенести и заменить'}
          </button>
        </div>
      </div>
    </LargeDialogShell>
  )
}

function formatTemplateOffset(value: number) {
  if (value > 0) return `+${value}`
  return String(value)
}

function WeldingJournalTemplateOptionsPanel({
  showSplitMode,
  disabled,
  documentLabel,
  options,
  onChange,
}: {
  disabled: boolean
  documentLabel: string
  showSplitMode: boolean
  options: WeldingJournalTemplateOptions
  onChange: (
    optionKey: keyof WeldingJournalTemplateOptions,
    value: WeldingJournalTemplateOptions[keyof WeldingJournalTemplateOptions],
  ) => void
}) {
  return (
    <div className="border-b border-slate-100 px-4 py-4">
      <div className="text-sm font-semibold text-slate-900">Правила формирования: {documentLabel}</div>
      <p className="mt-1 text-sm text-slate-500">
        Эти правила применяются только к документам типа «{documentLabel}».
      </p>
      <div className="mt-3 grid gap-2 md:grid-cols-3">
        <TemplateOptionCheckbox
          checked={options.officialOnly}
          disabled={disabled}
          label="Учет официальных стыков"
          description="В документ попадут только стыки, у которых официальность не равна «неофициальный»."
          onChange={(checked) => onChange('officialOnly', checked)}
        />
        <TemplateOptionCheckbox
          checked={options.goodOnly}
          disabled={disabled}
          label="Учет только годных стыков"
          description="В документ попадут только стыки с итоговым статусом «годен»."
          onChange={(checked) => onChange('goodOnly', checked)}
        />
        <TemplateOptionCheckbox
          checked={options.actualOnly}
          disabled={disabled}
          label="Учет только актуальных стыков"
          description="Будут исключены строки со значением «не актуален» в поле «Актуальность по ИЗМу». Пустое значение считается актуальным."
          onChange={(checked) => onChange('actualOnly', checked)}
        />
      </div>
      {showSplitMode ? <div className={`mt-3 flex flex-col gap-3 rounded-md border px-3 py-3 sm:flex-row sm:items-center sm:justify-between ${
        disabled ? 'border-slate-200 bg-slate-50' : 'border-sky-100 bg-sky-50/50'
      }`}>
        <div className="min-w-0">
          <div className="text-sm font-semibold text-slate-900">Разделение формирования</div>
          <p className="mt-0.5 text-xs leading-5 text-slate-500">
            Определяет, сколько отдельных документов «{documentLabel}» будет создано из выбранных стыков.
          </p>
        </div>
        <label className="flex shrink-0 items-center gap-2 text-sm text-slate-600">
          <span>Разделять по</span>
          <Select
            value={options.splitMode}
            disabled={disabled}
            onChange={(event) => onChange('splitMode', event.target.value as WeldingJournalTemplateOptions['splitMode'])}
            className="w-auto h-9 min-w-36 rounded-md border-slate-200 bg-white py-1 pl-3 pr-8 text-sm font-medium text-slate-800 disabled:bg-slate-100 disabled:text-slate-400"
          >
            {WELDING_JOURNAL_DOCUMENT_SPLIT_MODES.map((mode) => (
              <option key={mode.value} value={mode.value}>{mode.label}</option>
            ))}
          </Select>
        </label>
      </div> : null}
      {disabled ? <div className="mt-2 text-xs text-slate-500">Загрузите шаблон, чтобы сохранить эти настройки.</div> : null}
    </div>
  )
}

function TemplateOptionCheckbox({
  checked,
  disabled,
  label,
  description,
  onChange,
}: {
  checked: boolean
  disabled: boolean
  label: string
  description: string
  onChange: (checked: boolean) => void
}) {
  return (
    <label
      className={`flex items-start gap-3 rounded-md border px-3 py-3 ${
        disabled ? 'border-slate-200 bg-slate-50 text-slate-400' : 'cursor-pointer border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      <Checkbox
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1"
      />
      <span>
        <span className="block text-sm font-semibold text-slate-900">{label}</span>
        <span className="mt-1 block text-xs leading-5 text-slate-500">{description}</span>
      </span>
    </label>
  )
}

function TemplateHintLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p>
      <span className="font-medium text-slate-700">{label}:</span> <span className="inline-flex flex-wrap gap-1.5 align-middle">{children}</span>
    </p>
  )
}

function getTemplateMimeType(fileType: string) {
  if (fileType === 'xls') return 'application/vnd.ms-excel'
  return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
}

function EmptyTemplateState() {
  return (
    <div className="p-4">
      <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-4 text-sm leading-6 text-slate-600">
        Шаблон пока не загружен. Подготовьте чистый Excel с нужным оформлением. После загрузки откройте конструктор и укажите, какие
        данные должны попадать в нужные ячейки.
      </div>
    </div>
  )
}

function TemplateUploadPreview({ upload }: { upload: Omit<StoredDocumentTemplate, 'fileData'> }) {
  return (
    <div className="space-y-4 p-4">
      <div className="grid gap-3 md:grid-cols-3">
        <TemplateMetaCard label="Файл" value={upload.fileName} detail={`${upload.fileType.toUpperCase()} · ${formatFileSize(upload.fileSize)}`} />
        <TemplateMetaCard
          label="Листы"
          value={String(upload.sheetNames?.length || 1)}
          detail={upload.sheetNames?.join(', ') || 'основной лист'}
        />
        <TemplateMetaCard
          label="Загружен"
          value={formatStoredTemplateDate(upload.uploadedAt)}
          detail="общий шаблон для всех пользователей"
        />
      </div>

      <div
        className={`rounded-md border px-4 py-3 ${
          upload.constructorConfig?.bindings.length
            ? 'border-emerald-200 bg-emerald-50'
            : 'border-amber-200 bg-amber-50'
        }`}
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          {upload.constructorConfig?.bindings.length ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-amber-700" />
          )}
          {upload.constructorConfig?.bindings.length ? 'Конструктор настроен' : 'Нужно настроить заполнение'}
        </div>
        <p className="mt-1 text-xs leading-5 text-slate-600">
          {upload.constructorConfig?.bindings.length
            ? `Лист «${upload.constructorConfig.sheetName}» · назначено ячеек: ${upload.constructorConfig.bindings.length}${
                upload.constructorConfig.repeatRow
                  ? ` · повторяемый блок: ${upload.constructorConfig.repeatRow}${
                      upload.constructorConfig.repeatRowEnd &&
                      upload.constructorConfig.repeatRowEnd !== upload.constructorConfig.repeatRow
                        ? `–${upload.constructorConfig.repeatRowEnd}`
                        : ''
                    }`
                  : ''
              }.`
            : 'Откройте конструктор, выберите повторяемый блок строк и назначьте ячейкам данные системы.'}
        </p>
      </div>
    </div>
  )
}

function TemplateMetaCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-1 truncate text-sm font-semibold text-slate-900" {...overflowTitle(value)}>
        {value}
      </div>
      <div className="mt-1 text-xs text-slate-500">{detail}</div>
    </div>
  )
}

function formatStoredTemplateDate(value: string) {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString('ru-RU')
}

const REQUEST_NAMING_CARD_GROUPS: Array<{
  id: string
  title: string
  description: string
  cards: Array<{
    id: RequestConclusionNamingKind
    title: string
    description: string
    placeholder: string
  }>
}> = [
  {
    id: 'lnk',
    title: 'ЛНК',
    description: 'Имена заявок на контроль и заключений лаборатории неразрушающего контроля.',
    cards: [
      {
        id: 'lnkRequest',
        title: 'Заявки ЛНК',
        description: 'Имя новой заявки ЛНК при создании из раздела ЛНК.',
        placeholder: REQUEST_CONCLUSION_DEFAULT_SETTINGS.lnkRequest.systemPattern,
      },
      {
        id: 'lnkConclusion',
        title: 'Заключения ЛНК',
        description: 'Имя заключения ЛНК при внесении результата контроля.',
        placeholder: REQUEST_CONCLUSION_DEFAULT_SETTINGS.lnkConclusion.systemPattern,
      },
    ],
  },
  {
    id: 'psto',
    title: 'ПСТО',
    description: 'Имена заявок на термообработку и итоговых диаграмм или заключений.',
    cards: [
      {
        id: 'pstoRequest',
        title: 'Заявки ПСТО',
        description: 'Имя новой заявки ПСТО при создании из раздела термообработки.',
        placeholder: REQUEST_CONCLUSION_DEFAULT_SETTINGS.pstoRequest.systemPattern,
      },
      {
        id: 'pstoConclusion',
        title: 'Заключения ПСТО',
        description: 'Имя диаграммы/заключения ПСТО при внесении результата.',
        placeholder: REQUEST_CONCLUSION_DEFAULT_SETTINGS.pstoConclusion.systemPattern,
      },
    ],
  },
  {
    id: 'tvmt',
    title: 'ТВМТ',
    description: 'Имена заявок и заключений твердометрии в цикле термообработки.',
    cards: [
      {
        id: 'tvmtRequest',
        title: 'Заявки ТВМТ',
        description: 'Имя новой заявки ТВМТ из раздела термообработки.',
        placeholder: REQUEST_CONCLUSION_DEFAULT_SETTINGS.tvmtRequest.systemPattern,
      },
      {
        id: 'tvmtConclusion',
        title: 'Заключения ТВМТ',
        description: 'Имя заключения при внесении результата ТВМТ.',
        placeholder: REQUEST_CONCLUSION_DEFAULT_SETTINGS.tvmtConclusion.systemPattern,
      },
    ],
  },
]

type RequestNamingPatternDraftPart = RequestNamingPatternPart & { id: string }

let requestNamingPatternPartCounter = 0

function createRequestNamingPatternDraftParts(pattern: string): RequestNamingPatternDraftPart[] {
  return parseRequestNamingPattern(pattern).map((part) => ({
    ...part,
    id: `request-name-part-${requestNamingPatternPartCounter += 1}`,
  }))
}

function requestPatternsSignature(value: Record<RequestConclusionNamingKind, RequestNamingPatternDraftPart[]>) {
  return JSON.stringify(REQUEST_CONCLUSION_NAMING_KINDS.map(kind => value[kind].map(({ id: _id, ...part }) => part)))
}

function RequestConclusionSettingsPanel({
  runProtectedSettingsChange,
  onDirtyChange,
}: {
  runProtectedSettingsChange: ProtectedSettingsChange
  onDirtyChange: (dirty: boolean) => void
}) {
  const settings = useRequestConclusionSettings()
  const savedParts = useMemo(() => Object.fromEntries(REQUEST_CONCLUSION_NAMING_KINDS.map(kind => [kind, createRequestNamingPatternDraftParts(settings[kind].systemPattern)])) as Record<RequestConclusionNamingKind, RequestNamingPatternDraftPart[]>, [settings])
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const editor = useSettingsDraft('requests.patterns', savedParts, runProtectedSettingsChange, async value => {
    const next = { ...settingsRef.current }
    for (const kind of REQUEST_CONCLUSION_NAMING_KINDS) {
      if (!value[kind].some(part => part.type === 'field' && part.field === 'number')) throw new Error('Добавьте поле «Порядковый номер» во все правила имён.')
      next[kind] = { ...next[kind], systemPattern: serializeRequestNamingPattern(value[kind]) }
    }
    await saveRequestConclusionSettings(next)
  }, requestPatternsSignature)
  useEffect(() => { onDirtyChange(editor.dirty); return () => onDirtyChange(false) }, [editor.dirty, onDirtyChange])
  const resetSettings = () => editor.change(Object.fromEntries(REQUEST_CONCLUSION_NAMING_KINDS.map(kind => [kind, createRequestNamingPatternDraftParts(REQUEST_CONCLUSION_DEFAULT_SETTINGS[kind].systemPattern)])) as typeof savedParts)

  return (
    <fieldset disabled={editor.busy} className="min-w-0 space-y-6">
      <div className="rounded-md border border-slate-300 bg-slate-100/80 p-4 shadow-sm shadow-slate-200/60">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Inbox className="h-5 w-5 text-slate-500" />
              <h3 className="text-base font-semibold text-slate-900">Заявки и заключения</h3>
            </div>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
              Настройте правила системных имён, отдельно для основного этапа и НК до ТО. Новые правила применяются
              только к следующим документам; существующая история не изменяется автоматически.
            </p>
          </div>
          <button
            type="button"
            className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
            onClick={resetSettings}
          >
            Вернуть стандартные правила
          </button>
        </div>
      </div>

      <p className="rounded-md border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">Разделение выбирается в верхней панели при создании документа. Последний успешно применённый вариант запоминается для всех пользователей. Существующие документы можно разделить или переименовать в разделе «Документы»; сброс правил имён не меняет запомненное разделение.</p>

      <section aria-labelledby="request-naming-settings-title" className="space-y-6">
        <div className="border-b border-slate-300 pb-3">
          <h4 id="request-naming-settings-title" className="text-sm font-semibold text-slate-900">
            Имена системных документов
          </h4>
          <p className="mt-1 max-w-4xl text-xs leading-5 text-slate-500">
            Для нового документа открывается «Системное». В самой модалке можно выбрать пользовательское имя.
          </p>
        </div>

        {REQUEST_NAMING_CARD_GROUPS.map((group) => (
          <div key={group.id}>
            <div className="mb-3 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
              <h5 className="text-sm font-semibold text-slate-800">{group.title}</h5>
              <p className="text-xs leading-5 text-slate-500 sm:text-right">{group.description}</p>
            </div>
            <div className="grid gap-5 xl:grid-cols-2">
              {group.cards.map((card) => {
                const staged = card.id === 'lnkRequest' || card.id === 'lnkConclusion'
                const kinds: RequestConclusionNamingKind[] = staged ? [card.id, card.id === 'lnkRequest' ? 'lnkRequestBeforeHeatTreatment' : 'lnkConclusionBeforeHeatTreatment'] : [card.id]
                return <div key={card.id} className="rounded-md border border-slate-300 bg-white p-4 shadow-sm shadow-slate-200/60">
                  <h4 className="text-sm font-semibold text-slate-900">{card.title}</h4>
                  <p className="mt-1 text-sm leading-5 text-slate-500">{card.description}</p>
                  {kinds.map((kind, index) => <RequestNamingSettingsCard key={kind} kind={kind}
                    title={staged ? index === 0 ? 'Основной этап' : 'До ТО' : 'Правило системного имени'}
                    placeholder={REQUEST_CONCLUSION_DEFAULT_SETTINGS[kind].systemPattern}
                    parts={editor.value[kind]}
                    setParts={next => editor.change(current => ({ ...current, [kind]: typeof next === 'function' ? next(current[kind]) : next }))} />)}
                </div>
              })}
            </div>
          </div>
        ))}
      </section>

      <SettingsDraftActions draft={editor} label="Сохранить правила имён" />
    </fieldset>
  )
}

function RequestNamingSettingsCard({
  kind,
  title,
  placeholder,
  parts,
  setParts,
}: {
  kind: RequestConclusionNamingKind
  title: string
  placeholder: string
  parts: RequestNamingPatternDraftPart[]
  setParts: (next: RequestNamingPatternDraftPart[] | ((current: RequestNamingPatternDraftPart[]) => RequestNamingPatternDraftPart[])) => void
}) {
  const { params, update } = useWorkspaceNavigation()
  const type = params.get('type')
  const focused = type && (params.get('stage') === 'beforeHeatTreatment' ? type + 'BeforeHeatTreatment' : type)
  const others = params.get('openPatterns')?.split(',') ?? []
  const open = REQUEST_CONCLUSION_NAMING_KINDS.filter(item => item === focused || others.includes(item))
  const isPatternExpanded = open.includes(kind)
  const patternRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (focused === kind) patternRef.current?.scrollIntoView?.({ block: 'nearest' }) }, [focused, kind])

  function togglePattern() {
    const next = isPatternExpanded ? open.filter(item => item !== kind) : [...open, kind]
    const selected = !isPatternExpanded ? kind : next.find(item => item === focused) ?? next.at(-1)
    const otherOpen = next.filter(item => item !== selected)
    update({
      tab: 'requests', type: selected?.replace(/BeforeHeatTreatment$/, '') ?? null,
      stage: selected ? selected.endsWith('BeforeHeatTreatment') ? 'beforeHeatTreatment' : 'primary' : null,
      openPatterns: otherOpen.length ? otherOpen.join(',') : null,
    })
  }
  const supportsMethodField = kind === 'lnkConclusion' || kind === 'lnkConclusionBeforeHeatTreatment' || kind === 'tvmtConclusion'
  const availableFields = REQUEST_NAMING_PATTERN_FIELDS.filter(
    (field) => field.id !== 'method' || supportsMethodField,
  )
  const patternDraft = serializeRequestNamingPattern(parts)
  const hasPattern = patternDraft.trim().length > 0
  const hasNumberField = parts.some((part) => part.type === 'field' && part.field === 'number')
  const preview = buildSystemNameFromPattern(
    hasPattern ? patternDraft : placeholder,
    {
      date: new Date(),
      methodCode: kind === 'lnkConclusion' || kind === 'lnkConclusionBeforeHeatTreatment' ? 'РК' : kind === 'tvmtConclusion' ? 'ТВМТ' : undefined,
      projectTitle: 'Риформинг',
      subtitleCode: '400',
      line: 'LIN-001',
    },
    [],
  )

  function addPart(type: RequestNamingPatternPart['type']) {
    setParts((current) => [
      ...current,
      type === 'field'
        ? {
            id: `request-name-part-${requestNamingPatternPartCounter += 1}`,
            type: 'field',
            field: availableFields[0]?.id ?? 'date',
          }
        : {
            id: `request-name-part-${requestNamingPatternPartCounter += 1}`,
            type: 'text',
            value: '',
          },
    ])
  }

  function updatePart(id: string, patch: Partial<RequestNamingPatternPart>) {
    setParts((current) => current.map((part) => (part.id === id ? { ...part, ...patch } as RequestNamingPatternDraftPart : part)))
  }

  function movePart(index: number, direction: -1 | 1) {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= parts.length) return
    setParts((current) => {
      const next = [...current]
      const [part] = next.splice(index, 1)
      next.splice(targetIndex, 0, part)
      return next
    })
  }

  return (
    <div>
      <div className="mt-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</div>
        <div className="mt-2 flex items-center justify-between gap-3 rounded-md border border-sky-200 bg-sky-50 px-3 py-2.5">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-sky-700">Пример имени</div>
            <div className="mt-1 break-words text-sm font-semibold text-slate-900">{preview}</div>
          </div>
          <button
            type="button"
            ref={patternRef} onClick={togglePattern}
            aria-expanded={isPatternExpanded}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-sky-200 bg-white px-2.5 text-xs font-semibold text-sky-700 shadow-sm hover:bg-sky-100"
          >
            {isPatternExpanded ? 'Свернуть' : 'Раскрыть'}
            <ChevronDown className={`h-4 w-4 transition-transform ${isPatternExpanded ? 'rotate-180' : ''}`} />
          </button>
        </div>

        {isPatternExpanded ? (
          <>
            <div className="mt-3 overflow-hidden rounded-md border border-slate-200">
              <div className="grid grid-cols-[2rem_6rem_minmax(0,1fr)_5rem] items-center gap-2 bg-slate-50 px-2 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                <span>№</span>
                <span>Тип</span>
                <span>Содержимое</span>
                <span className="text-center">Порядок</span>
              </div>
              {parts.length ? (
                parts.map((part, index) => (
                  <div
                    key={part.id}
                    className="grid grid-cols-[2rem_6rem_minmax(0,1fr)_5rem] items-center gap-2 border-t border-slate-200 bg-white px-2 py-2"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded bg-slate-100 text-xs font-semibold text-slate-500">
                      {index + 1}
                    </span>
                  <Select
                    value={part.type}
                    onChange={(event) => {
                      const nextType = event.target.value as RequestNamingPatternPart['type']
                      updatePart(
                        part.id,
                        nextType === 'field'
                          ? { type: 'field', field: availableFields[0]?.id ?? 'date' }
                          : { type: 'text', value: '' },
                      )
                    }}
                    className="w-auto h-9 min-w-0 rounded-md border border-slate-300 bg-white pl-2 pr-8 text-xs text-slate-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-100"
                    aria-label={`Тип части ${index + 1}`}
                  >
                    <option value="field">Поле</option>
                    <option value="text">Текст</option>
                  </Select>

                    {part.type === 'field' ? (
                      <Select
                        value={part.field}
                        onChange={(event) => updatePart(part.id, { field: event.target.value as RequestNamingPatternField })}
                        className="w-auto h-9 min-w-0 rounded-md border border-slate-300 bg-white pl-2 pr-8 text-sm text-slate-700 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-100"
                        aria-label={`Поле части ${index + 1}`}
                      >
                        {availableFields.map((field) => (
                          <option key={field.id} value={field.id}>
                            {field.label}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <input
                        type="text"
                        value={part.value}
                        onChange={(event) => updatePart(part.id, { value: event.target.value })}
                        placeholder="Постоянный текст"
                        className="h-9 min-w-0 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-700 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-100"
                        aria-label={`Текст части ${index + 1}`}
                      />
                    )}

                    <div className="flex items-center justify-end gap-0.5">
                      <button
                        type="button"
                        title="Поднять"
                        aria-label={`Поднять часть ${index + 1}`}
                        disabled={index === 0}
                        onClick={() => movePart(index, -1)}
                        className="inline-flex h-8 w-7 items-center justify-center rounded text-slate-500 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-200"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Опустить"
                        aria-label={`Опустить часть ${index + 1}`}
                        disabled={index === parts.length - 1}
                        onClick={() => movePart(index, 1)}
                        className="inline-flex h-8 w-7 items-center justify-center rounded text-slate-500 hover:bg-slate-100 disabled:cursor-not-allowed disabled:text-slate-200"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        title="Удалить"
                        aria-label={`Удалить часть ${index + 1}`}
                        onClick={() => setParts((current) => current.filter((item) => item.id !== part.id))}
                        className="inline-flex h-8 w-7 items-center justify-center rounded text-rose-500 hover:bg-rose-50 hover:text-rose-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="border-t border-slate-200 px-3 py-4 text-center text-xs text-slate-500">
                  Добавьте поле или постоянный текст.
                </div>
              )}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => addPart('field')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-sky-200 bg-white px-3 text-xs font-semibold text-sky-700 hover:bg-sky-50"
                >
                  <Plus className="h-4 w-4" />
                  Добавить поле
                </button>
                <button
                  type="button"
                  onClick={() => addPart('text')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                >
                  <Plus className="h-4 w-4" />
                  Добавить текст
                </button>
              </div>

            </div>
            {!hasNumberField ? (
              <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
                Добавьте поле «Порядковый номер». Без него системные заявки и заключения нельзя создавать:
                после обнуления счётчика документы могли бы получить одинаковые имена.
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  )
}

function DispatcherSettingsPanel({
  runProtectedSettingsChange,
  focusTargetId,
  backgroundOnly = false,
  onNavigate,
}: {
  runProtectedSettingsChange: ProtectedSettingsChange
  focusTargetId: string | null
  backgroundOnly?: boolean
  onNavigate: (target: string) => void
}) {
  const savedSettings = useDispatcherSettings()
  const savedReminders = useDispatcherReminderSettings()
  const savedBackground = useDispatcherBackgroundSettings()
  const draft = useSettingsDraft(backgroundOnly ? null : 'rules.tasks.switches', savedSettings, runProtectedSettingsChange,
    value => persistSettingsDraft(PROJECT_SETTING_KEYS.dispatcher, value, saveDispatcherSettings))
  const reminderDraft = useSettingsDraft(backgroundOnly ? null : 'rules.tasks.reminders',
    Object.fromEntries(Object.entries(savedReminders).map(([key, value]) => [key, String(value)])) as Record<DispatcherReminderSettingId, string>,
    runProtectedSettingsChange, async values => {
      const entries = Object.entries(values).map(([key, value]) => [key, Number(value)] as const)
      if (entries.some(([, value]) => !Number.isInteger(value) || value < MIN_DISPATCHER_REMINDER_DAYS)) throw new Error(`Срок напоминания должен быть целым числом, не меньше ${MIN_DISPATCHER_REMINDER_DAYS} дней.`)
      await persistSettingsDraft(PROJECT_SETTING_KEYS.dispatcherReminders, Object.fromEntries(entries) as DispatcherReminderSettings, saveDispatcherReminderSettings)
    })
  const backgroundDraft = useSettingsDraft(backgroundOnly ? 'rules.parameters.background' : null, savedBackground, runProtectedSettingsChange, value => saveDispatcherBackgroundSettings(value))
  const settings = draft.value, reminderSettings = reminderDraft.value, backgroundSettings = backgroundDraft.value
  const disabledCount = OPTIONAL_DISPATCHER_SETTING_IDS.filter(id => !settings[id]).length
  const totalCount = OPTIONAL_DISPATCHER_SETTING_IDS.length
  const queryClient = useQueryClient()
  const backgroundStatusQuery = useQuery({
    queryKey: DISPATCHER_BACKGROUND_STATUS_QUERY_KEY,
    queryFn: () => getDispatcherBackgroundStatus(),
    enabled: backgroundOnly && DISPATCHER_BACKGROUND_REFRESH_ENABLED && savedBackground.enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const refreshBackgroundMutation = useMutation({
    mutationFn: () => refreshDispatcherBackgroundNow(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: DISPATCHER_BACKGROUND_STATUS_QUERY_KEY }),
        queryClient.invalidateQueries({ queryKey: DISPATCHER_TASK_SNAPSHOT_QUERY_KEY }),
        invalidateWeldPageQueries(queryClient),
      ])
    },
  })
  const updateSetting = (id: DispatcherSettingId, enabled: boolean) => {
    draft.change({ ...settings, [id]: enabled })
  }

  const updateReminderDays = (id: DispatcherReminderSettingId, value: string) => {
    reminderDraft.change({ ...reminderSettings, [id]: value })
  }

  const updateBackgroundSetting = (enabled: boolean) => {
    backgroundDraft.change({ enabled })
  }

  const refreshBackgroundTasks = () => {
    void runProtectedSettingsChange(async () => {
      await refreshBackgroundMutation.mutateAsync()
    })
  }

  return (
    <fieldset disabled={draft.busy || reminderDraft.busy || backgroundDraft.busy} className="min-w-0 space-y-6">
      {!backgroundOnly ? <>
      <div className="px-1 py-1">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">Задачи диспетчера</h3>
            </div>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
              Отключение скрывает выбранный тип ДЗ из диспетчера и панели напоминаний. Системные правила (СП) не отключаются;
              их задачи исчезают автоматически после исправления данных.
            </p>
            <div className="mt-2 text-xs font-semibold text-slate-500">
              Активно: {totalCount - disabledCount} из {totalCount}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 sm:flex-nowrap">
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              onClick={() => draft.change(DEFAULT_DISPATCHER_SETTINGS)}
            >
              Включить все ДЗ
            </button>
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              onClick={() => {
                const nextSettings = Object.fromEntries(Object.keys(DEFAULT_DISPATCHER_SETTINGS).map((id) => [id, false])) as DispatcherSettings
                draft.change(nextSettings)
              }}
            >
              Отключить все ДЗ
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-5">
        {DISPATCHER_SETTING_GROUPS.map((group) => (
          <DispatcherSettingsGroupCard
            key={group.id}
            group={group}
            settings={settings}
            reminderSettings={reminderSettings}
            focusTargetId={focusTargetId}
            onItemChange={updateSetting}
            onReminderDaysChange={updateReminderDays}
            onNavigate={onNavigate}
          />
        ))}
      </div>

      </> : null}
      {backgroundOnly ? <section className="rounded-md border border-sky-200 bg-sky-50/60 p-4 shadow-sm shadow-slate-200/40">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <label className={`flex min-w-0 items-start gap-3 ${DISPATCHER_BACKGROUND_REFRESH_ENABLED ? 'cursor-pointer' : 'cursor-default'}`}>
            <Checkbox
              checked={backgroundSettings.enabled}
              onChange={(event) => updateBackgroundSetting(event.target.checked)}
              disabled={!DISPATCHER_BACKGROUND_REFRESH_ENABLED}
              className="mt-1 disabled:cursor-not-allowed disabled:opacity-50"
            />
            <span>
              <span className="block text-sm font-semibold text-slate-900">Показывать коды выключенных проверок в отчетах</span>
              <span className="mt-1 block max-w-4xl text-xs leading-5 text-slate-600">
                {DISPATCHER_BACKGROUND_REFRESH_ENABLED
                  ? 'Выключенные проверки не появятся в диспетчере, счетчике и подсветке строк. Их коды будут доступны только в системном поле «Задачи диспетчера», чтобы находить и постепенно исправлять такие стыки через фильтр.'
                  : backgroundSettings.enabled
                    ? 'Настройка сохранена включенной, но новые фоновые коды временно не рассчитываются. Ранее рассчитанные коды могут оставаться в системном поле «Задачи диспетчера».'
                    : 'Настройка сохранена выключенной. Фоновые коды выключенных проверок не рассчитываются и не показываются в отчетах.'}
              </span>
            </span>
          </label>
          <button
            type="button"
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-md border border-sky-200 bg-white px-3 py-2 text-sm font-semibold text-sky-800 hover:bg-sky-100 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={refreshBackgroundTasks}
            disabled={
              !DISPATCHER_BACKGROUND_REFRESH_ENABLED ||
              backgroundDraft.dirty ||
              !backgroundSettings.enabled ||
              refreshBackgroundMutation.isPending ||
              backgroundStatusQuery.data?.status === 'running'
            }
          >
            <RefreshCw className={`h-4 w-4 ${refreshBackgroundMutation.isPending ? 'animate-spin' : ''}`} />
            Обновить сейчас
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-sky-100 pt-3 text-xs text-slate-600">
          {DISPATCHER_BACKGROUND_REFRESH_ENABLED ? (
            <>
              <span>Автоматически: ежедневно в 03:00 МСК</span>
              <span>
                Последнее обновление: {backgroundStatusQuery.data?.computedAt
                  ? formatSettingsTimestamp(backgroundStatusQuery.data.computedAt)
                  : 'еще не выполнялось'}
              </span>
              {backgroundSettings.enabled && backgroundStatusQuery.data ? (
                <span>Стыков с фоновыми кодами: {backgroundStatusQuery.data.rowCount}</span>
              ) : null}
            </>
          ) : (
            <span className="font-semibold text-amber-700">
              Фоновое обновление временно приостановлено. Обычный диспетчер продолжает работать.
            </span>
          )}
        </div>
        {backgroundStatusQuery.data?.status === 'failed' ? (
          <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {backgroundStatusQuery.data.lastError || 'Последнее обновление не завершилось.'} Старые рассчитанные коды сохранены;
            повторите обновление позже.
          </div>
        ) : null}
        {refreshBackgroundMutation.isError ? (
          <div className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            Не удалось обновить коды. Проверьте соединение и повторите попытку.
          </div>
        ) : null}
      </section> : null}

      {backgroundOnly ? <SettingsDraftActions draft={backgroundDraft} /> : <><SettingsDraftActions draft={draft} label="Сохранить задачи" /><SettingsDraftActions draft={reminderDraft} label="Сохранить сроки напоминаний" /></>}
    </fieldset>
  )
}

function formatSettingsTimestamp(value: string) {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })
}

function DispatcherSettingsGroupCard({
  group,
  settings,
  reminderSettings,
  focusTargetId,
  onItemChange,
  onReminderDaysChange,
  onNavigate,
}: {
  group: DispatcherSettingGroup
  settings: DispatcherSettings
  reminderSettings: Record<DispatcherReminderSettingId, string>
  focusTargetId: string | null
  onItemChange: (id: DispatcherSettingId, enabled: boolean) => void
  onReminderDaysChange: (id: DispatcherReminderSettingId, value: string) => void
  onNavigate: (target: string) => void
}) {
  const [expandedItemIds, setExpandedItemIds] = useState<Set<DispatcherSettingId>>(() => new Set())

  useEffect(() => {
    const item = group.items.find((item) => focusTargetId === `dispatcher-setting-${item.id}`)
    if (item) {
      setExpandedItemIds(current => new Set([...current, item.id]))
    }
  }, [focusTargetId, group.items])

  const toggleDetails = (id: DispatcherSettingId) => {
    setExpandedItemIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white">
      <div className="divide-y divide-slate-100">
        {group.items.map((item) => {
          const enabled = settings[item.id]
          const expanded = expandedItemIds.has(item.id)
          const help = DISPATCHER_SETTING_HELP[item.id]
          const actionHelp = DISPATCHER_SETTING_ACTION_HELP[item.id]
          const isReminder = isDispatcherReminderSettingId(item.id)
          return (
            <div id={`dispatcher-setting-${item.id}`} key={item.id} className={`scroll-mt-48 px-4 py-3 transition-colors ${expanded ? 'bg-slate-50/80' : 'hover:bg-slate-50/60'}`}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                  <Checkbox
                    checked={enabled}
                    onChange={(event) => onItemChange(item.id, event.target.checked)}
                    className="mt-1"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={`text-sm font-semibold ${enabled ? 'text-slate-900' : 'text-slate-500'}`}>{item.label}</span>
                      <span className="inline-flex shrink-0 items-center rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">
                        {getDispatcherSettingCode(item.id)}
                      </span>
                    </span>
                    <span className={`mt-1 block text-xs leading-5 ${enabled ? 'text-slate-600' : 'text-slate-400'}`}>{item.description}</span>
                    <span className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                      <span className={`inline-flex items-center gap-1.5 font-semibold ${enabled ? 'text-emerald-700' : 'text-slate-400'}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${enabled ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                        {enabled ? 'Включена' : 'Выключена'}
                      </span>
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  className="ml-7 inline-flex h-8 w-28 shrink-0 items-center justify-center gap-1 self-start rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 sm:ml-0"
                  onClick={() => toggleDetails(item.id)}
                  aria-expanded={expanded}
                  aria-controls={`dispatcher-setting-help-${item.id}`}
                >
                  {expanded ? 'Свернуть' : 'Подробнее'}
                  <ChevronDown className={`h-3.5 w-3.5 transition ${expanded ? 'rotate-180' : ''}`} />
                </button>
              </div>
              {isReminder ? (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500 sm:ml-7">
                  <span className="font-semibold text-slate-700">Срок напоминания</span>
                  <span>за</span>
                  <DispatcherReminderDaysInput
                    id={item.id as DispatcherReminderSettingId}
                    value={reminderSettings[item.id as DispatcherReminderSettingId]}
                    onChange={onReminderDaysChange}
                  />
                  <span>дней до окончания, минимум {MIN_DISPATCHER_REMINDER_DAYS} дней</span>
                </div>
              ) : null}
              {expanded ? (
                <dl
                  id={`dispatcher-setting-help-${item.id}`}
                  className="mt-4 rounded-r-md border-y border-l-2 border-sky-200 border-l-sky-400 bg-sky-50/70 px-4 py-3 text-sm leading-6 text-slate-600 sm:ml-7"
                >
                  <div className="grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                    <dt className="font-semibold text-slate-800">Тип задачи</dt>
                    <dd>{getDispatcherSettingTaskTypeLabel(item.id)}</dd>
                  </div>
                  <div className="mt-3 grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                    <dt className="font-semibold text-slate-800">Смысл</dt>
                    <dd>{help.meaning}</dd>
                  </div>
                  <div className="mt-3 grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                    <dt className="font-semibold text-slate-800">Кейс</dt>
                    <dd>{help.example}</dd>
                  </div>
                  {actionHelp.length ? (
                    <div className="mt-3 grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                      <dt className="font-semibold text-slate-800">Действия</dt>
                      <dd className="space-y-1">
                        {actionHelp.map((action) => (
                          <div key={action.label}>
                            <span className="font-semibold text-slate-700">{action.label}: </span>
                            {action.description}
                          </div>
                        ))}
                      </dd>
                    </div>
                  ) : null}
                  <div className="mt-3 grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                    <dt className="font-semibold text-slate-800">Если выключить</dt>
                    <dd>
                      Этот тип задач перестанет показываться в диспетчере и счетчике. Данные журнала и принятые исключения не изменятся.
                      {' '}Связанные системные правила продолжают действовать независимо от этой настройки.
                    </dd>
                  </div>
                </dl>
              ) : null}
              <RuleConnections code={getDispatcherSettingCode(item.id)} expanded={expanded} onNavigate={onNavigate} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

function DispatcherReminderDaysInput({
  id,
  value,
  onChange,
}: {
  id: DispatcherReminderSettingId
  value: string
  onChange: (id: DispatcherReminderSettingId, value: string) => void
}) {
  return (
    <input
      type="number"
      min={MIN_DISPATCHER_REMINDER_DAYS}
      aria-label={`Срок напоминания ${getDispatcherSettingCode(id)}, дней`}
      value={value}
      onChange={(event) => onChange(id, event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.currentTarget.blur()
        }
      }}
      className="h-8 w-20 rounded-md border border-slate-200 bg-white px-2 text-sm font-semibold text-slate-700 shadow-sm focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-100"
    />
  )
}

function SaveChecksSettingsPanel({
  runProtectedSettingsChange,
  focusTargetId,
  onNavigate,
}: {
  runProtectedSettingsChange: ProtectedSettingsChange
  focusTargetId: string | null
  onNavigate: (target: string) => void
}) {
  const saved = useSaveCheckSettings()
  const confirmAction = useConfirmAction()
  const draft = useSettingsDraft('rules.input', saved, runProtectedSettingsChange, async (value, assertCurrent) => {
    for (const id of DANGEROUS_SAVE_CHECK_SETTING_IDS) {
      if (saved[id] !== value[id] && !await confirmDangerousSaveChecksChange(value[id])) return false
    }
    assertCurrent()
    await persistSettingsDraft(PROJECT_SETTING_KEYS.saveCheck, value, saveSaveCheckSettings)
  })
  const settings = draft.value
  const [expandedItemIds, setExpandedItemIds] = useState<Set<SaveCheckSettingId>>(() => new Set())
  const visibleIds = SAVE_CHECK_SETTING_GROUPS.flatMap(group => group.items.map(item => item.id))
  const enabledCount = visibleIds.filter(id => settings[id]).length
  const totalCount = visibleIds.length

  useEffect(() => {
    const focusedGroup = SAVE_CHECK_SETTING_GROUPS.find((group) =>
      group.items.some((item) => focusTargetId === `save-check-setting-${item.id}`),
    )
    if (!focusedGroup) return
    const focusedItem = focusedGroup.items.find(item => focusTargetId === `save-check-setting-${item.id}`)
    if (focusedItem) setExpandedItemIds(current => new Set([...current, focusedItem.id]))
  }, [focusTargetId])

  async function confirmDangerousSaveChecksChange(enabled: boolean) {
    return confirmAction({
      title: 'Вы уверены?',
      itemName: enabled ? 'Включить шаблон имени обычного стыка' : 'Отключить шаблон имени обычного стыка',
      description:
        'Настройка определяет формат имени обычного стыка. Защита реальных системных цепочек и истории остается обязательной.',
      warning: enabled
        ? 'После включения система снова начнет блокировать нарушения этих правил при сохранении формы стыка.'
        : 'Можно использовать нумерацию заказчика. СП-09 и СП-11 продолжают действовать.',
      confirmLabel: enabled ? 'Да, включить' : 'Да, отключить',
      cancelLabel: 'Отмена',
      tone: 'danger',
    })
  }

  function updateSetting(id: SaveCheckSettingId, enabled: boolean) {
    if (isRequiredSaveCheckSetting(id)) return
    draft.change({ ...settings, [id]: enabled })
  }

  function updateAllSettings(enabled: boolean) {
    draft.change(Object.fromEntries(Object.keys(settings).map(id => [id,
      visibleIds.includes(id as SaveCheckSettingId) && !isRequiredSaveCheckSetting(id as SaveCheckSettingId) ? enabled : settings[id as SaveCheckSettingId],
    ])) as SaveCheckSettings)
  }

  function toggleDetails(id: SaveCheckSettingId) {
    setExpandedItemIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <fieldset disabled={draft.busy} className="min-w-0 space-y-6">
      <div className="px-1 py-1">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">Защиты ввода</h3>
            </div>
            <p className="mt-2 max-w-4xl text-sm leading-6 text-slate-600">
              Отключаемые организационные ограничения. Их отключение не отменяет СП и не разрешает недопустимые даты,
              результаты, допуски или разрушение истории. Формы и импорт проверяют итоговую запись с сохраненными данными.
            </p>
            <div className="mt-2 text-xs font-semibold text-slate-500">
              Включено: {enabledCount} из {totalCount}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 sm:flex-nowrap">
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              onClick={() => {
                void updateAllSettings(true)
              }}
            >
              Включить все
            </button>
            <button
              type="button"
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
              onClick={() => {
                void updateAllSettings(false)
              }}
            >
              Отключить все
            </button>
          </div>
        </div>
      </div>

      {SAVE_CHECK_SETTING_GROUPS.map((group) => {
        return (
          <section key={group.id} className="rounded-lg border border-slate-200 bg-white">
              <div className="divide-y divide-slate-100">
                {group.items.map((item) => {
                  const enabled = settings[item.id]
                  const required = isRequiredSaveCheckSetting(item.id)
                  const expanded = expandedItemIds.has(item.id)
                  const help = SAVE_CHECK_SETTING_HELP[item.id]
                  return (
                    <div
                      id={`save-check-setting-${item.id}`}
                      key={item.id}
                      className={`scroll-mt-48 px-4 py-3 transition-colors ${expanded ? 'bg-slate-50/80' : 'hover:bg-slate-50/60'}`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                        <label className={`flex min-w-0 flex-1 items-start gap-3 ${required ? 'cursor-default' : 'cursor-pointer'}`}>
                          <Checkbox
                            checked={enabled}
                            disabled={required}
                            onChange={(event) => {
                              void updateSetting(item.id, event.currentTarget.checked)
                            }}
                            className="mt-1 disabled:cursor-not-allowed disabled:opacity-70"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className={`text-sm font-semibold ${enabled ? 'text-slate-900' : 'text-slate-500'}`}>{item.label}</span>
                              <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">
                                {getSaveCheckSettingCode(item.id)}
                              </span>
                              {required ? (
                                <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700">
                                  Обязательная
                                </span>
                              ) : null}
                            </span>
                            <span className={`mt-1 block text-xs leading-5 ${enabled ? 'text-slate-600' : 'text-slate-400'}`}>{item.description}</span>
                            <span className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                              <span className={`inline-flex items-center gap-1.5 font-semibold ${enabled ? 'text-emerald-700' : 'text-slate-400'}`}>
                                <span className={`h-1.5 w-1.5 rounded-full ${enabled ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                                {required ? 'Всегда включена' : enabled ? 'Включена' : 'Выключена'}
                              </span>
                            </span>
                          </span>
                        </label>
                        <button
                          type="button"
                          className="ml-7 inline-flex h-8 w-28 shrink-0 items-center justify-center gap-1 self-start rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 sm:ml-0"
                          onClick={() => toggleDetails(item.id)}
                          aria-expanded={expanded}
                          aria-controls={`save-check-help-${item.id}`}
                        >
                          {expanded ? 'Свернуть' : 'Подробнее'}
                          <ChevronDown className={`h-3.5 w-3.5 transition ${expanded ? 'rotate-180' : ''}`} />
                        </button>
                      </div>
                      {expanded ? (
                        <dl
                          id={`save-check-help-${item.id}`}
                          className="mt-4 rounded-r-md border-y border-l-2 border-sky-200 border-l-sky-400 bg-sky-50/70 px-4 py-3 text-sm leading-6 text-slate-600 sm:ml-7"
                        >
                          <div className="grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                            <dt className="font-semibold text-slate-800">Смысл</dt>
                            <dd>{help.meaning}</dd>
                          </div>
                          <div className="mt-3 grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                            <dt className="font-semibold text-slate-800">Кейс</dt>
                            <dd>{help.example}</dd>
                          </div>
                          <div className="mt-3 grid gap-1 sm:grid-cols-[7.5rem_minmax(0,1fr)] sm:gap-3">
                            <dt className="font-semibold text-slate-800">{required ? 'Почему обязательна' : 'Если выключить'}</dt>
                            <dd>
                              {required
                                ? 'База хранит это поле как календарную дату. Произвольный текст нельзя сохранить надежно, поэтому правило действует для формы, импорта и всех специальных операций.'
                                : <>Эта причина перестанет блокировать сохранение в тех операциях, где применяется ЗВ.
                                  {' '}Связанные системные правила продолжают действовать независимо от этой настройки.</>}
                            </dd>
                          </div>
                        </dl>
                      ) : null}
                      <RuleConnections code={getSaveCheckSettingCode(item.id)} expanded={expanded} onNavigate={onNavigate} />
                    </div>
                  )
                })}
              </div>
          </section>
        )
      })}
      <SettingsDraftActions draft={draft} />
    </fieldset>
  )
}
