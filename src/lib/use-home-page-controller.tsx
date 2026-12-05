import { useReportScreenLocation, workspaceRecordId } from '@/lib/use-report-screen-location'
import { useWeldRecordLocation } from '@/lib/use-weld-record-location'
import { useWorkspaceNavigationGuard, useWorkspaceParam, useWorkspaceQueryValue, useWorkspaceUpdate } from '@/lib/workspace-navigation'
import { listLnkWorkflowRows, listPstoWorkflowRows } from '@/server/weld-read-api'
import { getAppReportPath } from '@/lib/app-report-routes'
import { getDuplicateControlForEditor } from '@/server/duplicate-controls'
import { isManualGeneratedDocumentType } from '@/lib/generated-document-types'
import { PRE_HEAT_ACTIONS, type PreHeatTreatmentAction } from '@/components/pre-heat-treatment-menu'
import { isPreHeatTreatmentLnkAvailable } from '@/lib/lnk-control-stage'
import { CHAIN_ACTUALITY_REASON } from '@/lib/dispatcher-check-reasons'
import { CUSTOM_DOCUMENT_TYPES } from '@/lib/custom-document-types'
import { useCustomDocumentNames } from '@/lib/custom-document-settings'
import type { DocumentGenerationRequest } from '@/lib/document-generation'
import { isTConnectionType } from './connection-type'
import { userStorage } from '@/lib/user-storage'
import { useJournalServerQuery } from './use-journal-server-query'
import { useLnkDialogNavigation } from '@/lib/lnk-dialog-navigation'
import { usePreHeatTreatmentResultEditActions } from '@/lib/use-pre-heat-treatment-result-edit-actions'
import { getDuplicateControlRequisiteErrors } from '@/lib/document-requisites'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getDispatcherTaskSettingId } from '@/lib/dispatcher-settings'
import { useQueryClient } from '@tanstack/react-query'
import { type PreHeatTreatmentRegistryFilters } from '@/lib/pre-heat-treatment-registry'
import { PRE_HEAT_TREATMENT_REGISTRY_PAGE_SIZE } from '@/server/weld-contracts'
import { BadgeCheck, ClipboardCheck, ExternalLink, FileSpreadsheet, FilePlus2, FileText, GitBranch, Link2, ListFilter, Pencil, Trash2 } from 'lucide-react'
import type { DispatcherTask, PercentageLineControlTask, RepeatedJointTask, WeldDraft, WeldRow } from '@/lib/dispatcher-types'
import { copyTextToClipboard } from '@/lib/clipboard'
import type { ActiveReport } from '@/lib/home-state'
import {
	useAutoCollapseNavOnHorizontalScroll,
	useEscapeToClearReportFilters,
} from '@/lib/report-page-effects'
import { useWelderStampRegistryState } from '@/lib/use-welder-stamp-registry-state'
import { useReportSwitchReset } from '@/lib/use-report-switch-reset'
import { useReportHighlights } from '@/lib/use-report-highlights'
import {
	useReportOutputActions,
	type LnkOutputRowsKind,
	type PstoOutputRowsKind,
	type WeldingJournalOutputRowsKind,
} from '@/lib/use-report-output-actions'
import {
	loadReportOutputSnapshot,
} from '@/lib/report-output-source'
import { useReportModalEscapeKey } from '@/lib/use-report-modal-escape-key'
import { useWorkflowRootCauseEscapeKey } from '@/lib/use-workflow-root-cause-escape-key'
import { useReportModalSyncEffects } from '@/lib/use-report-modal-sync-effects'
import { useJointChainDialogState } from '@/lib/use-joint-chain-dialog-state'
import { useDispatcherTaskContext, useDispatcherTasksByRow } from '@/lib/use-dispatcher-task-context'
import { useDispatcherTaskSnapshot } from '@/lib/use-dispatcher-task-snapshot'
import {
	buildDispatcherTaskServerFilters,
} from '@/lib/dispatcher-task-row-codes'
import { useDispatcherAcceptedWarnings } from '@/lib/use-dispatcher-accepted-warnings'
import { useDispatcherTaskUiState } from '@/lib/use-dispatcher-task-ui-state'
import { useReportRows } from '@/lib/use-report-rows'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { usePreparedReportRows } from '@/lib/use-prepared-report-rows'
import { useReportRequestDerivedState } from '@/lib/use-report-request-derived-state'
import { useActiveReportLayoutState } from '@/lib/use-active-report-layout-state'
import { usePstoResultDerivedState } from '@/lib/use-psto-result-derived-state'
import { hasPstoResultData } from '@/lib/psto-result-derived-utils'
import { hasPstoDocumentHistory } from '@/lib/psto-cycle'
import { useLnkResultDerivedState } from '@/lib/use-lnk-result-derived-state'
import { useManagedLnkResultDerivedState } from '@/lib/use-managed-lnk-result-derived-state'
import { useLnkOfficialityDerivedState } from '@/lib/use-lnk-officiality-derived-state'
import { isActionableLnkOfficialityRow } from '@/lib/lnk-officiality-derived-utils'
import { useJointChainActions } from '@/lib/use-joint-chain-actions'
import type { JointNextAction } from '@/lib/joint-next-actions'
import type {
	DispatcherTaskActionId,
	DispatcherTaskActionSpec,
} from '@/lib/dispatcher-task-actions-model'
import { isUnofficialJoint } from '@/lib/joint-display'
import { useLnkOfficialityActions } from '@/lib/use-lnk-officiality-actions'
import { useLnkRequestActions } from '@/lib/use-lnk-request-actions'
import type { LnkRequestComposerMode } from '@/lib/use-lnk-request-modal-state'
import { useLnkResultActions } from '@/lib/use-lnk-result-actions'
import { useLnkResultSaveActions } from '@/lib/use-lnk-result-save-actions'
import { useLayeredControlRemoval } from '@/lib/use-layered-control-removal'
import { useReportEditActions } from '@/lib/use-report-edit-actions'
import { useManagedLnkRequestActions } from '@/lib/use-managed-lnk-request-actions'
import { useManagedLnkResultActions } from '@/lib/use-managed-lnk-result-actions'
import { useHomeDocumentController } from '@/lib/use-home-document-controller'
import { getDocumentNavigationReferenceForField } from '@/lib/document-navigation'
import { useHomeLnkController } from '@/lib/use-home-lnk-controller'
import { useHomePstoController } from '@/lib/use-home-psto-controller'
import { useHomeJournalController } from '@/lib/use-home-journal-controller'
import { useReportFilterState } from '@/lib/use-report-filter-state'
import { useReportSelectionState } from '@/lib/use-report-selection-state'
import { useReportSelectionAction } from '@/lib/use-report-selection-action'
import { useReportNavigationContext } from '@/lib/use-report-navigation-context'
import { useReportSortState } from '@/lib/use-report-sort-state'
import { useReportShowMenuState } from '@/lib/use-report-show-menu-state'
import { useReportPageUiState } from '@/lib/use-report-page-ui-state'
import { useReportImportMutations } from '@/lib/use-report-import-mutations'
import { useReportChangeActions } from '@/lib/use-report-change-actions'
import { usePstoReportMutations } from '@/lib/use-psto-report-mutations'
import { usePstoReportActions } from '@/lib/use-psto-report-actions'
import { useLnkReportMutations } from '@/lib/use-lnk-report-mutations'
import { useRepeatedJointTaskActions } from '@/lib/use-repeated-joint-task-actions'
import { useConfirmAction } from '@/lib/confirm-action-context'
import { useAccess, useSecurityGuard } from '@/lib/security-context'
import { createDispatcherTaskCardHandlers } from '@/lib/dispatcher-task-card-props'
import { createReportRowActionHandlers } from '@/lib/report-row-action-handlers'
import { createWeldTableProps } from '@/lib/weld-table-props'
import type { WeldReportExportFieldsRef } from '@/lib/weld-report-export-fields'
import { useWelderStampsRegistryProps } from '@/lib/welder-stamps-registry-props'
import { createReportHeaderActionsProps } from '@/lib/report-header-actions-props'
import { createReportSummaryBarProps } from '@/lib/report-summary-props'
import { createReportTaskPanelsProps } from '@/lib/report-task-panels-props'
import { getPageScrollPosition } from '@/lib/page-scroll-position'
import { createReportChainDialogProps } from '@/lib/report-chain-dialog-props'
import { createReportWeldEditorProps } from '@/lib/report-weld-editor-props'
import { createReportFieldEditorProps } from '@/lib/report-field-editor-props'
import { getRequestCompositionNotice } from '@/lib/request-document-identity'
import { createReportPstoDialogsProps } from '@/lib/report-psto-dialog-props'
import { createReportLnkDialogsProps } from '@/lib/report-lnk-dialog-props'
import {
	useWeldFinalStatusContextQuery,
} from '@/lib/use-welds-query'
import {
	useLnkWorkflowRequestSummaryQuery,
	useLnkWorkflowRowsQuery,
	useLnkWorkflowSummaryQuery,
} from '@/lib/use-lnk-workflow-context-query'
import {
	usePstoWorkflowRequestOptionsQuery,
	usePstoWorkflowRowsQuery,
	usePstoWorkflowAvailabilityQuery,
} from '@/lib/use-psto-workflow-context-query'
import {
	getLnkWorkflowRowsRequest as buildLnkWorkflowRowsRequest,
	shouldLoadLnkWorkflowRequestSummary,
	shouldLoadLnkWorkflowSummary,
} from '@/lib/lnk-workflow-context'
import {
	getPstoWorkflowRowsRequest as buildPstoWorkflowRowsRequest,
	shouldLoadPstoWorkflowSummary,
} from '@/lib/psto-workflow-context'
import { useDuplicateControls } from '@/lib/use-duplicate-controls'
import {
	useDuplicateControlCandidates,
	useDuplicateControlRowsByIds,
} from '@/lib/use-duplicate-control-candidates'
import type { ContextActionMenuItem } from '@/components/context-action-menu'
import {
	scheduleWeldDataRefresh,
} from '@/lib/weld-query-utils'
import { getReportModalOpenState } from '@/lib/report-modal-open-state'
import {
	getLnkRequestIdentityForField,
	getLnkRequestNavigationEntries,
} from '@/lib/lnk-request-navigation'
import {
	getLnkResultMethodForField,
	getLnkResultNavigationEntries, getLnkResultNavigationEntryForField,
	getPendingLnkResultMethods
} from '@/lib/lnk-result-navigation'
import { getManagedLnkResultChangeKey } from '@/lib/lnk-result-draft'
import { LNK_METHODS } from '@/lib/report-config'
import type {
	WorkflowRootCauseAction
} from '@/lib/workflow-root-cause-actions'
import {
	getCurrentWorkflowRequestIdentity,
	getPreHeatTreatmentStageCompletionNextAction,
	getPstoStageCompletionNextAction,
	getWorkflowRootCauseDestination,
	type WorkflowRootCauseDestination,
} from '@/lib/workflow-root-cause-navigation'
import { getLnkResultRestrictionReason, formatLnkResultRuleReason } from '@/lib/lnk-result-policy'
import { isFinalLnkResultValue } from '@/lib/lnk-status'
import { filterWeldRowsByColumns } from '@/lib/weld-table-filtering'
import { splitReportQuickSearch } from '@/lib/report-quick-search'
import { buildHeatTreatmentReportRows, buildLnkReportRows, sumAcceptedWdi } from '@/lib/report-row-utils'
import type { ReportImportRecord } from '@/lib/report-import-preview'
import type { WeldRowVersionTarget } from '@/lib/weld-row-version'
import { captureWeldRowDeletionTargets } from '@/lib/weld-row-deletion-targets'
import {
	type WeldFieldKey,
	type WeldField,
	type WeldInput,
} from '@/lib/weld-fields'
import {
	createDefaultLnkRequestDraft,
	createDefaultLnkResultDraft
} from '@/lib/report-draft-state'
import {
	canAddPstoWorkflowResult,
	canCreatePstoWorkflowRequest,
} from '@/lib/psto-status'
import { canAddTvmtResult, canCreateTvmtRequest } from '@/lib/tvmt-field-updates'
import {
	canAddPreHeatTreatmentResult,
	canCreatePreHeatTreatmentRequest,
	PRE_HEAT_TREATMENT_RESULT_OPTIONS,
} from '@/lib/pre-heat-treatment-control-updates'
import {
	canCreateLnkWorkflowRequest,
	getCommonLnkRequestStage,
	getCommonLnkResultStage, getPreferredLnkResultStage
} from '@/lib/lnk-workflow-routing'
import { buildWorkflowContextMenuItems } from '@/lib/workflow-context-menu-items'
import { changeLayeredControl } from '@/server/line-program-control'
import { getExpectedWeldRowVersions } from '@/lib/weld-save-utils'
import { getLayeredControlContextActionBlockReason } from '@/lib/layered-control-rules'
import { buildPstoReportHistoryActions } from '@/lib/psto-report-context-menu'
import {
	getPreHeatTreatmentControl,
	getPreHeatTreatmentControls,
	PRE_HEAT_TREATMENT_LNK_CONTROL_STAGE, type PreHeatTreatmentControlRecord,
	type PreHeatTreatmentLnkMethodCode
} from '@/lib/lnk-control-stage'
import {
	getPreHeatTreatmentReportField,
	PRE_HEAT_TREATMENT_REPORT_FIELD_KEYS,
} from '@/lib/pre-heat-treatment-report-fields'
import { usePreHeatTreatmentResultCorrectionMutation } from '@/lib/use-pre-heat-treatment-result-correction-mutation'
import {
	usePstoCycleCorrectionMutation,
	usePstoTvmtCorrectionWithLaterCycleRemovalMutation,
} from '@/lib/use-psto-cycle-correction-mutation'
import {
	getPstoCycleStageInlineLabel
} from '@/lib/psto-cycle-corrections'
import {
	getCurrentPstoCycle,
} from '@/lib/tvmt-cycle'
import { withOfficialJoint } from '@/lib/report-control-state'
import { getLnkRowRequestNames } from '@/lib/report-modal-rows'
import {
	getOfficialStampCompatibilitySaveBlockReason,
	shouldValidateOfficialStampCompatibilityForSave,
} from '@/lib/welder-stamp-compatibility'
import { useOtherSettings } from '@/lib/other-settings'
import { useControlProcessSettings } from '@/lib/control-process-settings'
import { getLnkVisibleFieldSections } from '@/lib/lnk-visible-field-layout'
import { useSaveCheckSettings } from '@/lib/save-check-settings'
import { useSystemIndexSettings, type SystemIndexSettings } from '@/lib/system-index-settings'
import { useWeldJournalMutations } from '@/lib/use-weld-journal-mutations'
import {
	buildLineFilters,
	buildExactJointFilters,
	buildPercentageLineStampFilters,
	buildRowIdListFilters,
	followUpdatedWeldRowFilters,
	type PercentageLineStampFilter,
} from '@/lib/report-navigation'
import {
	consumeJournalSelectionHandoff,
	openJournalSelectionInNewTab,
	removeJournalSelectionTokenFromCurrentUrl,
} from '@/lib/journal-selection-handoff'
import type {
	PercentageLineNavigationOutcome,
	PercentageLineNavigationRequest,
} from '@/lib/percentage-line-navigation'
import { createEmptyWelderStampFilters } from '@/lib/welder-stamp-filters'
import {
	findOfficialWeldRowStampField,
	getOfficialWeldRowStamps,
} from '@/lib/weld-row-stamps'
import {
	createEmptyDuplicateControlDraft,
	DUPLICATE_CONTROL_MASS_SELECTION_ERROR,
	DUPLICATE_CONTROL_MASS_SELECTION_LIMIT,
	type DuplicateControlDraft,
	type DuplicateControlMethod,
	DUPLICATE_CONTROL_METHOD_ERROR,
	isDuplicateControlMethod,
	type DuplicateControlRecord,
	type DuplicateControlRegistryRecord,
} from '@/lib/duplicate-control-types'
import { getDuplicateControls } from '@/lib/duplicate-control-utils'
import {
	getDefaultNamingState,
	useRequestConclusionSettings,
} from '@/lib/request-conclusion-settings'
import {
	getWeldJointById,
	listWeldJointRowsByIds,
	WELD_PAGE_ALL_SIZE
} from '@/server/weld-read-api'
import { listJournalReportRows } from '@/server/journal-grid-api'
import {
	WORKFLOW_REGISTRY_MAX_LOADED_ROWS,
	WORKFLOW_REGISTRY_PAGE_SIZE,
} from '@/server/weld-contracts'
import { listDuplicateControlCandidateIds } from '@/server/duplicate-controls'
import { GENERATED_DOCUMENT_STORAGE_EVENT } from '@/lib/document-storage-events'
import { useSystemDocumentTemplateAvailability } from '@/lib/use-system-document-template-availability'
import { getSystemDocumentTemplateIdForField } from '@/lib/system-document-template-types'
import { useRkExposureMutation } from '@/lib/use-rk-exposure-mutation'
import {
	getSystemDocumentReferenceForField,
	type SystemDocumentReference,
} from '@/lib/system-document-types'

type UseHomePageControllerOptions = {
  activeReport?: ActiveReport
  onActiveReportChange?: import('@/lib/use-report-filter-state').ChangeReport
  journalSelectionToken?: string
}

type JointNextActionOptions = {
  runDispatcherAction?: boolean
  preHeatTreatmentRequestMethodCode?: PreHeatTreatmentLnkMethodCode
}

type DeferredJointNextAction = {
  targetReport: 'weldingJournal' | 'lnk' | 'heatTreatment'
  row: WeldRow
  action: JointNextAction
} & JointNextActionOptions

type WorkflowRootCauseNavigationFrame = {
  action: WorkflowRootCauseAction
  destination: WorkflowRootCauseDestination
  restore: () => void
}

export function useHomePageController(options: UseHomePageControllerOptions = {}) {
  const { can } = useAccess()
  const updateWorkspace = useWorkspaceUpdate()
  const [preHeatTreatmentBatch, setPreHeatTreatmentBatch] = useState<{ rowIds: number[]; required: boolean } | null>(null)
  const [preHeatTreatmentFillRowIds, setPreHeatTreatmentFillRowIds] = useState<number[] | null>(null)
  const canReadFinalStatusContext = can('welding.view') && can('lnk.view') && can('psto.view')
  const queryClient = useQueryClient()
  const saveCheckSettings = useSaveCheckSettings()
  const otherSettings = useOtherSettings()
  const controlProcessSettings = useControlProcessSettings()
  const systemIndexSettings = useSystemIndexSettings()
  const lnkSectionLayout = useMemo(
    () => getLnkVisibleFieldSections(),
    [],
  )
  const historyPanel = useRef<'history' | 'requests'>('history')
  const [isDispatcherWorkspaceOpen, setIsDispatcherWorkspaceOpen] = useState(false)
  const [areWelderTasksVisible, setAreWelderTasksVisible] = useState(true)
  const [percentageLineNavigationRequest, setPercentageLineNavigationRequest] =
    useState<PercentageLineNavigationRequest | null>(null)
  const percentageLineNavigationRequestIdRef = useRef(0)
  const lnkController = useHomeLnkController()
  const { isDuplicateControlRegistryOpen, setIsDuplicateControlRegistryOpen, isSelectingDuplicateControlRows, setIsSelectingDuplicateControlRows, lnkWorkflowRequestSearch, setLnkWorkflowRequestSearch, lnkResultRegistrySearch, setLnkResultRegistrySearch, lnkResultRegistryFilter, setLnkResultRegistryFilter, lnkResultRegistryLimit, setLnkResultRegistryLimit, preRegistry, setPreRegistry, preHeatTreatmentCandidateSearch, setPreHeatTreatmentCandidateSearch, preHeatTreatmentCandidateIds, setPreHeatTreatmentCandidateIds, preHeatTreatmentCandidateFilter, setPreHeatTreatmentCandidateFilter, handlePreHeatTreatmentCandidateFilterChange } = lnkController
  const pstoController = useHomePstoController()
  const { pstoResultRegistrySearch, setPstoResultRegistrySearch, pstoResultRegistryLimit, setPstoResultRegistryLimit, pstoWorkflowRequestSearch, setPstoWorkflowRequestSearch, pstoRepeatCandidateIds, setPstoRepeatCandidateIds, tvmtCandidateIds, setTvmtCandidateIds, pstoRepeatCandidateSearch, setPstoRepeatCandidateSearch, tvmtCandidateSearch, setTvmtCandidateSearch, pstoRepeatCandidateRequest, setPstoRepeatCandidateRequest, tvmtCandidateRequest, setTvmtCandidateRequest, handlePstoRepeatCandidateRequestChange, handleTvmtCandidateRequestChange, closePstoResultManager, openAllPstoHistory: openAllPstoRows } = pstoController
  const weldEditorController = useHomeJournalController()
  const { coilCorrectionTarget, setCoilCorrectionTarget, coilCorrectionReturnTarget, setCoilCorrectionReturnTarget, isImportDialogOpen, setIsImportDialogOpen } = weldEditorController
  const {
    isLnkWorkflowMenuOpen,
    setIsLnkWorkflowMenuOpen,
    preHeatTreatmentLnkWorkflowMode,
    setPreHeatTreatmentLnkWorkflowMode,
    preHeatTreatmentLnkInitialMethodCode,
    setPreHeatTreatmentLnkInitialMethodCode,
    preHeatTreatmentLnkRequestSubmitMode,
    isPreHeatTreatmentResultManagerOpen,
    setIsPreHeatTreatmentResultManagerOpen,
    preHeatTreatmentResultManagerRowIds,
    setPreHeatTreatmentResultManagerRowIds,
    preHeatTreatmentResultManagerInitialRelationId,
    setPreHeatTreatmentResultManagerInitialRelationId,
    preHeatTreatmentResultManagerMode,
    setPreHeatTreatmentResultManagerMode,
    isDuplicateControlModalOpen,
    setIsDuplicateControlModalOpen,
    duplicateControlDraft,
    setDuplicateControlDraft,
    openPreHeatTreatmentResultRegistry: openPreHeatTreatmentResultRegistryState,
    closePreHeatTreatmentResultRegistry: closePreHeatTreatmentResultRegistryState,
    openPreHeatTreatmentLnkWorkflow: openPreHeatTreatmentLnkWorkflowState,
  } = lnkController
  const {
    isPstoResultRegistryAll,
    setIsPstoResultRegistryAll,
    pstoResultRegistryInitializedRef,
    tvmtWorkflowMode,
    setTvmtWorkflowMode,
    pstoRepeatWorkflowMode,
    setPstoRepeatWorkflowMode,
    isPstoLineProgramOpen,
    setIsPstoLineProgramOpen,
    isPstoWorkflowMenuOpen,
    setIsPstoWorkflowMenuOpen,
    openTvmtWorkflow,
    openPstoRepeatWorkflow,
    openPstoLineProgram,
  } = pstoController
  const {
    editing,
    setEditing,
    heatTreatmentFieldEditing,
    setHeatTreatmentFieldEditing,
    rkExposureEditing,
    setRkExposureEditing,
    pstoLineMoveDraftState,
    pstoLineMoveDraftStateRef,
    commitPstoLineMoveDraftState,
    resetPstoLineMoveDraftState,
    checkEditedWeldLineMove,
    getPstoLineMoveSaveBlockReason,
    pstoLineMovePreSaveDecision,
    getPstoLineMoveSaveData,
    confirmPstoLineMove,
  } = weldEditorController
  const [welderStampSuspensionEditorOpenSignal, setWelderStampSuspensionEditorOpenSignal] = useState(0)
  const confirmAction = useConfirmAction()
  const layeredControlRemoval = useLayeredControlRemoval()
  const {
    requireEditPassword,
    requireImportPassword,
    requireDeletePassword,
  } = useSecurityGuard()
  const {
    activeReport,
    columnFilters,
    heatTreatmentFilters,
    lnkFilters,
    navCollapsed,
    setActiveReport,
    setColumnFilters,
    setHeatTreatmentFilters,
    setLnkFilters,
    setNavCollapsed,
  } = useReportFilterState(options)
  const availableSystemDocumentTypes = useSystemDocumentTemplateAvailability({
    enabled: activeReport === 'lnk' || activeReport === 'heatTreatment',
  })
  const {
    chainRecord,
    chainPictureIntent,
    documentsPageType,
    message,
    lnkNotice,
    setChainRecord,
    openChainPicture,
    setDocumentsPageType,
    setMessage,
    setLnkNotice,
  } = useReportPageUiState()
  const dismissMessage = useCallback(() => setMessage(null), [setMessage])
  const dismissLnkNotice = useCallback(() => setLnkNotice(null), [setLnkNotice])
  const pendingResultNavigationRef = useRef(false)
  const canLeaveLnkResultEditor = useCallback(() => {
    if (!pendingResultNavigationRef.current) return true
    setMessage('Сначала сохраните или отмените изменения результатов.')
    return false
  }, [setMessage])
  const openPreHeatTreatmentResultRegistry = useCallback((...args: Parameters<typeof openPreHeatTreatmentResultRegistryState>) => {
    if (!canLeaveLnkResultEditor()) return
    openPreHeatTreatmentResultRegistryState(...args)
  }, [canLeaveLnkResultEditor, openPreHeatTreatmentResultRegistryState])
  const openPreHeatTreatmentLnkWorkflow = useCallback(
    (...args: Parameters<typeof openPreHeatTreatmentLnkWorkflowState>) => {
      if (!canLeaveLnkResultEditor()) return
      openPreHeatTreatmentLnkWorkflowState(...args)
    },
    [canLeaveLnkResultEditor, openPreHeatTreatmentLnkWorkflowState, setMessage],
  )
  const {
    highlightedRowIds,
    highlightedCellKeys,
    highlightChangedRows,
    replayLatestHighlight,
  } = useReportHighlights()
  const rkExposureMutation = useRkExposureMutation({
    setMessage,
    setEditing: setRkExposureEditing,
    highlightChangedRows,
  })
  const preHeatTreatmentResultCorrectionMutation = usePreHeatTreatmentResultCorrectionMutation({
    setMessage,
    onSaved: (row) => {
      highlightChangedRows([row], PRE_HEAT_TREATMENT_REPORT_FIELD_KEYS)
      completeWorkflowRootCause('pre-lnk-manager')
    },
  })
  const preHeatTreatmentResultEdits = usePreHeatTreatmentResultEditActions({
    isOpen: isPreHeatTreatmentResultManagerOpen,
    onClose: () => setIsPreHeatTreatmentResultManagerOpen(false),
    setMessage,
    onSaved: rows => highlightChangedRows(rows, PRE_HEAT_TREATMENT_REPORT_FIELD_KEYS),
  })
  pendingResultNavigationRef.current = Object.keys(lnkController.managedLnkPendingResultChanges).length > 0
    || preHeatTreatmentResultEdits.pendingResultCount > 0 || preHeatTreatmentResultEdits.isPending
  const pstoCycleCorrectionMutation = usePstoCycleCorrectionMutation({
    setMessage,
    onSaved: (row) => {
      highlightChangedRows([row], [
        'pstoRequest',
        'pstoRequestDate',
        'pstoDate',
        'pstoResult',
        'heatTreatmentDiagram',
        'tvmtRequest',
        'tvmtRequestDate',
        'tvmtResult',
        'tvmtConclusionDate',
        'tvmtConclusion',
        'finalStatus',
      ])
      completeWorkflowRootCause('psto-result-manager')
    },
  })
  const pstoTvmtCorrectionWithLaterCycleRemovalMutation = usePstoTvmtCorrectionWithLaterCycleRemovalMutation({
    setMessage,
    onSaved: (row) => {
      highlightChangedRows([row], [
        'pstoRequest',
        'pstoRequestDate',
        'pstoDate',
        'pstoResult',
        'heatTreatmentDiagram',
        'tvmtRequest',
        'tvmtRequestDate',
        'tvmtResult',
        'tvmtConclusionDate',
        'tvmtConclusion',
        'finalStatus',
      ])
      completeWorkflowRootCause('psto-result-manager')
    },
  })
  const {
    selectionWarning,
    dismissSelectionWarning,
    selectedHeatTreatmentIds,
    selectedLnkIds,
    selectedWeldingJournalIds,
    setSelectedHeatTreatmentIds,
    setSelectedLnkIds,
    setSelectedWeldingJournalIds,
  } = useReportSelectionState()
  const deferredJointNextActionRef = useRef<DeferredJointNextAction | null>(null)
  const workflowRootCauseStackRef = useRef<WorkflowRootCauseNavigationFrame[]>([])
  const [currentWorkflowRootCauseAction, setCurrentWorkflowRootCauseAction] =
    useState<WorkflowRootCauseAction | null>(null)
  const [currentWorkflowRootCauseDestination, setCurrentWorkflowRootCauseDestination] =
    useState<WorkflowRootCauseDestination | null>(null)
  const returnFromWorkflowRootCause = useCallback(() => {
    const frame = workflowRootCauseStackRef.current.pop()
    if (!frame) return
    frame.restore()
    setCurrentWorkflowRootCauseAction(
      workflowRootCauseStackRef.current.at(-1)?.action ?? null,
    )
    setCurrentWorkflowRootCauseDestination(
      workflowRootCauseStackRef.current.at(-1)?.destination ?? null,
    )
  }, [])
  function completeWorkflowRootCause(destination: WorkflowRootCauseDestination) {
    if (workflowRootCauseStackRef.current.at(-1)?.destination !== destination) return
    returnFromWorkflowRootCause()
  }
  useWorkflowRootCauseEscapeKey({
    active: Boolean(currentWorkflowRootCauseAction),
    onReturn: returnFromWorkflowRootCause,
  })
  const consumedJournalSelectionTokenRef = useRef('')
  useEffect(() => {
    const token = options.journalSelectionToken?.trim() ?? ''
    if (activeReport !== 'weldingJournal' || !token || consumedJournalSelectionTokenRef.current === token) return
    consumedJournalSelectionTokenRef.current = token
    try {
      const handoff = consumeJournalSelectionHandoff(userStorage, token)
      removeJournalSelectionTokenFromCurrentUrl()
      if (!handoff) {
        setMessage('Не удалось открыть выбранные стыки: ссылка устарела или уже была использована.')
        return
      }
      setColumnFilters(buildRowIdListFilters(handoff.rowIds))
      setSelectedWeldingJournalIds(new Set(handoff.rowIds))
      setMessage(`Показаны стыки из ${handoff.sourceLabel}: ${handoff.rowIds.length}.`)
    } catch {
      removeJournalSelectionTokenFromCurrentUrl()
      setMessage('Браузер не разрешил передать выбранные стыки в новую вкладку.')
    }
  }, [activeReport, options.journalSelectionToken, setColumnFilters, setMessage, setSelectedWeldingJournalIds])
  const {
    lnkRequestDraft,
    lnkRequestNaming,
    isLnkRequestModalOpen,
    isLnkRequestManagerOpen,
    managedLnkRequestName,
    managedLnkRequestDate,
    lnkRequestSearch,
    lnkRequestQuery,
    typeLnkRequestSearch,
    lnkRequestComposerMode,
    lnkRequestTargetKey,
    setLnkRequestDraft,
    setLnkRequestNaming,
    setIsLnkRequestModalOpen,
    setIsLnkRequestManagerOpen,
    setManagedLnkRequestName,
    setManagedLnkRequestDate,
    setLnkRequestSearch,
    setLnkRequestComposerMode,
    setLnkRequestTargetKey,
  } = lnkController
  const [lnkRequestMode] = useWorkspaceParam('mode', ['new', 'add'] as const, lnkRequestComposerMode === 'extend' ? 'add' : 'new', { path: '/lnk' })
  const {
    pstoRequestNaming,
    pstoRequestDate,
    pstoRequestSearch,
    pstoResultRequestSearch,
    isPstoRequestModalOpen,
    isPstoRequestManagerOpen,
    managedPstoRequestName,
    managedPstoRequestDate,
    isPstoResultModalOpen,
    isPstoResultManagerOpen,
    pstoResultDraft,
    setPstoRequestNaming,
    setPstoRequestDate,
    setPstoRequestSearch,
    setPstoResultRequestSearch,
    setIsPstoRequestModalOpen,
    setIsPstoRequestManagerOpen,
    setManagedPstoRequestName,
    setManagedPstoRequestDate,
    setIsPstoResultModalOpen,
    setIsPstoResultManagerOpen,
    setPstoResultDraft,
  } = pstoController
  const {
    isLnkResultModalOpen,
    lnkResultDraft,
    isLnkOfficialityModalOpen,
    lnkOfficialityDraft,
    isLnkResultManagerOpen,
    managedLnkResultMethodKey,
    managedLnkConclusionDrafts,
    managedLnkResultOrderIds,
    managedLnkResultTargetKey,
    managedLnkResultChangeHint,
    managedLnkPendingResultChanges,
    preservedLnkOrderIds,
    setIsLnkResultModalOpen,
    setLnkResultDraft,
    setIsLnkOfficialityModalOpen,
    setLnkOfficialityDraft,
    setIsLnkResultManagerOpen,
    setManagedLnkResultMethodKey,
    setManagedLnkConclusionDrafts,
    setManagedLnkResultOrderIds,
    setManagedLnkResultTargetKey,
    setManagedLnkResultChangeHint,
    setManagedLnkPendingResultChanges,
    setPreservedLnkOrderIds,
  } = lnkController
  const debouncedLnkResultSearch = useDebouncedValue(lnkResultDraft.search, 250)
  const debouncedLnkOfficialitySearch = useDebouncedValue(lnkOfficialityDraft.search, 250)
  const debouncedLnkResultRegistrySearch = useDebouncedValue(lnkResultRegistrySearch, 250)
  const debouncedLnkWorkflowRequestSearch = useDebouncedValue(lnkWorkflowRequestSearch, 250)
  const debouncedPstoRequestSearch = useDebouncedValue(pstoRequestSearch, 250)
  const debouncedPstoResultSearch = useDebouncedValue(pstoResultDraft.search, 250)
  const debouncedPstoResultRegistrySearch = useDebouncedValue(pstoResultRegistrySearch, 250)
  const debouncedPstoWorkflowRequestSearch = useDebouncedValue(pstoWorkflowRequestSearch, 250)
  const debouncedPreHeatTreatmentCandidateSearch = useDebouncedValue(preHeatTreatmentCandidateSearch, 250)
  const debouncedPstoRepeatCandidateSearch = useDebouncedValue(pstoRepeatCandidateSearch, 250)
  const debouncedTvmtCandidateSearch = useDebouncedValue(tvmtCandidateSearch, 250)
  const debouncedDuplicateControlSearch = useDebouncedValue(duplicateControlDraft.search, 250)
  const requestConclusionSettings = useRequestConclusionSettings()
  const defaultLnkRequestNaming = useMemo(
    () => getDefaultNamingState(),
    [requestConclusionSettings],
  )
  const defaultLnkConclusionNaming = useMemo(
    () => getDefaultNamingState(),
    [requestConclusionSettings],
  )
  const defaultPstoRequestNaming = useMemo(
    () => getDefaultNamingState(),
    [requestConclusionSettings],
  )
  const defaultPstoConclusionNaming = useMemo(
    () => getDefaultNamingState(),
    [requestConclusionSettings],
  )
  const {
    isPstoShowMenuOpen,
    isLnkShowMenuOpen,
    isWeldingJournalGenerateMenuOpen,
    isWeldingJournalShowMenuOpen,
    setIsPstoShowMenuOpen,
    setIsLnkShowMenuOpen,
    setIsWeldingJournalGenerateMenuOpen,
    setIsWeldingJournalShowMenuOpen,
  } = useReportShowMenuState()
  const {
    dismissedRepeatedJointTaskKeys,
    dismissRepeatedJointTask,
    dismissRepeatedJointTasks,
    isRepeatedJointTaskExpanded,
    resetDismissedRepeatedJointTasks,
    resetExpandedRepeatedJointTasks,
    restoreDismissedRepeatedJointTask,
    setExpandedRepeatedJointTaskKeys,
    toggleRepeatedJointTaskDetails,
  } = useDispatcherTaskUiState()
  const { acceptDispatcherTaskWarning } = useDispatcherAcceptedWarnings({ setMessage })
  const {
    welderStamps,
    welderStampSuspensions,
    welderStampDraft,
    welderStampSuspensionDraft,
    welderStampSearch,
    welderStampFilters,
    editingWelderStampId,
    filteredWelderStamps,
    activeWelderStamps,
    archivedWelderStamps,
    weldFormStampSelectOptions,
    getWeldFormStampSelectOptions,
    setWelderStampSearch,
    setWelderStampFilters,
    updateWelderStampDraft,
    resetWelderStampForm,
    saveWelderStampRecord,
    editWelderStampRecord,
    archiveWelderStampRecord,
    restoreWelderStampRecord,
    setWelderStampPermitArchived,
    deleteWelderStampRecord,
    updateWelderStampSuspensionDraft,
    resetWelderStampSuspensionForm,
    saveWelderStampSuspensionRecord,
    editWelderStampSuspensionRecord,
    deleteWelderStampSuspensionRecord,
  } = useWelderStampRegistryState({
    enabled:
      can('references.view') && (activeReport === 'weldingJournal' ||
      activeReport === 'heatTreatment' ||
      activeReport === 'lnk' ||
      activeReport === 'welderStamps' ||
      activeReport === 'documents' || Boolean(editing)),
    setMessage,
  })
  const {
    documentGenerationRequest,
    generateDocumentForRows,
    handleDocumentGenerationRequest,
    openReportDocument,
    documentPreviewRequest,
    closeDocumentPreview,
    documentConnectionsReference,
    openDocumentConnections,
    closeDocumentConnections,
    documentNavigationRequest,
    setDocumentNavigationRequest,
    handleDocumentNavigationRequest,
  } = useHomeDocumentController({
    setMessage,
    setGenerationMenuOpen: setIsWeldingJournalGenerateMenuOpen,
    setShowMenuOpen: setIsWeldingJournalShowMenuOpen,
    welderStamps, bindReportDocuments: ['weldingJournal','lnk','heatTreatment','lineSchemes'].includes(activeReport), canView: can('documents.view'), canPreview: can('documents.view') && can('documents.export'),
  })
  const isReportDataModalOpen = getReportModalOpenState({
      isPstoRequestModalOpen,
      isPstoRequestManagerOpen,
      isPstoResultModalOpen,
      isPstoResultManagerOpen,
      isLnkRequestModalOpen,
      isLnkRequestManagerOpen,
      isLnkResultModalOpen,
      isLnkResultManagerOpen,
      isLnkOfficialityModalOpen,
      isDuplicateControlModalOpen,
    }) || Boolean(tvmtWorkflowMode) || Boolean(pstoRepeatWorkflowMode) || Boolean(preHeatTreatmentLnkWorkflowMode) || isPreHeatTreatmentResultManagerOpen
  const isPstoDataModalOpen =
    isPstoRequestModalOpen ||
    isPstoRequestManagerOpen ||
    isPstoResultModalOpen ||
    isPstoResultManagerOpen ||
    Boolean(tvmtWorkflowMode) ||
    Boolean(pstoRepeatWorkflowMode)
  const isReportModalOpen =
    isImportDialogOpen || Boolean(rkExposureEditing) || isReportDataModalOpen || isPstoLineProgramOpen || isDispatcherWorkspaceOpen

  const isServerPagedTab = activeReport === 'weldingJournal' || activeReport === 'lnk' || activeReport === 'heatTreatment'
  useEffect(() => {
    if (!isServerPagedTab) setIsDispatcherWorkspaceOpen(false)
  }, [isServerPagedTab])
  useEffect(() => {
    if (activeReport !== 'heatTreatment' && tvmtWorkflowMode) setTvmtWorkflowMode(null)
    if (activeReport !== 'heatTreatment' && pstoRepeatWorkflowMode) setPstoRepeatWorkflowMode(null)
    if (activeReport !== 'heatTreatment' && isPstoLineProgramOpen) setIsPstoLineProgramOpen(false)
    if (activeReport !== 'lnk' && preHeatTreatmentLnkWorkflowMode) setPreHeatTreatmentLnkWorkflowMode(null)
    if (activeReport !== 'lnk' && isPreHeatTreatmentResultManagerOpen) setIsPreHeatTreatmentResultManagerOpen(false)
  }, [activeReport, isPreHeatTreatmentResultManagerOpen, isPstoLineProgramOpen, preHeatTreatmentLnkWorkflowMode, pstoRepeatWorkflowMode, tvmtWorkflowMode])

  useEffect(() => {
    if (!preHeatTreatmentLnkWorkflowMode) {
      setPreHeatTreatmentCandidateSearch('')
      setPreHeatTreatmentCandidateIds(null)
      setPreHeatTreatmentCandidateFilter({ methodKeys: [], requestName: '', requestDate: '' })
    }
    if (!pstoRepeatWorkflowMode) {
      setPstoRepeatCandidateSearch('')
      setPstoRepeatCandidateIds(null)
      setPstoRepeatCandidateRequest({ name: '', date: '' })
    }
    if (!tvmtWorkflowMode) {
      setTvmtCandidateSearch('')
      setTvmtCandidateIds(null)
      setTvmtCandidateRequest({ name: '', date: '' })
    }
  }, [preHeatTreatmentLnkWorkflowMode, pstoRepeatWorkflowMode, tvmtWorkflowMode])

  useEscapeToClearReportFilters({
    activeReport,
    editingOpen: Boolean(editing),
    isReportModalOpen,
    chainOpen: Boolean(chainRecord),
    selectedWeldingJournalIds,
    selectedLnkIds,
    selectedHeatTreatmentIds,
    columnFilters,
    heatTreatmentFilters,
    lnkFilters,
    setSelectedWeldingJournalIds,
    setSelectedLnkIds,
    setSelectedHeatTreatmentIds,
    setColumnFilters,
    setHeatTreatmentFilters,
    setLnkFilters,
  })

  useAutoCollapseNavOnHorizontalScroll(setNavCollapsed)
  useReportSwitchReset({
    activeReport,
    replayLatestHighlight,
    resetWelderStampForm,
    setHeatTreatmentFieldEditing,
    setRkExposureEditing,
    setIsLnkRequestModalOpen,
    setIsLnkResultModalOpen,
    setIsPstoRequestManagerOpen,
    setIsPstoRequestModalOpen,
    setIsPstoResultManagerOpen,
    setIsPstoResultModalOpen,
    setIsPstoShowMenuOpen,
    setLnkRequestDraft,
    setLnkRequestNaming,
    setLnkRequestSearch,
    setLnkResultDraft,
    setManagedPstoRequestName,
    setPreservedLnkOrderIds,
    setPstoRequestNaming,
    setPstoRequestSearch,
    setPstoResultDraft,
    setPstoResultRequestSearch,
    setSelectedHeatTreatmentIds,
    setSelectedLnkIds,
    setWelderStampSearch,
    defaultLnkRequestNaming,
    defaultLnkConclusionNaming,
    defaultPstoRequestNaming,
    defaultPstoConclusionNaming,
  })

  const rootCauseLnkRowsRequest = useMemo(() => {
    const target = currentWorkflowRootCauseAction?.target
    if (!target || target.kind !== 'lnk-control') return null
    if (target.stage === 'beforeHeatTreatment') {
      return {
        scope: target.documentPart === 'request'
          ? 'preHeatTreatmentRequestRegistry' as const
          : 'preHeatTreatmentResultRegistry' as const,
        rowIds: [target.rowId],
      }
    }
    if (currentWorkflowRootCauseDestination === 'lnk-request-manager') {
      const requestName = managedLnkRequestName.trim()
      return requestName
        ? {
            scope: 'requestRegistry' as const,
            rowIds: null,
            requestName,
            requestDate: managedLnkRequestDate,
          }
        : { scope: 'fieldRows' as const, rowIds: [target.rowId] }
    }
    if (currentWorkflowRootCauseDestination === 'lnk-request-dialog') {
      return { scope: 'requestCandidates' as const, rowIds: null, includeRowIds: [target.rowId] }
    }
    if (currentWorkflowRootCauseDestination === 'lnk-result-dialog') {
      return { scope: 'resultCandidates' as const, rowIds: null, includeRowIds: [target.rowId] }
    }
    return { scope: 'resultRegistry' as const, rowIds: [target.rowId] }
  }, [currentWorkflowRootCauseAction, currentWorkflowRootCauseDestination, managedLnkRequestName, managedLnkRequestDate])
  const lnkWorkflowRowsRequest = useMemo(
    () => rootCauseLnkRowsRequest ?? buildLnkWorkflowRowsRequest({
      shouldLoadFullWeldRows: false,
      isLnkRequestModalOpen,
      isLnkRequestManagerOpen,
      isLnkResultModalOpen,
      isLnkResultManagerOpen,
      isLnkOfficialityModalOpen,
      preHeatTreatmentLnkWorkflowMode,
      isPreHeatTreatmentResultManagerOpen,
      preHeatTreatmentResultManagerMode,
      managedLnkResultOrderIds,
      preHeatTreatmentResultManagerRowIds,
      preRegistry,
      fieldEditingRowId: heatTreatmentFieldEditing?.report === 'lnk'
        ? heatTreatmentFieldEditing.record.id
        : null,
      managedLnkRequestName,
      managedLnkRequestDate,
      requestCandidateRowIds: [...selectedLnkIds],
      requestCandidateSearch: lnkRequestQuery,
      requestCandidateMethodKeys: [...lnkRequestDraft.methods],
      resultCandidateRowIds: [...lnkResultDraft.rowIds],
      resultCandidateSearch: debouncedLnkResultSearch,
      resultCandidateMethodKey: lnkResultDraft.methodKey,
      resultCandidateRequestName: lnkResultDraft.requestName,
      resultCandidateRequestDate: lnkResultDraft.requestDate,
      allowPrimaryBeforePreviousStagesComplete:
        true,
      officialityCandidateRowIds: [...lnkOfficialityDraft.rowIds],
      officialityCandidateSearch: debouncedLnkOfficialitySearch,
      otherCandidateRowIds: preHeatTreatmentCandidateIds ?? [...selectedLnkIds],
      otherCandidateSearch: debouncedPreHeatTreatmentCandidateSearch,
      otherCandidateMethodKeys: preHeatTreatmentCandidateFilter.methodKeys,
      otherCandidateRequestName: preHeatTreatmentCandidateFilter.requestName,
      otherCandidateRequestDate: preHeatTreatmentCandidateFilter.requestDate,
      resultRegistrySearch: debouncedLnkResultRegistrySearch,
      resultRegistryFilter: lnkResultRegistryFilter,
      resultRegistryLimit: lnkResultRegistryLimit,
    }),
    [
      isLnkOfficialityModalOpen,
      isLnkRequestManagerOpen,
      isLnkRequestModalOpen,
      isLnkResultManagerOpen,
      isLnkResultModalOpen,
      isPreHeatTreatmentResultManagerOpen,
      heatTreatmentFieldEditing,
      managedLnkResultOrderIds,
      managedLnkRequestDate,
      managedLnkRequestName,
      lnkOfficialityDraft.rowIds,
      debouncedLnkOfficialitySearch,
      lnkRequestQuery,
      debouncedLnkResultRegistrySearch,
      debouncedLnkResultSearch,
      debouncedPreHeatTreatmentCandidateSearch,
      lnkResultDraft.rowIds,
      lnkResultDraft.methodKey,
      lnkResultDraft.requestDate,
      lnkResultDraft.requestName,
      lnkRequestDraft.methods,
      lnkResultRegistryFilter,
      lnkResultRegistryLimit,
      preHeatTreatmentLnkWorkflowMode,
      preHeatTreatmentCandidateFilter,
      preHeatTreatmentCandidateIds,
      preHeatTreatmentResultManagerMode,
      preHeatTreatmentResultManagerRowIds,
      preRegistry,
      rootCauseLnkRowsRequest,
      selectedLnkIds,
      true,
    ],
  )
  const pstoWorkflowRowsRequest = useMemo(
    () => buildPstoWorkflowRowsRequest({
      shouldLoadFullWeldRows: false,
      isPstoRequestModalOpen,
      isPstoRequestManagerOpen,
      isPstoResultModalOpen,
      isPstoResultManagerOpen,
      tvmtWorkflowMode,
      pstoRepeatWorkflowMode,
      fieldEditingRowId: heatTreatmentFieldEditing && heatTreatmentFieldEditing.report !== 'lnk'
        ? heatTreatmentFieldEditing.record.id
        : null,
      resultManagerRowIds: [...pstoResultDraft.rowIds],
      resultRegistryAll: isPstoResultRegistryAll,
      resultRegistrySearch: debouncedPstoResultRegistrySearch,
      resultRegistryLimit: pstoResultRegistryLimit,
      managedRequestName: managedPstoRequestName,
      managedRequestDate: managedPstoRequestDate,
      requestCandidateRowIds: [...selectedHeatTreatmentIds],
      requestCandidateSearch: debouncedPstoRequestSearch,
      resultCandidateRowIds: [...pstoResultDraft.rowIds],
      resultCandidateSearch: debouncedPstoResultSearch,
      resultCandidateRequestName: pstoResultDraft.requestName,
      resultCandidateRequestDate: pstoResultDraft.requestDate,
      otherCandidateRowIds: (pstoRepeatWorkflowMode ? pstoRepeatCandidateIds : tvmtCandidateIds)
        ?? [...selectedHeatTreatmentIds],
      repeatCandidateSearch: debouncedPstoRepeatCandidateSearch,
      tvmtCandidateSearch: debouncedTvmtCandidateSearch,
      repeatCandidateRequestName: pstoRepeatCandidateRequest.name,
      repeatCandidateRequestDate: pstoRepeatCandidateRequest.date,
      tvmtCandidateRequestName: tvmtCandidateRequest.name,
      tvmtCandidateRequestDate: tvmtCandidateRequest.date,
    }),
    [
      heatTreatmentFieldEditing,
      isPstoRequestManagerOpen,
      isPstoRequestModalOpen,
      isPstoResultManagerOpen,
      isPstoResultModalOpen,
      isPstoResultRegistryAll,
      managedPstoRequestDate,
      managedPstoRequestName,
      debouncedPstoRequestSearch,
      debouncedPstoRepeatCandidateSearch,
      debouncedPstoResultRegistrySearch,
      debouncedPstoResultSearch,
      debouncedTvmtCandidateSearch,
      pstoRepeatWorkflowMode,
      pstoRepeatCandidateRequest,
      pstoRepeatCandidateIds,
      pstoResultDraft.rowIds,
      pstoResultDraft.requestDate,
      pstoResultDraft.requestName,
      pstoResultRegistryLimit,
      selectedHeatTreatmentIds,
      tvmtWorkflowMode,
      tvmtCandidateRequest,
      tvmtCandidateIds,
    ],
  )
  const lnkWorkflowSummaryQuery = useLnkWorkflowSummaryQuery({
    enabled: shouldLoadLnkWorkflowSummary({
      isLnkReportActive: activeReport === 'lnk',
      shouldLoadFullWeldRows: false,
      isLnkWorkflowMenuOpen: isLnkWorkflowMenuOpen || isLnkRequestModalOpen || isLnkResultModalOpen || isLnkRequestManagerOpen || isLnkResultManagerOpen,
    }),
  })
  const lnkWorkflowRequestSummaryQuery = useLnkWorkflowRequestSummaryQuery({
    enabled: shouldLoadLnkWorkflowRequestSummary({
      isLnkReportActive: activeReport === 'lnk',
      shouldLoadFullWeldRows: false,
      isLnkRequestExtensionOpen: isLnkRequestModalOpen && lnkRequestMode === 'add',
      isLnkRequestManagerOpen,
      isLnkFieldEditing: heatTreatmentFieldEditing?.report === 'lnk',
    }),
    search: debouncedLnkWorkflowRequestSearch,
  })
  const lnkWorkflowRowsQuery = useLnkWorkflowRowsQuery({ request: lnkWorkflowRowsRequest })
  const pstoWorkflowAvailabilityQuery = usePstoWorkflowAvailabilityQuery({
    enabled: can('psto.edit') && shouldLoadPstoWorkflowSummary({
      isPstoReportActive: activeReport === 'heatTreatment',
      shouldLoadFullWeldRows: false,
      isPstoWorkflowMenuOpen,
    }),
  })
  const pstoWorkflowRequestOptionsQuery = usePstoWorkflowRequestOptionsQuery({
    enabled: isPstoRequestModalOpen || isPstoRequestManagerOpen,
    search: debouncedPstoWorkflowRequestSearch,
  })
  const pstoWorkflowRowsQuery = usePstoWorkflowRowsQuery({ request: pstoWorkflowRowsRequest })
  const workflowTab = useWorkspaceQueryValue('workTab')
  const needsWorkflowFinalStatus = [lnkWorkflowRowsRequest, pstoWorkflowRowsRequest].some(request =>
    request !== null && (
      workflowTab !== 'documents' || request.scope !== 'resultRegistry' || request.rowIds !== null ||
      currentWorkflowRootCauseAction || heatTreatmentFieldEditing
    ),
  )
  const finalStatusContextQuery = useWeldFinalStatusContextQuery({
    enabled:
      canReadFinalStatusContext &&
      isServerPagedTab &&
      (lnkWorkflowRowsRequest !== null || pstoWorkflowRowsRequest !== null || documentGenerationRequest !== null),
    deferRefresh: !needsWorkflowFinalStatus && documentGenerationRequest === null,
  })
  const remoteFinalStatusContext = useMemo(
    () => ({
      rejectedUnofficialSameNameRepairKeys: new Set(finalStatusContextQuery.data ?? []),
    }),
    [finalStatusContextQuery.data],
  )
  const isRemoteFinalStatusContextReady = !canReadFinalStatusContext || finalStatusContextQuery.data !== undefined
  const duplicateControlCandidates = useDuplicateControlCandidates({
    enabled: isDuplicateControlModalOpen,
    search: debouncedDuplicateControlSearch,
  })
  const duplicateControlCandidateRowsById = useMemo(
    () => new Map(duplicateControlCandidates.rows.map((row) => [row.id, row])),
    [duplicateControlCandidates.rows],
  )
  const missingSelectedDuplicateControlRowIds = useMemo(
    () => [...duplicateControlDraft.rowIds].filter((id) => !duplicateControlCandidateRowsById.has(id)),
    [duplicateControlCandidateRowsById, duplicateControlDraft.rowIds],
  )
  const selectedDuplicateControlRowsQuery = useDuplicateControlRowsByIds(
    missingSelectedDuplicateControlRowIds,
    { enabled: isDuplicateControlModalOpen && duplicateControlCandidates.isReady },
  )
  const {
    duplicateControls,
    duplicateControlCount,
    duplicateControlRegistryFirstItemNumber,
    duplicateControlRegistryLastItemNumber,
    duplicateControlRegistryPageSize,
    duplicateControlRegistryHasMore,
    duplicateControlRegistryLoading,
    duplicateControlRegistryFetching,
    duplicateControlRegistryReady,
    duplicateControlRegistryError,
    loadMoreDuplicateControls,
    setDuplicateControlPageSize,
    saveDuplicateControlMutation,
    deleteDuplicateControlMutation,
  } = useDuplicateControls({
    registryEnabled:
      isDuplicateControlModalOpen &&
      isDuplicateControlRegistryOpen &&
      duplicateControlDraft.rowIds.size === 0,
  })

  const reportContextSourceRows = useMemo(() => {
    const rowsById = new Map<number, WeldRow>()
    const contextRows = [
      ...(lnkWorkflowRowsRequest ? lnkWorkflowRowsQuery.data ?? [] : []),
      ...(pstoWorkflowRowsRequest ? pstoWorkflowRowsQuery.data ?? [] : []),
    ]
    for (const row of contextRows) {
      rowsById.set(Number(row.id), row)
    }
    return [...rowsById.values()]
  }, [
    lnkWorkflowRowsQuery.data,
    lnkWorkflowRowsRequest,
    pstoWorkflowRowsQuery.data,
    pstoWorkflowRowsRequest,
  ])
  const rows = useReportRows(
    reportContextSourceRows,
    [],
    undefined,
    remoteFinalStatusContext,
    otherSettings,
    false,
    activeReport === 'heatTreatment',
  )
  const isLnkRowsContextReady = isRemoteFinalStatusContextReady &&
    lnkWorkflowRowsRequest !== null &&
    lnkWorkflowRowsQuery.isContextReady
  const retryLnkWorkflowRows = lnkWorkflowRowsQuery.isError && !lnkWorkflowRowsQuery.isFetching
    ? () => { void lnkWorkflowRowsQuery.refetch() }
    : undefined
  const lnkRowsUnavailableReason = retryLnkWorkflowRows ? 'Не удалось загрузить доступные стыки.' : 'Загрузка выбранных стыков…'
  const isPstoRowsContextReady = pstoWorkflowRowsRequest !== null &&
    pstoWorkflowRowsQuery.isContextReady &&
    isRemoteFinalStatusContextReady
  const lnkCompositionNotice = getRequestCompositionNotice(lnkWorkflowRowsRequest, lnkWorkflowRowsQuery, managedLnkRequestName, managedLnkRequestDate)
  const pstoCompositionNotice = getRequestCompositionNotice(pstoWorkflowRowsRequest, pstoWorkflowRowsQuery, managedPstoRequestName, managedPstoRequestDate)
  const dispatcherTaskSnapshot = useDispatcherTaskSnapshot({
    dismissedRepeatedJointTaskKeys,
    workspaceOpen: isDispatcherWorkspaceOpen,
    activityEnabled: isServerPagedTab || (activeReport === 'welderStamps' && areWelderTasksVisible) || Boolean(chainRecord),
    enabled: isServerPagedTab || activeReport === 'welderStamps' || Boolean(chainRecord),
  })
  const tableDuplicateKeys = isServerPagedTab && dispatcherTaskSnapshot.data
    ? dispatcherTaskSnapshot.duplicateKeys
    : undefined
  const visibleRepeatedJointTasks = isServerPagedTab
    ? dispatcherTaskSnapshot.repeatedJointTasks
    : []
  const snapshotAdviceTasks = isServerPagedTab || Boolean(chainRecord)
    ? dispatcherTaskSnapshot.adviceRepeatedJointTasks
    : []
  const visibleRepeatedJointTaskGroups = isServerPagedTab
    ? dispatcherTaskSnapshot.repeatedJointTaskGroups
    : []
  const visibleWelderStampExpiryTasks =
    activeReport === 'welderStamps'
      ? dispatcherTaskSnapshot.welderStampExpiryTasks
      : []
  const visibleWelderStampNotificationGroups =
    activeReport === 'welderStamps'
      ? dispatcherTaskSnapshot.welderStampNotificationGroups
      : []
  useEffect(() => {
    const visibleTasks =
      activeReport === 'welderStamps'
        ? visibleWelderStampExpiryTasks
        : visibleRepeatedJointTasks
    const visibleKeys = new Set(visibleTasks.map((task) => task.key))
    setExpandedRepeatedJointTaskKeys((current) => {
      const next = new Set([...current].filter((key) => visibleKeys.has(key)))
      return next.size === current.size ? current : next
    })
  }, [
    activeReport,
    setExpandedRepeatedJointTaskKeys,
    visibleRepeatedJointTasks,
    visibleWelderStampExpiryTasks,
  ])

  const enablePstoRequestState =
    activeReport === 'heatTreatment' ||
    isImportDialogOpen ||
    isPstoRequestModalOpen ||
    isPstoRequestManagerOpen ||
    isPstoResultModalOpen ||
    isPstoResultManagerOpen
  const enablePstoResultState =
    activeReport === 'heatTreatment' || isImportDialogOpen || isPstoResultModalOpen || isPstoResultManagerOpen
  const enableLnkRequestState =
    activeReport === 'lnk' ||
    isImportDialogOpen ||
    isLnkRequestModalOpen ||
    isLnkRequestManagerOpen ||
    isLnkResultModalOpen ||
    isLnkResultManagerOpen ||
    isLnkOfficialityModalOpen ||
    isDuplicateControlModalOpen ||
    Boolean(preHeatTreatmentLnkWorkflowMode) ||
    isPreHeatTreatmentResultManagerOpen
  const enableLnkResultState =
    activeReport === 'lnk' ||
    isImportDialogOpen ||
    isLnkResultModalOpen ||
    isLnkResultManagerOpen ||
    isLnkOfficialityModalOpen ||
    isDuplicateControlModalOpen ||
    Boolean(preHeatTreatmentLnkWorkflowMode) ||
    isPreHeatTreatmentResultManagerOpen
  const {
    heatTreatmentRows,
    availablePstoRequestRows,
    filteredPstoRequestRows,
    filteredAvailablePstoRequestRows,
    lnkRows,
    availableLnkRequestRows,
    readyLnkRequestRows,
    filteredLnkRequestRows,
    filteredAvailableLnkRequestRows,
    filteredReadyLnkRequestRows,
    visibleRows,
  } = usePreparedReportRows({
    activeReport,
    enableHeatTreatmentRows: enablePstoRequestState || enablePstoResultState,
    enableLnkRows: enableLnkRequestState || enableLnkResultState,
    enablePstoRequestRows: enablePstoRequestState,
    enableLnkRequestRows: enableLnkRequestState,
    rows,
    preservedLnkOrderIds,
    pstoRequestSearch,
    lnkRequestSearch,
    controlProcessSettings,
  })
  const {
    chainRows,
    chainTransitions,
    chainEarlyCoilCandidates,
    chainNotice,
    chainRowsError,
    isChainRowsLoading,
    retryChainRows,
  } = useJointChainDialogState({
    chainRecord,
  })
  const needsTaskContext = dispatcherTaskSnapshot.hasMoreTasks
  const taskContextRevision = dispatcherTaskSnapshot.data?.isFresh ? dispatcherTaskSnapshot.data.computedRevision : null
  const chainTaskContext = useDispatcherTaskContext(chainRows, taskContextRevision, Boolean(chainRecord) && needsTaskContext)
  const {
    selectedHeatTreatmentRows,
    selectedLnkRows,
    nextPstoRequestName,
    nextLnkRequestName,
    nextPstoRequestNumber,
    nextLnkRequestNumber,
    pstoRequestOptions,
    pstoRequestManagerOptions,
    managedPstoRequestRows,
    pstoResultRequestOptions,
    lnkRequestOptions,
    lnkRequestManagerOptions,
    lnkRequestExtensionOptions,
    lnkResultRequestOptions,
    managedLnkRequestRows,
    managedLnkRequestMethods,
    nextLnkConclusionName,
    nextPstoDiagramName,
    nextLnkConclusionNumber,
    nextPstoConclusionNumber,
    selectedPstoResultRequestRows,
    pstoResultSelectedRows,
    selectedLnkResultRequestRows,
    lnkResultSelectedRows,
  } = useReportRequestDerivedState({
    enableLnkRequestState,
    enableLnkResultState,
    enablePstoRequestState,
    enablePstoResultState,
    rows,
    heatTreatmentRows,
    lnkRows,
    availablePstoRequestRows,
    availableLnkRequestRows,
    selectedHeatTreatmentIds,
    selectedLnkIds,
    pstoRequestDate,
    lnkRequestDraft,
    pstoResultDraft,
    lnkResultDraft,
    managedPstoRequestName,
    managedPstoRequestDate,
    managedLnkRequestName,
    managedLnkRequestDate,
    requestConclusionSettings,
    lnkWorkflowRequestSummary: lnkWorkflowRequestSummaryQuery.data,
    pstoWorkflowRequestOptions: pstoWorkflowRequestOptionsQuery.data?.options ?? [],
  })
  const {
    lnkRequestMutation,
    lnkRequestExtensionMutation,
    lnkRequestCorrectionMutation,
    lnkRequestManagerMutation,
    lnkResultMutation,
    lnkOfficialityMutation,
    lnkOfficialityPreviewMutation,
    lnkResultReplacementMutation,
    lnkConclusionCorrectionMutation,
    lnkFieldMutation,
  } = useLnkReportMutations({
    controlProcessSettings,
    lnkRows,
    lnkRequestOptions,
    setMessage,
    setLnkNotice,
    onWorkflowCorrectionSaved: () => {
      const destination = workflowRootCauseStackRef.current.at(-1)?.destination
      if (
        destination === 'lnk-request-dialog' ||
        destination === 'lnk-request-manager' ||
        destination === 'lnk-result-manager' ||
        destination === 'lnk-result-dialog'
      ) completeWorkflowRootCause(destination)
    },
    highlightChangedRows,
    setSelectedLnkIds,
    setLnkRequestDraft,
    setLnkRequestNaming,
    setIsLnkRequestModalOpen,
    setManagedLnkRequestName,
    setIsLnkRequestManagerOpen,
    setIsLnkResultModalOpen,
    setLnkResultDraft,
    setLnkOfficialityDraft,
    setIsLnkOfficialityModalOpen,
    resetDismissedRepeatedJointTasks,
    setManagedLnkPendingResultChanges,
    setManagedLnkResultChangeHint,
    setHeatTreatmentFieldEditing,
    defaultLnkRequestNaming,
    defaultLnkConclusionNaming,
  })
  const forcedLnkResultEntry = useMemo(() => {
    const target = currentWorkflowRootCauseAction?.target
    if (
      currentWorkflowRootCauseDestination !== 'lnk-result-manager' ||
      target?.kind !== 'lnk-control' ||
      target.documentPart !== 'request'
    ) return undefined
    const method = LNK_METHODS.find((candidate) => candidate.code === target.methodCode)
    return method ? { rowId: target.rowId, methodKey: method.requestKey } : undefined
  }, [currentWorkflowRootCauseAction, currentWorkflowRootCauseDestination])
  const {
    closeCreateLnkRequestModal,
    handleCreateLnkRequest,
    handleExtendLnkRequest,
    openCreateLnkRequestModal,
    openCreateLnkRequestModalForRow,
    openCreateLnkRequestModalForRows,
    openExtendLnkRequestModal,
    openExtendLnkRequestModalForRows,
    toggleAllLnkRequestRows,
    toggleLnkRequestRow,
  } = useLnkRequestActions({
    controlProcessSettings,
    draft: lnkRequestDraft,
    filteredRows: filteredReadyLnkRequestRows,
    lnkRows,
    naming: lnkRequestNaming,
    nextRequestName: nextLnkRequestName,
    nextRequestNumber: nextLnkRequestNumber,
    requestConclusionSettings,
    selectedRows: selectedLnkRows,
    mutation: lnkRequestMutation,
    extensionMutation: lnkRequestExtensionMutation,
    setDraft: setLnkRequestDraft,
    setIsOpen: setIsLnkRequestModalOpen,
    setMessage,
    setNaming: setLnkRequestNaming,
    setPreservedOrderIds: setPreservedLnkOrderIds,
    setSearch: setLnkRequestSearch,
    setSelectedIds: setSelectedLnkIds,
    setComposerMode: setLnkRequestComposerMode,
    setTargetRequestKey: setLnkRequestTargetKey,
    defaultNaming: defaultLnkRequestNaming,
  })
  const {
    changeManagedLnkRequest,
    clearManagedLnkRequestPosition,
    closeLnkRequestManager,
    deleteManagedLnkRequest,
    openLnkRequestManager,
  } = useManagedLnkRequestActions({
    lnkRows,
    lnkRequestManagerOptions,
    managedLnkRequestName,
    managedLnkRequestDate,
    lnkRequestCorrectionMutation,
    lnkRequestManagerMutation,
    setIsLnkRequestManagerOpen,
    setManagedLnkRequestName,
    setManagedLnkRequestDate,
  })
  const openLnkRequestRegistry = (requestName?: string, requestDate?: string) => {
    if (lnkRequestMutation.isPending || lnkRequestExtensionMutation.isPending) return
    setIsLnkRequestModalOpen(false)
    setLnkWorkflowRequestSearch(requestName ?? '')
    openLnkRequestManager(requestName, requestDate)
  }
  const openCreateLnkRequestFromRegistry = () => {
    if (lnkRequestManagerMutation.isPending || lnkRequestCorrectionMutation.isPending) return
    setIsLnkRequestManagerOpen(false)
    openCreateLnkRequestModal()
  }
  const showSavedJournalRowRef = useRef<((row: WeldRow) => void) | null>(null)
  function followSavedWeldRowInActiveReport(previousRow: WeldRow, savedRow: WeldRow) {
    const updateFilters = (filters: Record<string, string>) =>
      followUpdatedWeldRowFilters(filters, previousRow, savedRow)

    if (activeReport === 'lnk') setLnkFilters(updateFilters)
    else if (activeReport === 'heatTreatment') setHeatTreatmentFilters(updateFilters)
    else if (activeReport === 'weldingJournal') {
      showSavedJournalRowRef.current?.(savedRow)
      setColumnFilters(updateFilters)
    }
  }
  const {
    deleteManyMutation,
    deleteMutation,
    earlyCoilMutation,
    importMutation,
    obsoleteRepeatedJointMutation,
    renameRepeatedJointMutation,
    repeatedJointMutation,
    saveMutation,
  } = useWeldJournalMutations({
    confirmDuplicateWeld: (record, notice) => confirmAction({
      title: `Стык ${record.joint} уже есть на этой линии`,
      itemName: [record.projectTitle, record.subtitleCode, record.line].filter(Boolean).join(' · '),
      description: <><p>Официальных стыков с этим номером на линии — {notice.count}. Проверьте номер перед созданием ещё одной записи.</p>
        <a className="mt-2 inline-block font-medium underline" href={`/journal?editor=${notice.existingId}`} target="_blank" rel="noopener noreferrer">Открыть существующий стык №{notice.existingId} в новой вкладке</a></>,
      confirmLabel: 'Создать дубль',
      cancelLabel: 'Вернуться к вводу',
      tone: 'warning',
    }),
    checkStampsOnServer: !can('references.view'),
    rows,
    editingRecord: editing?.record as WeldRow | undefined,
    welderStamps,
    welderStampSuspensions,
    weldFormStampSelectOptions,
    editingFocusField: editing?.focusField,
    setEditing,
    setMessage,
    onWeldRowSaved: followSavedWeldRowInActiveReport,
    onWorkflowCorrectionSaved: () => completeWorkflowRootCause('weld-form'),
    highlightChangedRows,
    dismissRepeatedJointTask,
  })
  const {
    createRepeatedJoint,
    createEarlyCoil,
    createEarlyCoilFromChain,
    deleteObsoleteRepeatedJoint,
    renameObsoleteRepeatedJoint,
  } = useRepeatedJointTaskActions({
    activeReport,
    systemIndexSettings,
    loadTasks: async () => {
      const result = await dispatcherTaskSnapshot.refetch()
      if (result.error) throw result.error
      return result.data?.repeatedJointTasks ?? []
    },
    repeatedJointMutation,
    earlyCoilMutation,
    obsoleteRepeatedJointMutation,
    renameRepeatedJointMutation,
    setMessage,
  })

  const { weldMassFillMutation, weldReplaceDataMutation } = useReportImportMutations({
    setMessage,
    highlightChangedRows,
  })

  const {
    pstoRequestMutation,
    pstoResultMutation,
    pstoRequestManagerMutation,
    pstoRequestCorrectionMutation,
    pstoResultCorrectionMutation,
    heatTreatmentFieldMutation,
  } = usePstoReportMutations({
    rows,
    heatTreatmentRows,
    pstoRequestOptions,
    setMessage,
    onWorkflowCorrectionSaved: () => {
      const destination = workflowRootCauseStackRef.current.at(-1)?.destination
      if (destination === 'psto-request-manager') completeWorkflowRootCause(destination)
    },
    highlightChangedRows,
    setSelectedHeatTreatmentIds,
    setPstoRequestNaming,
    setPstoRequestSearch,
    setPstoRequestDate,
    setIsPstoRequestModalOpen,
    setIsPstoResultModalOpen,
    setPstoResultDraft,
    setManagedPstoRequestName,
    setIsPstoRequestManagerOpen,
    setHeatTreatmentFieldEditing,
    defaultPstoRequestNaming,
    defaultPstoConclusionNaming,
  })
  useEffect(() => {
    if (!isLnkResultModalOpen && lnkResultMutation.isError) lnkResultMutation.reset()
  }, [isLnkResultModalOpen, lnkResultMutation.isError, lnkResultMutation.reset])
  useEffect(() => {
    if (!isPstoResultModalOpen && pstoResultMutation.isError) pstoResultMutation.reset()
  }, [isPstoResultModalOpen, pstoResultMutation.isError, pstoResultMutation.reset])
  const {
    handleEditRecord,
    saveEditedHeatTreatmentField,
  } = useReportEditActions({
    activeReport,
    heatTreatmentFieldEditing,
    heatTreatmentFieldMutation,
    lnkFieldMutation,
    lnkRequestOptions,
    rows,
    setEditing,
    setHeatTreatmentFieldEditing,
    setRkExposureEditing,
    setMessage,
  })
  const {
    pstoResultAvailableRequestOptions,
    filteredPstoResultRequestOptions,
    pstoResultSearchRows,
    filteredPstoResultRows,
    selectedPstoResultRows,
    systemDocumentCreationPlan: pstoResultSystemDocumentCreationPlan,
    pstoResultSaveBlockReason,
    pstoResultRootCauseActions,
    managedPstoResultRows,
  } = usePstoResultDerivedState({
    heatTreatmentRows,
    pstoResultSelectedRows,
    pstoResultRequestOptions,
    pstoResultRequestSearch,
    selectedPstoResultRequestRows,
    pstoResultDraft,
    nextPstoDiagramName,
    nextPstoConclusionNumber,
    requestConclusionSettings,
    saveCheckSettings,
  })
  const {
    lnkResultAvailableRequestOptions,
    lnkResultSearchRows,
    selectedLnkResultMethods,
    filteredLnkResultRows,
    lnkResultContextReady,
    visibleLnkResultRows,
    selectableVisibleLnkResultRows,
    canBulkToggleLnkResultRows,
    selectedLnkResultRows,
    systemDocumentCreationPlan: lnkResultSystemDocumentCreationPlan,
    lnkResultSaveBlockReason,
    lnkResultRootCauseActions,
    isLnkResultSaveDisabled,
  } = useLnkResultDerivedState({
    controlProcessSettings,
    lnkRows,
    lnkResultSelectedRows,
    lnkResultRequestOptions,
    selectedLnkResultRequestRows,
    lnkResultDraft,
    nextLnkConclusionName,
    nextLnkConclusionNumber,
    requestConclusionSettings,
    saveCheckSettings,
    isLnkResultSaving: lnkResultMutation.isPending,
  })
  const {
    changeLnkResultMethod,
    changeLnkResultRequest,
    closeAddLnkResultModal,
    openAddLnkResultModal,
    openAddLnkResultModalForMethod,
    openAddLnkResultModalForRows: openLnkResultModalForRows,
    openAddLnkResultModalForRow,
    setLnkResultRows,
    toggleAllLnkResultRows,
    toggleLnkResultRow,
  } = useLnkResultActions({
    controlProcessSettings,
    filteredRows: filteredLnkResultRows,
    lnkRows,
    draft: lnkResultDraft,
    mutation: lnkResultMutation,
    setDraft: setLnkResultDraft,
    setIsModalOpen: setIsLnkResultModalOpen,
    setMessage,
    setPreservedOrderIds: setPreservedLnkOrderIds,
    defaultConclusionNaming: defaultLnkConclusionNaming,
  })
  const {
    handleAddLnkResult,
    setLnkResultForRow,
    setLnkResultForRows,
    setLnkResultLayeredControl,
  } = useLnkResultSaveActions({
    controlProcessSettings,
    lnkRows,
    draft: lnkResultDraft,
    selectedRows: selectedLnkResultRows,
    saveBlockReason: isLnkRowsContextReady ? lnkResultSaveBlockReason : lnkRowsUnavailableReason,
    nextConclusionName: nextLnkConclusionName,
    nextConclusionNumber: nextLnkConclusionNumber,
    requestConclusionSettings,
    resultMutation: lnkResultMutation,
    setDraft: setLnkResultDraft,
    setMessage,
  })
  const {
    managedLnkResultRows,
    managedLnkResultMethods,
    managedLnkResultEntries,
    managedLnkPendingResultRows,
  } = useManagedLnkResultDerivedState({
    isOpen: isLnkResultManagerOpen,
    lnkRows,
    managedLnkResultOrderIds,
    managedLnkResultMethodKey,
    managedLnkPendingResultChanges,
    forcedEntry: forcedLnkResultEntry,
  })
  const {
    changeManagedLnkResultMethod,
    clearLnkResult,
    closeLnkResultManager,
    openLnkResultManager,
    renameManagedLnkConclusionForRow,
    replaceLnkResult,
    resetManagedLnkResultChanges,
    saveManagedLnkResultChanges,
    allManagedLnkPendingResultRows,
    isConfirmingResultChanges,
  } = useManagedLnkResultActions({
    isLnkRowsContextReady,
    lnkRows,
    selectedLnkResultRowIds: lnkResultDraft.rowIds,
    managedLnkPendingResultChanges,
    managedLnkPendingResultRows,
    lnkResultReplacementMutation,
    lnkConclusionCorrectionMutation,
    setMessage,
    setIsLnkResultModalOpen,
    setIsLnkResultManagerOpen,
    setManagedLnkResultMethodKey,
    setManagedLnkConclusionDrafts,
    setManagedLnkResultOrderIds,
    setManagedLnkResultTargetKey,
    setManagedLnkResultChangeHint,
    setManagedLnkPendingResultChanges,
  })

  const deletePreHeatTreatmentRequest = async (
    row: WeldRow,
    control: PreHeatTreatmentControlRecord,
  ) => {
    if (!canLeaveLnkResultEditor()) return
    const confirmed = await confirmAction({
      title: 'Удалить заявку НК до ТО',
      itemName: `${String(control.method ?? '').trim()} · ${String(row.joint ?? '-').trim() || '-'}`,
      description: 'Позиция будет удалена из заявки НК до ТО. Другие позиции того же документа сохранятся.',
      warning: 'Сначала нужно удалить результат этого вида НК. Каскадного удаления последующих этапов нет.',
      confirmLabel: 'Удалить заявку',
      tone: 'danger',
    })
    if (!confirmed) return
    await runProtectedDelete('удаление заявки НК до ТО', async () => {
      await preHeatTreatmentResultCorrectionMutation.mutateAsync({
        relationId: control.id,
        expectedVersion: String(row.rowVersion ?? '').trim(),
        stage: 'request',
        action: 'delete',
      })
    })
  }
  const {
    filteredLnkOfficialityRows,
    selectedLnkOfficialityRows,
    lnkOfficialityCounters,
    lnkOfficialitySaveBlockReason,
    isLnkOfficialitySaveDisabled,
  } = useLnkOfficialityDerivedState({
    lnkRows,
    lnkOfficialityDraft,
    isLnkOfficialitySaving: lnkOfficialityMutation.isPending || lnkOfficialityPreviewMutation.isPending,
  })
  const {
    openLnkOfficialityModal,
    closeLnkOfficialityModal,
    toggleLnkOfficialityRow,
    setVisibleLnkOfficialityRowsSelected,
    saveLnkOfficiality,
  } = useLnkOfficialityActions({
    draft: lnkOfficialityDraft,
    filteredRows: filteredLnkOfficialityRows,
    selectedRows: selectedLnkOfficialityRows,
    isSaveDisabled: isLnkOfficialitySaveDisabled,
    mutation: lnkOfficialityMutation,
    previewMutation: lnkOfficialityPreviewMutation,
    setDraft: setLnkOfficialityDraft,
    setIsOpen: setIsLnkOfficialityModalOpen,
    setMessage,
  })
  const filteredDuplicateControlRows = duplicateControlCandidates.rows
  const selectedDuplicateControlRows = useMemo(
    () => {
      const rowsById = new Map<number, WeldRow>([
        ...duplicateControlCandidates.rows.map((row) => [row.id, row] as const),
        ...(selectedDuplicateControlRowsQuery.data ?? []).map((row) => [row.id, row] as const),
      ])
      return [...duplicateControlDraft.rowIds].flatMap((id) => {
        const row = rowsById.get(id)
        return row ? [row] : []
      })
    }, [
      duplicateControlCandidates.rows,
      duplicateControlDraft.rowIds,
      selectedDuplicateControlRowsQuery.data,
    ],
  )
  const selectedDuplicateControlRowsLoading =
    isDuplicateControlModalOpen &&
    duplicateControlDraft.rowIds.size > 0 &&
    (
      !duplicateControlCandidates.isReady ||
      (missingSelectedDuplicateControlRowIds.length > 0 && selectedDuplicateControlRowsQuery.isPending)
    )
  const duplicateControlDialogControls = useMemo(() => {
    if (duplicateControlDraft.rowIds.size === 0) return duplicateControls
    const seen = new Set<number>()
    return selectedDuplicateControlRows.flatMap((row): DuplicateControlRegistryRecord[] =>
      getDuplicateControls(row).flatMap((control) => {
        if (seen.has(control.id)) return []
        seen.add(control.id)
        return [{
          ...control,
          projectTitle: String(row.projectTitle ?? ''),
          subtitleCode: String(row.subtitleCode ?? ''),
          line: String(row.line ?? ''),
          spool: String(row.spool ?? ''),
          joint: String(row.joint ?? ''),
        }]
      }),
    )
  }, [duplicateControlDraft.rowIds.size, duplicateControls, selectedDuplicateControlRows])
  const selectedDuplicateControlRowsError = selectedDuplicateControlRowsQuery.error instanceof Error
    ? selectedDuplicateControlRowsQuery.error.message
    : null
  const duplicateControlSaveBlockReason = selectedDuplicateControlRowsLoading
    ? 'Загружаются выбранные стыки, дождитесь завершения.'
    : selectedDuplicateControlRowsError
      ? `Не удалось загрузить выбранные стыки: ${selectedDuplicateControlRowsError}`
      : selectedDuplicateControlRows.length !== duplicateControlDraft.rowIds.size
        ? 'Один или несколько выбранных стыков больше не существуют. Обновите выбор.'
      : getDuplicateControlSaveBlockReason({
          draft: duplicateControlDraft,
          selectedRows: selectedDuplicateControlRows,
          systemIndexSettings,
        })
  const {
    activeColumnFilters,
    activeFiltersSetter,
    activeTitle,
    registerMinWidth,
    stickyLeft,
  } = useActiveReportLayoutState({
    activeReport,
    columnFilters,
    heatTreatmentFilters,
    lnkFilters,
    navCollapsed,
    setColumnFilters,
    setHeatTreatmentFilters,
    setLnkFilters,
  })
  const { sort: activeReportSort, setSort: setActiveReportSort } = useReportSortState(activeReport)
  const { captureReportContext } = useReportNavigationContext({
    activeReport,
    columnFilters,
    heatTreatmentFilters,
    lnkFilters,
    selectedWeldingJournalIds,
    selectedHeatTreatmentIds,
    selectedLnkIds,
    setColumnFilters,
    setHeatTreatmentFilters,
    setLnkFilters,
    setSelectedWeldingJournalIds,
    setSelectedHeatTreatmentIds,
    setSelectedLnkIds,
  })
  const dispatcherTaskServerFilters = useMemo(
    () => buildDispatcherTaskServerFilters(activeColumnFilters),
    [activeColumnFilters],
  )
  const reportGridQuery = useJournalServerQuery({ enabled: isServerPagedTab, report: isServerPagedTab ? activeReport : 'weldingJournal', columnFilters: dispatcherTaskServerFilters, sort: activeReportSort })
  const reportOutputContext = `${activeReport}:${reportGridQuery.requestedIdentity}`
  const reportOutputScopeRef = useRef({ identity: reportOutputContext, ready: reportGridQuery.rowsReady, generation: 0 })
  const reportOutputGeneration = reportOutputScopeRef.current.generation +
    (reportOutputScopeRef.current.identity === reportOutputContext ? 0 : 1)
  reportOutputScopeRef.current = { identity: reportOutputContext, ready: reportGridQuery.rowsReady, generation: reportOutputGeneration }
  const assertCurrentReportOutput = useCallback(() => {
    if (reportOutputScopeRef.current.generation !== reportOutputGeneration || !reportOutputScopeRef.current.ready) {
      throw new Error('Выборка изменилась. Дождитесь загрузки строк и повторите действие.')
    }
  }, [reportOutputGeneration])
  const pagedReportRows = reportGridQuery.rows
  const tableTaskContext = useDispatcherTaskContext(pagedReportRows, taskContextRevision, isServerPagedTab && needsTaskContext)
  const tableAdviceTasks = needsTaskContext ? tableTaskContext.tasks : snapshotAdviceTasks
  const tableTasksByRow = useDispatcherTasksByRow(pagedReportRows, tableAdviceTasks)
  const adviceRepeatedJointTasks = useMemo(() => [...new Map([
    ...snapshotAdviceTasks, ...tableTaskContext.tasks, ...chainTaskContext.tasks,
  ].map(task => [task.key, task])).values()], [snapshotAdviceTasks, tableTaskContext.tasks, chainTaskContext.tasks])
  const tableDispatcherTaskRowIds = useMemo(
    () =>
      new Set(
        pagedReportRows
          .filter((row) => String(row.activeDispatcherTasks ?? '').trim())
          .map((row) => row.id),
      ),
    [pagedReportRows],
  )
  const tableActionRows = useMemo(() => {
    if (isServerPagedTab && !reportGridQuery.rowsReady) return []
    const byId = new Map((visibleRows as WeldRow[]).map((row) => [row.id, row]))
    for (const row of pagedReportRows) {
      const base = byId.get(row.id)
      byId.set(row.id, isServerPagedTab && (!base || base === row) ? row : { ...base, ...row })
    }
    return [...byId.values()]
  }, [isServerPagedTab, reportGridQuery.rowsReady, visibleRows, pagedReportRows])
  const {
    openAllLnkResultRegistry,
    openLnkResultRegistryForRows,
    openExactLnkResult,
    openAddLnkResultFromRegistry,
    closePreHeatTreatmentResultRegistry,
    openPrimaryLnkRegistryFromPreHeatTreatment,
    switchLnkWorkflowStage,
    openCreateLnkWorkflowRequestForRow,
    openCreateLnkWorkflowRequestForRows,
    openAddLnkWorkflowResultForRow,
    openAddLnkWorkflowResultFromHeader,
  } = useLnkDialogNavigation({
    preHeatTreatmentLnkWorkflowMode,    canLeaveResultEditor: canLeaveLnkResultEditor,
    preHeatTreatmentResultManagerMode,
    preHeatTreatmentResultManagerRowIds,
    setIsPreHeatTreatmentResultManagerOpen,
    setLnkResultRegistryFilter,
    setLnkResultRegistryLimit,
    setLnkResultRegistrySearch,
    setPreHeatTreatmentLnkInitialMethodCode,
    setPreHeatTreatmentLnkWorkflowMode,
    setPreHeatTreatmentResultManagerInitialRelationId,
    setPreHeatTreatmentResultManagerRowIds,
    openPreHeatTreatmentLnkWorkflow,
    openCreateLnkRequestModal,
    openCreateLnkRequestModalForRow,
    openCreateLnkRequestModalForRows,
    openExtendLnkRequestModalForRows,
    openAddLnkResultModal,
    openAddLnkResultModalForRow,
    openAddLnkResultModalForRows: openLnkResultModalForRows,
    closeLnkResultManager,
    openLnkResultManager,
    closePreHeatTreatmentResultRegistryState,
    controlProcessSettings,
    lnkRows,
    openLnkRequestRegistry,
    preHeatTreatmentResultCorrectionMutation,
    setMessage,
    setSelectedLnkIds,
  })
  useEffect(() => {
    const refreshDocumentAssignments = () => {
      if (lnkWorkflowRowsQuery.isEnabled) void lnkWorkflowRowsQuery.refetch()
      if (pstoWorkflowRowsQuery.isEnabled) void pstoWorkflowRowsQuery.refetch()
      if (isServerPagedTab) void reportGridQuery.refetch()
    }
    window.addEventListener(GENERATED_DOCUMENT_STORAGE_EVENT, refreshDocumentAssignments)
    return () => window.removeEventListener(GENERATED_DOCUMENT_STORAGE_EVENT, refreshDocumentAssignments)
  }, [
    isServerPagedTab,
    lnkWorkflowRowsQuery.isEnabled,
    lnkWorkflowRowsQuery.refetch,
    pstoWorkflowRowsQuery.isEnabled,
    pstoWorkflowRowsQuery.refetch,
    reportGridQuery.refetch,
  ])
  const shouldBuildFilteredVisibleRows =
    activeReport === 'weldingJournal' || isImportDialogOpen || isLnkShowMenuOpen || isPstoShowMenuOpen
  const filteredVisibleRows = useMemo(
    () => (shouldBuildFilteredVisibleRows ? filterWeldRowsByColumns(visibleRows as WeldRow[], activeColumnFilters) : []),
    [activeColumnFilters, shouldBuildFilteredVisibleRows, visibleRows],
  )
  const filteredAvailableLnkRequestRowsForSummary = useMemo(
    () => filterWeldRowsByColumns(availableLnkRequestRows, activeColumnFilters),
    [activeColumnFilters, availableLnkRequestRows],
  )
  const filteredAcceptedWdiTotal = useMemo(
    () => (activeReport === 'weldingJournal' ? sumAcceptedWdi(filteredVisibleRows) : 0),
    [activeReport, filteredVisibleRows],
  )
  const loadWeldingJournalPageRows = useCallback(async ({
    columnFilters,
    includeSort,
  }: {
    columnFilters: Record<string, string>
    includeSort: boolean
  }) => {
    const filters = splitReportQuickSearch(columnFilters)
    const result = await listJournalReportRows({
      data: {
        page: 1,
        pageSize: WELD_PAGE_ALL_SIZE,
        includeTotals: false,
        columnFilters: filters.columnFilters,
        ...(filters.search ? { search: filters.search } : {}),
        ...(includeSort && activeReportSort ? { sort: { ...activeReportSort } } : {}),
      },
    })
    return result.rows
  }, [activeReportSort])
  const loadCurrentWeldingJournalRows = useCallback(
    async () => {
      assertCurrentReportOutput()
      const result = await loadWeldingJournalPageRows({
        columnFilters: dispatcherTaskServerFilters,
        includeSort: true,
      })
      assertCurrentReportOutput()
      return result
    },
    [assertCurrentReportOutput, dispatcherTaskServerFilters, loadWeldingJournalPageRows],
  )
  const customDocumentNames = useCustomDocumentNames()
  const generateChecklistDocumentForRows = (documentRows: WeldRow[]) =>
    generateDocumentForRows('checklist', documentRows)
  const generateZniDocumentForRows = (documentRows: WeldRow[]) =>
    generateDocumentForRows('zni', documentRows)
  const generateDocumentFromCurrentFilter = async (
    type: DocumentGenerationRequest['type'], signal?: AbortSignal,
  ) => {
    if (!reportGridQuery.rowsReady && !signal) {
      setMessage('Дождитесь загрузки строк текущей выборки.')
      return
    }
    setIsWeldingJournalGenerateMenuOpen(false)
    setMessage('Загружаем стыки текущего фильтра для формирования документа…')
    try {
      const documentRows = await loadCurrentWeldingJournalRows()
      if (signal?.aborted) return
      assertCurrentReportOutput()
      setMessage(null)
      generateDocumentForRows(type, documentRows)
    } catch (error) {
      if (reportOutputScopeRef.current.generation !== reportOutputGeneration) return
      setMessage(error instanceof Error ? error.message : 'Не удалось загрузить стыки для формирования документа.')
    }
  }
  const generateChecklistDocument = () => void generateDocumentFromCurrentFilter('checklist')
  const generateZniDocument = () => void generateDocumentFromCurrentFilter('zni')
  const loadLnkOutputRows = useCallback((kind: LnkOutputRowsKind, fields?: WeldField[], signal?: AbortSignal) => loadReportOutputSnapshot({
    report: 'lnk', kind, fieldKeys: fields?.map(field => field.key),
    ...(kind === 'current' ? { columnFilters: dispatcherTaskServerFilters, sort: activeReportSort } : {}),
  }, signal), [dispatcherTaskServerFilters, activeReportSort])
  const loadPstoOutputRows = useCallback((kind: PstoOutputRowsKind, fields?: WeldField[], signal?: AbortSignal) => loadReportOutputSnapshot({
    report: 'heatTreatment', kind, fieldKeys: fields?.map(field => field.key),
    ...(kind === 'current' ? { columnFilters: dispatcherTaskServerFilters, sort: activeReportSort } : {}),
  }, signal), [dispatcherTaskServerFilters, activeReportSort])
  const loadWeldingJournalOutputRows = useCallback((kind: WeldingJournalOutputRowsKind, fields?: WeldField[], signal?: AbortSignal) => loadReportOutputSnapshot({
    report: 'weldingJournal', kind, fieldKeys: fields?.map(field => field.key),
    ...(kind === 'current' ? { columnFilters: dispatcherTaskServerFilters, sort: activeReportSort } : {}),
  }, signal), [dispatcherTaskServerFilters, activeReportSort])
  const reportExportFieldsRef = useRef<WeldReportExportFieldsRef['current']>(null)
  const {
    reportPreviewProps,
    openLnkConclusionsReport,
    openLnkCurrentReport,
    openLnkToRequestReport,
    openLnkWaitingNkReport,
    openLnkWaitingRepairReport,
    openPstoCurrentReport,
    openPstoResultsReport,
    openPstoWaitingRequestReport,
    openWeldingJournalCurrentReport,
    openWeldingJournalSystemReport,
    openWeldingJournalWaitingControlReport,
    openWeldingJournalWaitingRepairReport,
    openWeldingJournalWaitingRequestReport,
    openWeldingJournalWaitingWeldReport,
  } = useReportOutputActions({
    activeReport, canExport: can(activeReport === 'lnk' ? 'lnk.export' : activeReport === 'heatTreatment' ? 'psto.export' : 'welding.export'),
    outputContext: `${activeReport}:${reportGridQuery.selectionIdentity}`,
    currentRowsReady: reportGridQuery.rowsReady,
    reportExportFieldsRef,
    loadLnkRows: loadLnkOutputRows,
    loadPstoRows: loadPstoOutputRows,
    loadWeldingJournalRows: loadWeldingJournalOutputRows,
    setIsLnkShowMenuOpen,
    setIsPstoShowMenuOpen,
    setIsWeldingJournalShowMenuOpen,
    setMessage,
  })
  useReportModalSyncEffects({
    controlProcessSettings,
    availableLnkRequestRows,
    availablePstoRequestRows,
    heatTreatmentRows,
    isLnkRowsContextReady,
    isLnkRequestModalOpen,
    isLnkResultManagerOpen,
    isLnkResultModalOpen,
    isPstoRowsContextReady: isPstoRowsContextReady && !isPstoRequestManagerOpen,
    isPstoRequestModalOpen,
    isPstoResultModalOpen,
    lnkRows,
    managedLnkResultMethodKey,
    managedLnkResultMethods,
    pstoResultRequestOptions,
    setLnkResultDraft,
    setManagedLnkResultMethodKey,
    setPstoResultDraft,
    setSelectedHeatTreatmentIds,
    setSelectedLnkIds,
  })

  const {
    changeManagedPstoRequest,
    changePstoResultRequest,
    clearManagedPstoRequestPosition,
    closeAddPstoResultModal,
    closeCreatePstoRequestModal,
    deleteManagedPstoRequest,
    deleteManagedPstoResult,
    handleAddPstoResult,
    openCreatePstoRequestModal,
    openCreatePstoRequestModalForRow,
    openPstoRequestManager,
    openPstoResultManager,
    openPstoResultManagerForRows,
    renameManagedPstoDiagram,
    setPstoResultRows,
    submitCreatePstoRequest,
    toggleAllPstoRequestRows,
    toggleAllPstoResultRows,
    togglePstoRequestRow,
    togglePstoResultRow,
  } = usePstoReportActions({
    rows,
    heatTreatmentRows,
    filteredAvailablePstoRequestRows,
    filteredPstoResultRows,
    managedPstoRequestName,
    managedPstoRequestDate,
    nextPstoDiagramName,
    nextPstoRequestName,
    nextPstoRequestNumber,
    nextPstoConclusionNumber,
    requestConclusionSettings,
    pstoRequestManagerOptions,
    pstoRequestDate,
    pstoRequestNaming,
    pstoResultDraft,
    pstoResultSaveBlockReason,
    selectedHeatTreatmentRows,
    selectedPstoResultRows,
    saveCheckSettings,
    pstoRequestCorrectionMutation,
    pstoRequestManagerMutation,
    pstoRequestMutation,
    pstoResultCorrectionMutation,
    pstoResultMutation,
    setIsPstoRequestManagerOpen,
    setIsPstoRequestModalOpen,
    setIsPstoResultManagerOpen,
    setIsPstoResultModalOpen,
    setManagedPstoRequestName,
    setManagedPstoRequestDate,
    setMessage,
    setPstoRequestDate,
    setPstoRequestNaming,
    setPstoRequestSearch,
    setPstoResultDraft,
    setPstoResultRequestSearch,
    setSelectedHeatTreatmentIds,
    defaultRequestNaming: defaultPstoRequestNaming,
    defaultConclusionNaming: defaultPstoConclusionNaming,
  })
  const {
    openChainBaseInCurrentReport,
    openChainRowInCurrentReport,
    openLineInDispatcher,
    openLinkedReportRow,
    openRepeatedJointTaskPicture,
    openRowsInReport,
    showRepeatedJointTask,
  } = useJointChainActions({
    activeReport,
    setActiveReport,
    setChainRecord,
    openChainPicture,
    setColumnFilters,
    setHeatTreatmentFilters,
    setLnkFilters,
    setMessage,
    onBeforeReportNavigation: captureReportContext,
  })

  const { changeActiveReport: changeActiveReportUnsafe } = useReportChangeActions({
    setActiveReport,
    setEditing,
  })

  async function changeActiveReport(report: Parameters<typeof changeActiveReportUnsafe>[0]) {
    setMessage(null)
    captureReportContext(report)
    changeActiveReportUnsafe(report)
  }

  const openDuplicateControlModal = () => {
    if (selectedLnkIds.size > DUPLICATE_CONTROL_MASS_SELECTION_LIMIT) {
      setMessage(DUPLICATE_CONTROL_MASS_SELECTION_ERROR)
      return
    }
    const initialRowIds = selectedLnkIds.size > 0 ? new Set(selectedLnkIds) : new Set<number>()
    setIsDuplicateControlRegistryOpen(false)
    setDuplicateControlDraft({
      ...createEmptyDuplicateControlDraft(),
      rowIds: initialRowIds,
    })
    setIsDuplicateControlModalOpen(true)
  }

  const openDuplicateControlModalForRow = useCallback((row: WeldRow) => {
    setIsDuplicateControlRegistryOpen(false)
    setDuplicateControlDraft({
      ...createEmptyDuplicateControlDraft(),
      rowIds: new Set([row.id]),
      search: String(row.joint ?? ''),
    })
    setIsDuplicateControlModalOpen(true)
  }, [setDuplicateControlDraft])

  const closeDuplicateControlModal = () => {
    setIsDuplicateControlModalOpen(false)
    setIsDuplicateControlRegistryOpen(false)
    setIsSelectingDuplicateControlRows(false)
    setDuplicateControlDraft(createEmptyDuplicateControlDraft())
  }

  const toggleDuplicateControlRow = (rowId: number) => {
    if (!duplicateControlDraft.rowIds.has(rowId) &&
      duplicateControlDraft.rowIds.size >= DUPLICATE_CONTROL_MASS_SELECTION_LIMIT) {
      setMessage(DUPLICATE_CONTROL_MASS_SELECTION_ERROR)
      return
    }
    setDuplicateControlDraft((current) => {
      if (current.id) return current
      const rowIds = new Set(current.rowIds)
      if (rowIds.has(rowId)) rowIds.delete(rowId)
      else if (rowIds.size < DUPLICATE_CONTROL_MASS_SELECTION_LIMIT) rowIds.add(rowId)
      return { ...current, rowIds }
    })
  }

  const setVisibleDuplicateControlRowsSelected = async (selected: boolean) => {
    if (duplicateControlDraft.id || isSelectingDuplicateControlRows) return
    const search = duplicateControlDraft.search.trim()
    if (!selected && !search) {
      setDuplicateControlDraft((current) => current.id ? current : { ...current, rowIds: new Set() })
      return
    }
    if (selected && search === debouncedDuplicateControlSearch.trim() &&
      duplicateControlCandidates.totalCount > DUPLICATE_CONTROL_MASS_SELECTION_LIMIT) {
      setMessage(DUPLICATE_CONTROL_MASS_SELECTION_ERROR)
      return
    }

    setIsSelectingDuplicateControlRows(true)
    try {
      const rowIdsForSearch = await listDuplicateControlCandidateIds({ data: { search } })
      if (selected) {
        const combinedIds = new Set([...duplicateControlDraft.rowIds, ...rowIdsForSearch])
        if (combinedIds.size > DUPLICATE_CONTROL_MASS_SELECTION_LIMIT) {
          throw new Error(DUPLICATE_CONTROL_MASS_SELECTION_ERROR)
        }
      }
      setDuplicateControlDraft((current) => {
        if (current.id || current.search.trim() !== search) return current
        const rowIds = new Set(current.rowIds)
        for (const rowId of rowIdsForSearch) {
          if (selected) rowIds.add(rowId)
          else rowIds.delete(rowId)
        }
        if (rowIds.size > DUPLICATE_CONTROL_MASS_SELECTION_LIMIT) return current
        return { ...current, rowIds }
      })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось изменить выбор найденных стыков.')
    } finally {
      setIsSelectingDuplicateControlRows(false)
    }
  }

  const toggleDuplicateControlMethod = (method: DuplicateControlMethod) => {
    if (!isDuplicateControlMethod(method)) return
    setDuplicateControlDraft((current) => {
      if (current.id && !current.methods.has(method)) return current
      const methods = new Set(current.methods)
      if (methods.has(method)) methods.delete(method)
      else methods.add(method)
      return { ...current, methods }
    })
  }

  const editDuplicateControl = async (control: DuplicateControlRecord) => {
    if (!isDuplicateControlMethod(control.method)) {
      setMessage(DUPLICATE_CONTROL_METHOD_ERROR)
      return
    }
    if (!(await requireEditPassword('редактирование дубль-контроля'))) return
    setDuplicateControlDraft({
      id: control.id,
      expectedVersion: String(control.version ?? ''),
      rowIds: new Set([control.weldJointId]),
      methods: new Set([control.method]),
      result: control.result,
      controlDate: control.controlDate,
      conclusion: control.conclusion,
      conclusionDate: control.conclusionDate,
      search: '',
    })
    setIsDuplicateControlModalOpen(true)
  }

  const saveDuplicateControl = async () => {
    if (duplicateControlSaveBlockReason || saveDuplicateControlMutation.isPending) return
    if (!(await requireEditPassword(duplicateControlDraft.id ? 'сохранение дубль-контроля' : 'создание дубль-контроля'))) return
    const methods = Array.from(duplicateControlDraft.methods)
    const result = duplicateControlDraft.result
    if (!result) return
    const payloads = selectedDuplicateControlRows.flatMap((row) =>
      methods.map((method) => ({
        id: duplicateControlDraft.id,
        expectedVersion: duplicateControlDraft.expectedVersion,
        weldJointId: row.id,
        method,
        result,
        controlDate: duplicateControlDraft.controlDate,
        conclusion: duplicateControlDraft.conclusion,
        conclusionDate: duplicateControlDraft.conclusionDate,
      })),
    )

    await saveDuplicateControlMutation.mutateAsync(payloads)
    if (workflowRootCauseStackRef.current.at(-1)?.destination === 'duplicate-control') {
      completeWorkflowRootCause('duplicate-control')
    } else {
      closeDuplicateControlModal()
    }
    setMessage(duplicateControlDraft.id ? 'Дубль-контроль обновлен' : `Дубль-контроль внесен: ${payloads.length}`)
  }

  const deleteDuplicateControlRecord = async (control: DuplicateControlRecord) => {
    if (!(await requireDeletePassword('удаление дубль-контроля'))) return
    const confirmed = await confirmAction({
      title: 'Удалить дубль-контроль',
      itemName: `${control.method} · ${control.result}`,
      description: 'Запись дубль-контроля будет удалена. Если она влияла на итоговый статус или диспетчер, расчет обновится после удаления.',
      warning: 'Это действие нельзя отменить.',
      confirmLabel: 'Удалить',
      tone: 'danger',
    })
    if (!confirmed) return
    await deleteDuplicateControlMutation.mutateAsync({
      id: control.id,
      expectedVersion: String(control.version ?? ''),
    })
    if (workflowRootCauseStackRef.current.at(-1)?.destination === 'duplicate-control') {
      completeWorkflowRootCause('duplicate-control')
    }
    setMessage('Дубль-контроль удален')
  }

  async function runProtectedEdit<T>(actionLabel: string, action: () => T | Promise<T>) {
    try {
      if (!(await requireEditPassword(actionLabel))) return undefined
      return await action()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `Не удалось выполнить действие «${actionLabel}».`)
      return undefined
    }
  }

  async function runProtectedImport(actionLabel: string, action: () => void | Promise<void>) {
    if (!(await requireImportPassword(actionLabel))) return false
    await action()
    return true
  }

  async function runProtectedDelete(actionLabel: string, action: () => void | Promise<void>) {
    try {
      if (!(await requireDeletePassword(actionLabel))) return
      await action()
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `Не удалось выполнить действие «${actionLabel}».`)
    }
  }

  function runProtectedLnkResultChanges(changes: Record<string, unknown>, stage: string, action: () => void | Promise<void>) {
    const values = Object.values(changes)
    const save = () => values.includes(null) ? runProtectedDelete(`удаление результатов ${stage}`, action) : action()
    return values.some(value => value !== null)
      ? runProtectedEdit(`сохранение изменений результатов ${stage}`, save)
      : save()
  }

  async function handleProtectedEditRecord(row: WeldRow, fieldKey?: Parameters<typeof handleEditRecord>[1]) {
    const returnPageScrollPosition = getPageScrollPosition()
    await runProtectedEdit('редактирование стыка', async () => {
      const fullRecord = await getWeldJointById({ data: { id: row.id } })
      if (!fullRecord) {
        setMessage('Стык больше не найден. Обновите отчет и повторите действие.')
        return
      }
      handleEditRecord(fullRecord, fieldKey, returnPageScrollPosition)
    })
  }

  async function openWeldEditorFromJointPicture(row: WeldRow) {
    await runProtectedEdit('редактирование стыка', async () => {
      const fullRecord = await getWeldJointById({ data: { id: row.id } })
      if (!fullRecord) {
        setMessage('Стык больше не найден. Обновите картину стыка и повторите действие.')
        return
      }
      setChainRecord(null)
      // Editing from a drawing stays above it, retaining the PDF camera and
      // unsaved overlay. The successful mutation refreshes its joint states.
      if (activeReport !== 'lineSchemes') {
        captureReportContext('weldingJournal')
        setColumnFilters(buildExactJointFilters(fullRecord))
        setActiveReport('weldingJournal', { editor: String(fullRecord.id) })
      }
      setEditing({ record: fullRecord })
    })
  }

  async function deleteWeldRowById(id: number, sourceRows: readonly WeldRow[] = tableActionRows) {
    const row = sourceRows.find(candidate => candidate.id === id)
    const target = row && captureWeldRowDeletionTargets([id], [row])?.[0]
    if (!target) {
      setMessage('Открытые данные устарели. Обновите отчет и повторите удаление.')
      return
    }
    if (!(await requireDeletePassword('удаление стыка'))) return
    const confirmed = await confirmAction({
      title: 'Удалить стык',
      itemName: row ? `${String(row.line ?? '-')} · ${String(row.joint ?? '-')}` : 'Запись стыка',
      description: 'Запись будет удалена из сварочного журнала.',
      warning: 'Связанные данные по этому стыку могут стать неактуальными. Это действие нельзя отменить.',
    })
    if (confirmed) deleteMutation.mutate(target)
  }

  async function deleteWeldRowsByIds(ids: number[], sourceRows: readonly WeldRow[] = tableActionRows) {
    const rowIds = Array.from(new Set(ids)).filter(Number.isFinite)
    if (rowIds.length === 0) return
    if (rowIds.length === 1) {
      await deleteWeldRowById(rowIds[0], sourceRows)
      return
    }

    const targets = captureWeldRowDeletionTargets(rowIds, sourceRows)
    if (!targets) {
      setMessage('Открытые данные устарели. Обновите отчет и повторите удаление.')
      return
    }
    if (!(await requireDeletePassword('удаление выбранных стыков'))) return
    const confirmed = await confirmAction({
      title: 'Удалить выбранные стыки',
      itemName: `${rowIds.length} стыков`,
      description: 'Выбранные записи будут удалены из сварочного журнала.',
      warning: 'Связанные данные по этим стыкам могут стать неактуальными. Это действие нельзя отменить.',
    })
    if (!confirmed) return

    try {
      await deleteManyMutation.mutateAsync(targets)
      setSelectedWeldingJournalIds((current) => new Set([...current].filter((id) => !rowIds.includes(id))))
      setSelectedLnkIds((current) => new Set([...current].filter((id) => !rowIds.includes(id))))
      setSelectedHeatTreatmentIds((current) => new Set([...current].filter((id) => !rowIds.includes(id))))
      setMessage(`Удалено стыков: ${rowIds.length}`)
    } catch {
      // Текст ошибки уже показывает deleteMutation.onError.
    }
  }

  const openPercentageLineStampRows = (filter: PercentageLineStampFilter) => {
    captureReportContext('weldingJournal')
    setActiveReport('weldingJournal')
    setChainRecord(null)
    setEditing(null)
    setColumnFilters(buildPercentageLineStampFilters(filter))
    setMessage(`Показаны стыки клейма ${filter.stamp} на линии ${filter.line}.`)
  }

  const openReportRowIds = (
    rowIds: number[],
    targetReport: 'weldingJournal' | 'lnk' | 'heatTreatment',
    messageText?: string,
  ) => {
    const uniqueRowIds = Array.from(new Set(rowIds.map(Number))).filter(Number.isFinite)
    if (uniqueRowIds.length === 0) return
    captureReportContext(targetReport)
    setActiveReport(targetReport)
    setChainRecord(null)
    setEditing(null)
    if (targetReport === 'lnk') setLnkFilters(buildRowIdListFilters(uniqueRowIds))
    else if (targetReport === 'heatTreatment') setHeatTreatmentFilters(buildRowIdListFilters(uniqueRowIds))
    else setColumnFilters(buildRowIdListFilters(uniqueRowIds))
    setMessage(messageText || `Показано стыков: ${uniqueRowIds.length}.`)
  }

  const openWeldRowIds = (rowIds: number[], messageText?: string) =>
    openReportRowIds(rowIds, 'weldingJournal', messageText)

  const openGeneratedDocumentRows = (
    rowIds: number[],
    documentTitle: string,
    targetReport: 'weldingJournal' | 'lnk' | 'heatTreatment' = 'weldingJournal',
  ) => {
    const uniqueRowIds = Array.from(new Set(rowIds)).filter(Number.isFinite)
    if (targetReport === 'lnk') {
      captureReportContext('lnk')
      setActiveReport('lnk')
      setChainRecord(null)
      setEditing(null)
      setLnkFilters(buildRowIdListFilters(uniqueRowIds))
      setMessage(`Показаны стыки системного документа ЛНК «${documentTitle}»: ${uniqueRowIds.length}.`)
      return
    }
    if (targetReport === 'heatTreatment') {
      captureReportContext('heatTreatment')
      setActiveReport('heatTreatment')
      setChainRecord(null)
      setEditing(null)
      setHeatTreatmentFilters(buildRowIdListFilters(uniqueRowIds))
      setMessage(`Показаны стыки системного документа ПСТО «${documentTitle}»: ${uniqueRowIds.length}.`)
      return
    }
    openWeldRowIds(
      uniqueRowIds,
      `Показаны стыки ЖСР «${documentTitle}»: ${uniqueRowIds.length}. Строки документа выделены зеленым.`,
    )
    highlightChangedRows(uniqueRowIds.map((id) => ({ id })))
  }

  const openDocumentJointHistory = (rowId: number) => {
    updateWorkspace({ joint: String(rowId), jointTab: 'joint' })
  }


  const filterLineInCurrentReport = (row: WeldRow) => {
    setChainRecord(null)
    setEditing(null)
    activeFiltersSetter(buildLineFilters(row))
    setMessage(`Показана линия ${String(row.line ?? '-')} в текущем отчете.`)
  }

  function openAllPstoHistory(panel: 'requests' | 'history' = 'history') {
    historyPanel.current = panel
    openAllPstoRows()
  }

  function openSelectedPstoHistory(rows: readonly WeldRow[], panel: 'requests' | 'history' = 'history') {
    historyPanel.current = panel
    setIsPstoResultRegistryAll(false)
    openPstoResultManagerForRows(rows)
  }

  const openPstoHistoryFromDialog = (row: WeldRow) => {
    openPstoHistoryRowsFromDialog([row])
  }

  const openPstoHistoryRowsFromDialog = (rowsToOpen: readonly WeldRow[]) => {
    if (!canLeaveLnkResultEditor()) return
    setIsLnkRequestModalOpen(false)
    setIsLnkRequestManagerOpen(false)
    setIsLnkResultModalOpen(false)
    setIsLnkResultManagerOpen(false)
    setIsPreHeatTreatmentResultManagerOpen(false)
    setPreHeatTreatmentLnkWorkflowMode(null)
    setIsPstoRequestModalOpen(false)
    setIsPstoRequestManagerOpen(false)
    setIsPstoResultModalOpen(false)
    setIsPstoResultManagerOpen(false)
    setTvmtWorkflowMode(null)
    setPstoRepeatWorkflowMode(null)
    openSelectedPstoHistory(rowsToOpen)
  }

  useReportModalEscapeKey({
    isReportModalOpen,
    isDispatcherWorkspaceOpen,
    isPstoRequestManagerOpen,
    isPstoResultManagerOpen,
    isLnkRequestManagerOpen,
    isLnkResultManagerOpen,
    isPreHeatTreatmentWorkflowOpen: Boolean(preHeatTreatmentLnkWorkflowMode),
    isPreHeatTreatmentResultManagerOpen,
    isTvmtWorkflowOpen: Boolean(tvmtWorkflowMode),
    isPstoRepeatWorkflowOpen: Boolean(pstoRepeatWorkflowMode),
    isPstoLineProgramOpen,
    isRkExposureModalOpen: Boolean(rkExposureEditing),
    isPstoResultModalOpen,
    isPstoRequestModalOpen,
    isLnkOfficialityModalOpen,
    isDuplicateControlModalOpen,
    isLnkResultModalOpen,
    isLnkRequestModalOpen,
    isReportImportModalOpen: isImportDialogOpen,
    canClosePstoRequestManager: !pstoRequestManagerMutation.isPending && !pstoRequestCorrectionMutation.isPending,
    canClosePstoResultManager:
      !pstoResultCorrectionMutation.isPending &&
      !pstoCycleCorrectionMutation.isPending &&
      !pstoTvmtCorrectionWithLaterCycleRemovalMutation.isPending,
    canCloseLnkRequestManager: !lnkRequestManagerMutation.isPending && !lnkRequestCorrectionMutation.isPending,
    canCloseLnkResultManager:
      !isConfirmingResultChanges &&
      !lnkResultReplacementMutation.isPending &&
      !lnkConclusionCorrectionMutation.isPending,
    canClosePreHeatTreatmentResultManager: !preHeatTreatmentResultCorrectionMutation.isPending && !preHeatTreatmentResultEdits.isPending,
    canCloseRkExposureModal: !rkExposureMutation.isPending,
    onClosePstoRequestManager: () => setIsPstoRequestManagerOpen(false),
    onClosePstoResultManager: closePstoResultManager,
    onCloseLnkRequestManager: () => setIsLnkRequestManagerOpen(false),
    onCloseLnkResultManager: closeLnkResultManager,
    onClosePreHeatTreatmentWorkflow: () => setPreHeatTreatmentLnkWorkflowMode(null),
    onClosePreHeatTreatmentResultManager: preHeatTreatmentResultEdits.discardAndClose,
    onCloseTvmtWorkflow: () => setTvmtWorkflowMode(null),
    onClosePstoRepeatWorkflow: () => setPstoRepeatWorkflowMode(null),
    onClosePstoLineProgram: () => setIsPstoLineProgramOpen(false),
    onCloseRkExposureModal: () => setRkExposureEditing(null),
    onClosePstoResultModal: closeAddPstoResultModal,
    onClosePstoRequestModal: closeCreatePstoRequestModal,
    onCloseLnkOfficialityModal: closeLnkOfficialityModal,
    onCloseDuplicateControlModal: closeDuplicateControlModal,
    onCloseLnkResultModal: closeAddLnkResultModal,
    onCloseLnkRequestModal: closeCreateLnkRequestModal,
    onCloseReportImportModal: () => setIsImportDialogOpen(false),
    onCloseDispatcherWorkspace: () => setIsDispatcherWorkspaceOpen(false),
  })

  const dispatcherTaskCardProps = createDispatcherTaskCardHandlers({
    activeReport,
    isTaskExpanded: isRepeatedJointTaskExpanded,
    onToggleDetails: toggleRepeatedJointTaskDetails,
    onShowTask: showRepeatedJointTask,
    onOpenTaskPicture: openRepeatedJointTaskPicture,
    onOpenTaskOfficiality: openDispatcherTaskOfficiality,
    onCreateTask: createRepeatedJoint,
    onCreateEarlyCoil: (task) => runProtectedEdit('досрочная врезка катушки', () => createEarlyCoil(task)),
    onDeleteTask: (task) => runProtectedDelete('удаление повторного стыка', () => deleteObsoleteRepeatedJoint(task)),
    onRenameTask: (task) => runProtectedEdit('переименование стыка', () => renameObsoleteRepeatedJoint(task)),
    onAcceptPercentageLineTask: acceptPercentageLineTask,
    onEditPercentageLineTaskStamp: (task) => runProtectedEdit('редактирование клейма стыка', () => editPercentageLineTaskStamp(task)),
    onSuspendPercentageLineWelder: (task) =>
      runProtectedEdit('добавление отстранения сварщика', () => openWelderSuspensionFromPercentageLineTask(task)),
    onRunTaskAction: (task, actionId) => {
      void runDispatcherTaskAction(task.row, task, actionId)
    },
    isCreatePending: repeatedJointMutation.isPending,
    isEarlyCoilPending: earlyCoilMutation.isPending,
    isDeletePending: obsoleteRepeatedJointMutation.isPending,
    isRenamePending: renameRepeatedJointMutation.isPending,
  })

  const rowActionHandlers = createReportRowActionHandlers({
    openCreatePstoRequestModalForRow: (row) => {
      setSelectedHeatTreatmentIds(new Set([row.id]))
      openPstoRepeatWorkflow('request')
    },
    openAddPstoResultModalForRow: (row) => {
      setSelectedHeatTreatmentIds(new Set([row.id]))
      openPstoRepeatWorkflow('result')
    },
    openCreateLnkRequestModalForRow: openCreateLnkWorkflowRequestForRow,
    openAddLnkResultModalForRow: openAddLnkWorkflowResultForRow,
  })

  const openLnkOfficialityModalForRow = (
    row: WeldRow,
    officiality: 'official' | 'unofficial' | '' = '',
  ) => {
    setLnkOfficialityDraft({
      rowIds: new Set([row.id]),
      search: String(row.joint ?? row.line ?? ''),
      officiality,
    })
    setIsLnkOfficialityModalOpen(true)
  }

  const openLnkOfficialityWorkflowForRow = (
    row: WeldRow,
    officiality: 'official' | 'unofficial',
  ) => {
    captureReportContext('lnk')
    setChainRecord(null)
    setActiveReport('lnk', { panel: 'officiality', rowId: String(row.id), officiality })
    openLnkOfficialityModalForRow(row, officiality)
    setMessage(
      `Стык ${String(row.joint ?? '-')} выбран в окне официальности ЛНК.`,
    )
  }

  const areRowsOnSameLine = (selectedRows: WeldRow[]) => {
    if (selectedRows.length <= 1) return true
    const first = selectedRows[0]
    return selectedRows.every(
      (selectedRow) =>
        String(selectedRow.projectTitle ?? '').trim() === String(first.projectTitle ?? '').trim() &&
        String(selectedRow.subtitleCode ?? '').trim() === String(first.subtitleCode ?? '').trim() &&
        String(selectedRow.line ?? '').trim() === String(first.line ?? '').trim(),
    )
  }

  const filterRowsLineInCurrentReport = (selectedRows: WeldRow[]) => {
    if (selectedRows.length === 0) return
    if (!areRowsOnSameLine(selectedRows)) {
      setMessage('Выбранные стыки относятся к разным линиям')
      return
    }
    filterLineInCurrentReport(selectedRows[0])
  }

  const filterSelectedRowsInCurrentReport = (selectedRows: WeldRow[]) => {
    const rowIds = selectedRows.map((selectedRow) => selectedRow.id)
    if (rowIds.length === 0) return
    activeFiltersSetter({
      ...activeColumnFilters,
      ...buildRowIdListFilters(rowIds),
    } as typeof activeColumnFilters)
    setMessage(`Показаны выбранные стыки: ${rowIds.length}.`)
  }

  const filterSystemDocumentRowsInCurrentReport = async (
    reference: SystemDocumentReference,
  ) => {
    setMessage(`Загружаем стыки документа «${reference.title}»...`)
    try {
      const { loadSystemDocumentRows } = await import('@/lib/system-document-storage')
      const documentRows = await loadSystemDocumentRows(reference)
      const rowIds = Array.from(new Set(documentRows.map((documentRow) => documentRow.id)))
        .filter(Number.isFinite)
      if (rowIds.length === 0) {
        setMessage(`В документе «${reference.title}» больше нет стыков.`)
        return
      }
      activeFiltersSetter(buildRowIdListFilters(rowIds) as typeof activeColumnFilters)
      setMessage(`Показаны все стыки документа «${reference.title}»: ${rowIds.length}.`)
    } catch (reason) {
      setMessage(
        reason instanceof Error
          ? reason.message
          : `Не удалось загрузить стыки документа «${reference.title}».`,
      )
    }
  }

  const activeSelectedRowIds =
    activeReport === 'lnk'
      ? selectedLnkIds
      : activeReport === 'heatTreatment'
        ? selectedHeatTreatmentIds
        : selectedWeldingJournalIds
  const openPreHeatTreatmentAction = (action: PreHeatTreatmentAction, rowIds: number[]) => {
    if (!rowIds.length) return
    const definition = PRE_HEAT_ACTIONS.find(item => item.action === action)!
    if (!can(definition.permission)) {
      setMessage('Недостаточно прав для этого действия. Обратитесь к администратору.')
      return
    }
    // Marking belongs to the welding journal, even when opened from LNK.
    // The preview/save additionally check the rights for actual fill/removal.
    if (action === 'fill') setPreHeatTreatmentFillRowIds(rowIds)
    else setPreHeatTreatmentBatch({ rowIds, required: action === 'enable' })
  }
  const setActiveSelectedRowIds =
    activeReport === 'lnk'
      ? setSelectedLnkIds
      : activeReport === 'heatTreatment'
        ? setSelectedHeatTreatmentIds
        : setSelectedWeldingJournalIds

  const openPstoResultModalForRows = (selectedRows: WeldRow[]) => {
    setSelectedHeatTreatmentIds(new Set(selectedRows.map((selectedRow) => selectedRow.id)))
    openPstoRepeatWorkflow('result')
  }

  const openLnkOfficialityModalForRows = (selectedRows: WeldRow[]) => {
    if (selectedRows.length <= 1) {
      openLnkOfficialityModalForRow(selectedRows[0])
      return
    }
    setLnkOfficialityDraft({
      rowIds: new Set(selectedRows.map((selectedRow) => selectedRow.id)),
      search: '',
      officiality: '',
    })
    setIsLnkOfficialityModalOpen(true)
  }

  const openDuplicateControlModalForRows = (selectedRows: WeldRow[]) => {
    if (selectedRows.length <= 1) {
      openDuplicateControlModalForRow(selectedRows[0])
      return
    }
    setDuplicateControlDraft({
      ...createEmptyDuplicateControlDraft(),
      rowIds: new Set(selectedRows.map((selectedRow) => selectedRow.id)),
    })
    setIsDuplicateControlModalOpen(true)
  }

  const getLnkRequestGroupDisabledReason = (selectedRows: WeldRow[]) => {
    if (selectedRows.length === 0) return 'Выберите хотя бы один стык'
    if (selectedRows.length === 1) {
      return canCreateLnkWorkflowRequest(selectedRows[0])
        ? undefined
        : 'Все назначенные виды НК этого стыка уже находятся в заявках'
    }
    const creatableCount = selectedRows.filter(canCreateLnkWorkflowRequest).length
    if (creatableCount > 0 && creatableCount < selectedRows.length) {
      return 'Часть стыков требует создания заявки, а часть уже находится в заявке'
    }
    if (creatableCount === selectedRows.length) {
      return getCommonLnkRequestStage(selectedRows)
        ? undefined
        : 'Выбранные стыки требуют заявок на разных этапах ЛНК'
    }
    return 'Все назначенные виды НК выбранных стыков уже находятся в заявках'
  }

  const getSelectedRowsReportCount = (selectedRows: WeldRow[], report: 'weldingJournal' | 'lnk' | 'heatTreatment') => {
    if (report === 'weldingJournal') return selectedRows.length
    if (report === 'heatTreatment') return buildHeatTreatmentReportRows(selectedRows).length
    return buildLnkReportRows(selectedRows).length
  }

  const getReportContextMenuItems = (
    row: WeldRow,
    selectedRows: WeldRow[] = [row],
    fieldKey?: WeldFieldKey,
  ): ContextActionMenuItem[] => {
    const contextRows = selectedRows.length > 0 ? selectedRows : [row]
    const isGroupAction = contextRows.length > 1
    const sameLine = areRowsOnSameLine(contextRows)
    const labelSuffix = isGroupAction ? ` (${contextRows.length})` : ''
    const lnkReportCount = getSelectedRowsReportCount(contextRows, 'lnk')
    const pstoReportCount = getSelectedRowsReportCount(contextRows, 'heatTreatment')
    const weldingJournalReportCount = getSelectedRowsReportCount(contextRows, 'weldingJournal')
    const getReportLabel = (label: string, count: number) => `${label}${isGroupAction ? ` (${count})` : ''}`
    const getEmptyReportReason = (count: number, reportLabel: string) =>
      isGroupAction && count === 0 ? `Среди выбранных стыков нет строк в отчете ${reportLabel}` : undefined
    const lnkRequestDisabledReason = activeReport === 'lnk' ? getLnkRequestGroupDisabledReason(contextRows) : undefined
    const exactLnkRequest =
      activeReport === 'lnk' && !isGroupAction
        ? getLnkRequestIdentityForField(row, fieldKey)
        : null
    const rowLnkRequests = activeReport === 'lnk'
      ? getLnkRequestNavigationEntries(contextRows)
      : []
    const exactLnkResultMethod = activeReport === 'lnk' && !isGroupAction
      ? getLnkResultMethodForField(fieldKey)
      : undefined
    const exactLnkResult = activeReport === 'lnk' && !isGroupAction
      ? getLnkResultNavigationEntryForField(row, fieldKey)
      : null
    const pendingLnkResultMethods = activeReport === 'lnk' && !isGroupAction
      ? getPendingLnkResultMethods(row)
      : []
    const exactPreHeatTreatmentField = activeReport === 'lnk' && !isGroupAction && fieldKey
      ? getPreHeatTreatmentReportField(fieldKey)
      : undefined
    const exactPreHeatTreatmentControl = exactPreHeatTreatmentField
      ? getPreHeatTreatmentControl(row, exactPreHeatTreatmentField.methodCode)
      : undefined
    const preHeatTreatmentControlRows = activeReport === 'lnk'
      ? contextRows.filter((candidate) => getPreHeatTreatmentControls(candidate).some((control) =>
          Boolean(String(control.requestName ?? '').trim()),
        ))
      : []
    const lnkResultDisabledReason =
      activeReport === 'lnk' && contextRows.some((selectedRow) => getLnkRowRequestNames(selectedRow).length === 0)
        ? 'Сначала создайте заявку ЛНК для всех выбранных стыков'
        : undefined

    const items: ContextActionMenuItem[] = []
    const documentNavigationReference = fieldKey
      ? getDocumentNavigationReferenceForField(row, fieldKey)
      : null
    const systemDocumentReference = fieldKey
      ? getSystemDocumentReferenceForField(row, fieldKey)
      : null

    if (documentNavigationReference) {
      items.push(
        { type: 'label', id: 'document-navigation-label', label: 'Документ' },
        {
          id: 'open-in-documents',
          label: 'Открыть в документах',
          icon: FileText,
          onSelect: () => {
            captureReportContext('documents')
            setDocumentNavigationRequest({
              requestId: Date.now(),
              ...documentNavigationReference,
            })
            setChainRecord(null)
            setEditing(null)
            setActiveReport('documents')
          },
        },
        ...(systemDocumentReference && can('documents.view') && can(systemDocumentReference.type.startsWith('psto') || systemDocumentReference.methodCode === 'ТВМТ' ? 'psto.view' : 'lnk.view') ? [{
          id: 'document-connections',
          label: 'Связи документов',
          icon: Link2,
          onSelect: () => openDocumentConnections(systemDocumentReference),
        } satisfies ContextActionMenuItem] : []),
        ...(systemDocumentReference ? [{
          id: 'filter-system-document-rows',
          label: 'Показать все стыки документа',
          icon: ListFilter,
          onSelect: () => {
            void filterSystemDocumentRowsInCurrentReport(systemDocumentReference)
          },
        } satisfies ContextActionMenuItem] : []),
        { type: 'separator', id: 'document-navigation-separator' },
      )
    }

    if (activeReport === 'weldingJournal' && activeSelectedRowIds.has(row.id)) {
      items.push(
        { type: 'label', id: 'selection-actions-label', label: 'Выбранные строки' },
        {
          id: 'filter-selected',
          label: `Фильтр выбранных${labelSuffix}`,
          icon: ListFilter,
          onSelect: () => filterSelectedRowsInCurrentReport(contextRows),
        },
        {
          id: 'generate-selected',
          label: 'Сформировать',
          icon: FileSpreadsheet,
          onSelect: () => undefined,
          children: [
            {
              id: 'generate-selected-checklist',
              label: 'Чек-лист',
              icon: FileSpreadsheet,
              onSelect: () => generateChecklistDocumentForRows(contextRows),
            },
            {
              id: 'generate-selected-zni',
              label: 'ЗНИ',
              icon: FileSpreadsheet,
              onSelect: () => generateZniDocumentForRows(contextRows),
            },
            ...CUSTOM_DOCUMENT_TYPES.map(type => ({
              id: `generate-selected-${type}`, label: customDocumentNames[type], icon: FileSpreadsheet,
              onSelect: () => generateDocumentForRows(type, contextRows),
            })),
          ],
        },
        { type: 'separator', id: 'selection-filter-separator' },
      )
    }

    items.push(
      { type: 'label', id: 'navigation-label', label: 'Переходы' },
      {
        id: 'open-chain',
        label: 'Картина стыка',
        description: 'Полная хронология, активные СП/ДЗ и следующий доступный шаг.',
        icon: GitBranch,
        disabled: isGroupAction,
        title: isGroupAction ? 'Картину можно открыть только для одного стыка' : undefined,
        onSelect: () => setChainRecord(row),
      },
    )

    const navigationItems: ContextActionMenuItem[] = [
      {
        id: 'open-line-program',
        label: 'Открыть в программе линий',
        icon: ExternalLink,
        disabled: !sameLine,
        title: sameLine ? undefined : 'Выбранные стыки относятся к разным линиям',
        onSelect: () => {
          percentageLineNavigationRequestIdRef.current += 1
          setPercentageLineNavigationRequest({ id: percentageLineNavigationRequestIdRef.current, action: 'open-line', family: isTConnectionType(row.connectionType) ? 'supports' : undefined,
            projectTitle: String(row.projectTitle ?? ''), subtitleCode: String(row.subtitleCode ?? ''), line: String(row.line ?? ''), stamp: '', jointId: contextRows.length === 1 ? row.id : undefined })
          captureReportContext('percentageLines')
          setChainRecord(null); setEditing(null); setActiveReport('percentageLines')
        },
      },
      {
        id: 'open-line',
        label: 'Открыть линию',
        icon: ListFilter,
        disabled: !sameLine,
        title: sameLine ? undefined : 'Выбранные стыки относятся к разным линиям',
        onSelect: () => filterRowsLineInCurrentReport(contextRows),
      },
    ]
    items.push({
      id: 'navigate',
      label: 'Перейти',
      icon: ExternalLink,
      children: navigationItems,
      onSelect: () => undefined,
    })

    if (activeReport === 'weldingJournal') {
      navigationItems.push(
        {
          id: 'open-lnk',
          label: getReportLabel('Открыть в ЛНК', lnkReportCount),
          icon: ExternalLink,
          disabled: Boolean(getEmptyReportReason(lnkReportCount, 'ЛНК')),
          title: getEmptyReportReason(lnkReportCount, 'ЛНК'),
          onSelect: () => openRowsInReport(contextRows, 'lnk'),
        },
        {
          id: 'open-psto',
          label: getReportLabel('Открыть в ПСТО', pstoReportCount),
          icon: ExternalLink,
          disabled: Boolean(getEmptyReportReason(pstoReportCount, 'ПСТО')),
          title: getEmptyReportReason(pstoReportCount, 'ПСТО'),
          onSelect: () => openRowsInReport(contextRows, 'heatTreatment'),
        },
      )
      items.push(
        { type: 'separator', id: 'edit-separator' },
        { type: 'label', id: 'edit-actions-label', label: 'Работа со стыком' },
        {
          id: 'edit-row',
          label: 'Редактировать стык',
          icon: Pencil,
          disabled: isGroupAction,
          title: isGroupAction ? 'Редактирование открывается только для одного стыка' : undefined,
          onSelect: () => handleProtectedEditRecord(row),
        },
        { type: 'separator', id: 'danger-actions-separator' },
        { type: 'label', id: 'danger-actions-label', label: 'Опасные действия' },
        {
          id: 'delete-row',
          label: isGroupAction ? `Удалить выбранные (${contextRows.length})` : 'Удалить стык',
          icon: Trash2,
          danger: true,
          onSelect: () => deleteWeldRowsByIds(contextRows.map((selectedRow) => selectedRow.id), contextRows),
        },
      )
      return items
    }

    navigationItems.push(
      {
        id: 'open-welding-journal',
        label: getReportLabel('Открыть в сварочном журнале', weldingJournalReportCount),
        icon: ExternalLink,
        disabled: Boolean(getEmptyReportReason(weldingJournalReportCount, 'сварочного журнала')),
        title: getEmptyReportReason(weldingJournalReportCount, 'сварочного журнала'),
        onSelect: () => openRowsInReport(contextRows, 'weldingJournal'),
      },
      {
        id: activeReport === 'lnk' ? 'open-psto' : 'open-lnk',
        label:
          activeReport === 'lnk'
            ? getReportLabel('Открыть в ПСТО', pstoReportCount)
            : getReportLabel('Открыть в ЛНК', lnkReportCount),
        icon: ExternalLink,
        disabled: Boolean(
          activeReport === 'lnk' ? getEmptyReportReason(pstoReportCount, 'ПСТО') : getEmptyReportReason(lnkReportCount, 'ЛНК'),
        ),
        title: activeReport === 'lnk' ? getEmptyReportReason(pstoReportCount, 'ПСТО') : getEmptyReportReason(lnkReportCount, 'ЛНК'),
        onSelect: () => openRowsInReport(contextRows, activeReport === 'lnk' ? 'heatTreatment' : 'lnk'),
      },
    )
    items.push({ type: 'separator', id: 'report-actions-separator' })

    if (activeReport === 'lnk') {
      const layeredAssignmentBlockReason = contextRows.map(getLayeredControlContextActionBlockReason).find(Boolean)
      const hasFinalPreHeatTreatmentResult = (value: unknown) => {
        const normalized = String(value ?? '').trim().toLocaleLowerCase('ru-RU')
        return PRE_HEAT_TREATMENT_RESULT_OPTIONS.some((result) => result === normalized)
      }
      const exactPreRequestExists = Boolean(String(exactPreHeatTreatmentControl?.requestName ?? '').trim())
      const exactPreResultExists = hasFinalPreHeatTreatmentResult(exactPreHeatTreatmentControl?.result)
      const preHeatTreatmentResultRows = contextRows.filter((candidate) => (
        getPreHeatTreatmentControls(candidate).some((control) => hasFinalPreHeatTreatmentResult(control.result))
      ))
      const primaryResultRows = contextRows.filter((candidate) => (
        getLnkResultNavigationEntries(candidate).length > 0
      ))
      const exactPrimaryResultPending = Boolean(
        exactLnkResultMethod && pendingLnkResultMethods.some(
          (method) => method.requestKey === exactLnkResultMethod.requestKey,
        ),
      )
      const commonResultStage = getCommonLnkResultStage(contextRows)
      const canCreateExactPreRequest = Boolean(
        exactPreHeatTreatmentField &&
        canCreatePreHeatTreatmentRequest(row, exactPreHeatTreatmentField.methodCode),
      )
      const canAddExactPreResult = Boolean(
        exactPreHeatTreatmentField &&
        canAddPreHeatTreatmentResult(row, exactPreHeatTreatmentField.methodCode),
      )
      const contextRequestStage = exactPreHeatTreatmentField
        ? PRE_HEAT_TREATMENT_LNK_CONTROL_STAGE
        : getCommonLnkRequestStage(contextRows)
      const canCreateContextRequest = exactPreHeatTreatmentField
        ? canCreateExactPreRequest
        : contextRows.every(canCreateLnkWorkflowRequest) && Boolean(contextRequestStage)
      const hasPreHeatTreatmentRequestOption = lnkWorkflowSummaryQuery.data
        ? lnkWorkflowSummaryQuery.data.preHeatTreatmentRequestRowCount > 0
        : lnkRows.some((candidate) => (
            getPreHeatTreatmentControls(candidate).some((control) => Boolean(String(control.requestName ?? '').trim()))
          ))
      const hasContextRequestExtensionOption = contextRequestStage === PRE_HEAT_TREATMENT_LNK_CONTROL_STAGE
        ? hasPreHeatTreatmentRequestOption
        : lnkRequestExtensionOptions.length > 0
      const canAddContextResult = exactPreHeatTreatmentField
        ? canAddExactPreResult
        : exactPrimaryResultPending || Boolean(commonResultStage)

      const openContextRequest = (submitMode: LnkRequestComposerMode) => {
        if (exactPreHeatTreatmentField) {
          setSelectedLnkIds(new Set([row.id]))
          openPreHeatTreatmentLnkWorkflow(
            'request',
            exactPreHeatTreatmentField.methodCode,
            submitMode,
          )
          return
        }
        if (submitMode === 'extend') {
          if (contextRequestStage === PRE_HEAT_TREATMENT_LNK_CONTROL_STAGE) {
            setSelectedLnkIds(new Set(contextRows.map((candidate) => candidate.id)))
            openPreHeatTreatmentLnkWorkflow('request', undefined, 'extend')
            return
          }
          openExtendLnkRequestModalForRows(contextRows)
          return
        }
        openCreateLnkWorkflowRequestForRows(contextRows)
      }
      const openContextResult = () => {
        if (exactPreHeatTreatmentField) {
          setSelectedLnkIds(new Set([row.id]))
          openPreHeatTreatmentLnkWorkflow('result', exactPreHeatTreatmentField.methodCode)
          return
        }
        if (exactLnkResultMethod && exactPrimaryResultPending) {
          openAddLnkResultModalForMethod(row, exactLnkResultMethod.requestKey)
          return
        }
        if (commonResultStage === PRE_HEAT_TREATMENT_LNK_CONTROL_STAGE) {
          setSelectedLnkIds(new Set(contextRows.map((candidate) => candidate.id)))
          openPreHeatTreatmentLnkWorkflow('result')
          return
        }
        openLnkResultModalForRows(contextRows)
      }
      const openPrimaryRequestEditor = () => {
        const request = exactLnkRequest ?? (rowLnkRequests.length === 1 ? rowLnkRequests[0] : null)
        openLnkRequestRegistry(request?.name, request?.date)
      }
      const primaryEditingActions: ContextActionMenuItem[] = []
      if (rowLnkRequests.length > 0) {
        primaryEditingActions.push({
          id: 'lnk-request-edit-primary',
          label: 'Заявка',
          icon: FilePlus2,
          onSelect: openPrimaryRequestEditor,
        })
      }
      if (primaryResultRows.length > 0) {
        primaryEditingActions.push({
          id: 'lnk-result-edit-primary',
          label: 'Результат и заключение',
          icon: ClipboardCheck,
          onSelect: () => exactLnkResult
            ? openExactLnkResult(row, exactLnkResult.methodKey)
            : openLnkResultRegistryForRows(primaryResultRows),
        })
      }
      const preEditingActions: ContextActionMenuItem[] = []
      if (preHeatTreatmentControlRows.length > 0) {
        preEditingActions.push({
          id: 'lnk-request-edit-before-heat-treatment',
          label: 'Заявка · До ТО',
          icon: FilePlus2,
          onSelect: () => openPreHeatTreatmentResultRegistry({
            rowIds: contextRows.map((candidate) => candidate.id),
            relationId: exactPreRequestExists ? exactPreHeatTreatmentControl?.id ?? null : null,
            registryMode: 'request',
          }),
        })
      }
      if (preHeatTreatmentResultRows.length > 0) {
        preEditingActions.push({
          id: 'lnk-result-edit-before-heat-treatment',
          label: 'Результат и заключение · До ТО',
          icon: ClipboardCheck,
          onSelect: () => openPreHeatTreatmentResultRegistry({
            rowIds: contextRows.map((candidate) => candidate.id),
            relationId: exactPreResultExists ? exactPreHeatTreatmentControl?.id ?? null : null,
            registryMode: 'result',
          }),
        })
      }

      items.push(...buildWorkflowContextMenuItems({
        requests: [
          {
            id: 'lnk-request-create',
            label: isGroupAction ? `Новая заявка для выбранных (${contextRows.length})` : 'Новая заявка',
            icon: FilePlus2,
            disabled: !canCreateContextRequest,
            title: canCreateContextRequest
              ? undefined
              : exactPreHeatTreatmentField
                ? 'Эта позиция НК до ТО недоступна для новой заявки'
                : lnkRequestDisabledReason ?? 'Выбранные стыки требуют заявок на разных этапах ЛНК',
            onSelect: () => openContextRequest('create'),
          },
          {
            id: 'lnk-request-extend',
            label: isGroupAction ? `Добавить выбранные (${contextRows.length}) в существующую` : 'Добавить в существующую',
            icon: ListFilter,
            disabled: !canCreateContextRequest || !hasContextRequestExtensionOption,
            title: !canCreateContextRequest
              ? lnkRequestDisabledReason ?? 'Нет доступных позиций для добавления'
              : !hasContextRequestExtensionOption
                ? contextRequestStage === PRE_HEAT_TREATMENT_LNK_CONTROL_STAGE
                  ? 'Созданных заявок ЛНК до ТО пока нет'
                  : 'Заявок НК пока нет'
                : undefined,
            onSelect: () => openContextRequest('extend'),
          },
          {
            id: 'lnk-request-registry',
            label: 'Все заявки',
            icon: ListFilter,
            onSelect: () => exactPreHeatTreatmentField
              ? openPreHeatTreatmentResultRegistry({ registryMode: 'request' })
              : openLnkRequestRegistry(),
          },
        ],
        results: [
          {
            id: 'lnk-result-add',
            label: isGroupAction ? `Внести результаты выбранных (${contextRows.length})` : 'Внести результат',
            icon: ClipboardCheck,
            disabled: !canAddContextResult,
            title: canAddContextResult
              ? undefined
              : exactPreHeatTreatmentField
                ? 'Сначала создайте заявку этого вида НК до ТО'
                : lnkResultDisabledReason ?? 'Нет заявок, ожидающих результата на одном этапе ЛНК',
            onSelect: openContextResult,
          },
          {
            id: 'lnk-result-registry',
            label: 'Все результаты',
            icon: ListFilter,
            disabled: exactPreHeatTreatmentField
              ? !hasPreHeatTreatmentResultRegistryRows
              : false,
            title: exactPreHeatTreatmentField && !hasPreHeatTreatmentResultRegistryRows
              ? 'Результатов НК до ТО пока нет'
              : undefined,
            onSelect: () => exactPreHeatTreatmentField
              ? openPreHeatTreatmentResultRegistry({ registryMode: 'result' })
              : openAllLnkResultRegistry(),
          },
        ],
        editing: exactPreHeatTreatmentField
          ? [...preEditingActions, ...primaryEditingActions]
          : [...primaryEditingActions, ...preEditingActions],
        additional: [
          {
            id: 'layered-control-assign', label: 'Назначить послойный контроль', icon: ClipboardCheck,
            disabled: Boolean(layeredAssignmentBlockReason),
            title: layeredAssignmentBlockReason || 'После результата ПВК стыка, только для У-стыков.',
            onSelect: async () => {
              if (!await confirmAction({ title: 'Назначить послойный контроль?', description: 'ПВК будет переведён в «да». Послойные ВИК и ПВК кромок и слоёв создаются вместе, четырьмя заключениями.', confirmLabel: 'Назначить' })) return
              if (!await requireEditPassword('назначение послойного контроля')) return
              try {
                const rows = await changeLayeredControl({ data: { targets: getExpectedWeldRowVersions(contextRows), assigned: true, confirmPvk: true } })
                scheduleWeldDataRefresh(queryClient, { upsertRows: rows })
              } catch (error) { setMessage((error as Error).message) }
            },
          },
          {
            id: 'layered-control-remove', label: 'Убрать послойный контроль', icon: ClipboardCheck,
            disabled: contextRows.some((row) => !row.layeredControlAssigned),
            onSelect: async () => {
              if (!await confirmAction({ title: 'Убрать послойный контроль?', description: 'Будут сняты послойная отметка и четыре послойных документа. Обычный ПВК, его заявки, результаты и заключения останутся.', confirmLabel: 'Убрать', tone: 'warning' })) return
              if (!await requireEditPassword('удаление послойного комплекта')) return
              try {
                const rows = await changeLayeredControl({ data: { targets: getExpectedWeldRowVersions(contextRows), assigned: false, confirmedRemoval: true } })
                scheduleWeldDataRefresh(queryClient, { upsertRows: rows })
              } catch (error) { setMessage((error as Error).message) }
            },
          },
          {
            id: 'lnk-officiality',
            label: 'Официальность',
            icon: BadgeCheck,
            onSelect: () => openLnkOfficialityModalForRows(contextRows),
          },
          {
            id: 'duplicate-control',
            label: 'Дубль-контроль',
            icon: ClipboardCheck,
            onSelect: () => openDuplicateControlModalForRows(contextRows),
          },
        ],
      }))
      items.push({
        id: 'pre-heat-treatment', label: 'НК до ТО', icon: ClipboardCheck, onSelect: () => {},
        children: PRE_HEAT_ACTIONS.map(action => ({ id: `pre-heat-${action.action}`, label: action.label,
          disabled: !can(action.permission), onSelect: () => openPreHeatTreatmentAction(action.action, contextRows.map(row => row.id)) })),
      })
      return items
    }

    if (activeReport === 'heatTreatment') {
      const editPermissionReason = can('psto.edit') ? undefined : 'Нет права изменения в ПСТО.'
      const hasPstoRequestCandidate = contextRows.some((candidate) => (
        canCreatePstoWorkflowRequest(candidate)
      ))
      const hasPstoResultCandidate = contextRows.some((candidate) => (
        canAddPstoWorkflowResult(candidate)
      ))
      const hasTvmtRequestCandidate = contextRows.some(canCreateTvmtRequest)
      const hasTvmtResultCandidate = contextRows.some(canAddTvmtResult)
      const history = buildPstoReportHistoryActions({
        rows: contextRows,
        canView: can('psto.view'),
        onOpenAll: openAllPstoHistory,
        onOpenSelected: openSelectedPstoHistory,
      })
      items.push(history.selected)
      items.push(...buildWorkflowContextMenuItems({
        requests: [
          {
            id: 'psto-request-create',
            label: 'Новая заявка · ПСТО',
            icon: FilePlus2,
            disabled: Boolean(editPermissionReason) || !hasPstoRequestCandidate,
            title: editPermissionReason ?? (hasPstoRequestCandidate ? undefined : 'Нет стыков, ожидающих заявку ПСТО'),
            onSelect: () => {
              setSelectedHeatTreatmentIds(new Set(contextRows.map((candidate) => candidate.id)))
              openPstoRepeatWorkflow('request')
            },
          },
          {
            id: 'tvmt-request-create',
            label: 'Новая заявка · ТВМТ',
            icon: FilePlus2,
            disabled: Boolean(editPermissionReason) || !hasTvmtRequestCandidate,
            title: editPermissionReason ?? (hasTvmtRequestCandidate ? undefined : 'Нет проведенной ПСТО, ожидающей заявку ТВМТ'),
            onSelect: () => {
              setSelectedHeatTreatmentIds(new Set(contextRows.map((candidate) => candidate.id)))
              openTvmtWorkflow('request')
            },
          },
          history.allRequests,
        ],
        results: [
          {
            id: 'psto-result-create',
            label: 'Внести результат · ПСТО',
            icon: ClipboardCheck,
            disabled: Boolean(editPermissionReason) || !hasPstoResultCandidate,
            title: editPermissionReason ?? (hasPstoResultCandidate ? undefined : 'Нет заявок ПСТО, ожидающих результата'),
            onSelect: () => {
              setSelectedHeatTreatmentIds(new Set(contextRows.map((candidate) => candidate.id)))
              openPstoRepeatWorkflow('result')
            },
          },
          {
            id: 'tvmt-result-create',
            label: 'Внести результат · ТВМТ',
            icon: ClipboardCheck,
            disabled: Boolean(editPermissionReason) || !hasTvmtResultCandidate,
            title: editPermissionReason ?? (hasTvmtResultCandidate ? undefined : 'Нет заявок ТВМТ, ожидающих результата'),
            onSelect: () => {
              setSelectedHeatTreatmentIds(new Set(contextRows.map((candidate) => candidate.id)))
              openTvmtWorkflow('result')
            },
          },
          history.allResults,
        ],
        editing: [],
      }))
    }

    return items
  }

  const weldTableProps = createWeldTableProps({
    activeReport,
    rowsReady: !isServerPagedTab || reportGridQuery.rowsReady,
    queryIdentity: `${reportOutputContext}:${reportOutputGeneration}`,
    loadContextMenuRows: ids => listWeldJointRowsByIds({ data: { ids, report: isServerPagedTab ? activeReport : 'weldingJournal' } }),
    onContextMenuError: setMessage,
    rows: isServerPagedTab ? pagedReportRows : (visibleRows as WeldRow[]),
    actionRows: tableActionRows,
    duplicateRows: tableActionRows,
    duplicateKeyOverrides: tableDuplicateKeys,
    columnFilters: activeColumnFilters,
    totalCount: isServerPagedTab ? reportGridQuery.totalCount : undefined,
    onColumnFiltersChange: activeFiltersSetter,
    sort: activeReportSort,
    onSortChange: setActiveReportSort,
    onEdit: handleProtectedEditRecord,
    onDelete: deleteWeldRowById,
    highlightedRowIds,
    highlightedCellKeys,
    dispatcherTaskRowIds: tableDispatcherTaskRowIds,
    onOpenChain: (row) => setChainRecord(row),
    onFilterLine: filterLineInCurrentReport,
    onOpenLinkedReport: openLinkedReportRow,
    onOpenDocument: openReportDocument,
    onOpenLnkRequest: (row, fieldKey) => {
      const preField = getPreHeatTreatmentReportField(fieldKey)
      if (preField) {
        const control = getPreHeatTreatmentControl(row, preField.methodCode)
        if (control?.id) {
          openPreHeatTreatmentResultRegistry({ rowIds: [row.id], relationId: control.id })
          return
        }
        setSelectedLnkIds(new Set([row.id]))
        openPreHeatTreatmentLnkWorkflow('request', preField.methodCode)
        return
      }
      const request = getLnkRequestIdentityForField(row, fieldKey)
      if (!request) {
        setMessage('Не удалось определить заявку ЛНК для выбранной ячейки')
        return
      }
      openLnkRequestRegistry(request.name, request.date)
    },
    onOpenLnkResult: (row, fieldKey) => {
      const preField = getPreHeatTreatmentReportField(fieldKey)
      if (preField) {
        const control = getPreHeatTreatmentControl(row, preField.methodCode)
        if (String(control?.result ?? '').trim() || String(control?.conclusionName ?? '').trim()) {
          openPreHeatTreatmentResultRegistry({ rowIds: [row.id], relationId: control?.id ?? null })
          return
        }
        setSelectedLnkIds(new Set([row.id]))
        openPreHeatTreatmentLnkWorkflow('result', preField.methodCode)
        return
      }
      const result = getLnkResultNavigationEntryForField(row, fieldKey)
      if (result) {
        openExactLnkResult(row, result.methodKey)
        return
      }
      const method = getLnkResultMethodForField(fieldKey)
      if (method) {
        openAddLnkResultModalForMethod(row, method.requestKey)
        return
      }
      setMessage('Не удалось определить результат ЛНК для выбранной ячейки')
    },
    onOpenJoint: openPstoHistoryFromDialog,
    onOpenJointOverview: (row) => setChainRecord(row),
    onOpenDuplicateControl: openDuplicateControlModalForRow,
    rowActionHandlers,
    getContextMenuItems: getReportContextMenuItems,
    selectable: activeReport === 'weldingJournal' || activeReport === 'lnk' || activeReport === 'heatTreatment',
    selectedRowIds: activeSelectedRowIds,
    onSelectedRowIdsChange: setActiveSelectedRowIds,
    dispatcherTasks: tableAdviceTasks,
    dispatcherTasksByRow: tableTasksByRow,
    dispatcherTasksPending: tableTaskContext.pending,
    dispatcherTasksError: tableTaskContext.error?.message ?? (needsTaskContext && dispatcherTaskSnapshot.error instanceof Error ? dispatcherTaskSnapshot.error.message : undefined),
    controlProcessSettings,
    onRunNextAction: runJointNextAction,
    lnkSectionLayout,
  })

  const welderStampsRegistryProps = useWelderStampsRegistryProps({
    activeRecords: activeWelderStamps,
    archivedRecords: archivedWelderStamps,
    allRecords: welderStamps,
    suspensionRecords: welderStampSuspensions,
    draft: welderStampDraft,
    suspensionDraft: welderStampSuspensionDraft,
    suspensionEditorOpenSignal: welderStampSuspensionEditorOpenSignal,
    search: welderStampSearch,
    filters: welderStampFilters,
    editingId: editingWelderStampId,
    onSearchChange: setWelderStampSearch,
    onFiltersChange: setWelderStampFilters,
    onDraftChange: updateWelderStampDraft,
    onSuspensionDraftChange: updateWelderStampSuspensionDraft,
    onSave: () => runProtectedEdit('сохранение клейма', saveWelderStampRecord),
    onSaveSuspension: () => runProtectedEdit('сохранение отстранения', saveWelderStampSuspensionRecord),
    onReset: resetWelderStampForm,
    onResetSuspension: resetWelderStampSuspensionForm,
    onEdit: (record) => runProtectedEdit('редактирование клейма', () => editWelderStampRecord(record)),
    onEditSuspension: (record) => runProtectedEdit('редактирование отстранения', () => editWelderStampSuspensionRecord(record)),
    onArchive: (id) => runProtectedEdit('архивирование клейма', () => archiveWelderStampRecord(id)),
    onRestore: (id) => runProtectedEdit('восстановление клейма', () => restoreWelderStampRecord(id)),
    onArchivePermit: (recordId, permitKind, permitId) =>
      runProtectedEdit('архивирование допуска', () => setWelderStampPermitArchived(recordId, permitKind, permitId, true)),
    onRestorePermit: (recordId, permitKind, permitId) =>
      runProtectedEdit('восстановление допуска', () => setWelderStampPermitArchived(recordId, permitKind, permitId, false)),
    onDelete: (id) => runProtectedDelete('удаление клейма', () => deleteWelderStampRecord(id)),
    onDeleteSuspension: (id) => runProtectedDelete('удаление отстранения', () => deleteWelderStampSuspensionRecord(id)),
  })

  const selectedPstoHeaderRows = useMemo(
    () => tableActionRows.filter((row) => selectedHeatTreatmentIds.has(row.id)),
    [selectedHeatTreatmentIds, tableActionRows],
  )
  // A server grid materializes only its loaded blocks. Header actions hydrate
  // the exact selection through useReportSelectionAction below; requiring all
  // selected rows here would prevent that hydration from ever starting.
  const reportSelectionReady = reportGridQuery.rowsReady
  const createLnkRequestAction = useReportSelectionAction({
    fresh: true,
    rowsReady: activeReport === 'lnk' && reportGridQuery.rowsReady,
    isModalOpen: isReportModalOpen || Boolean(editing) || Boolean(heatTreatmentFieldEditing) ||
      Boolean(chainRecord) || Boolean(coilCorrectionTarget) || Boolean(documentGenerationRequest),
    queryIdentity: `${reportOutputContext}:${reportOutputGeneration}`,
    selectedIds: selectedLnkIds,
    rows: tableActionRows,
    loadRowsByIds: (ids) => listWeldJointRowsByIds({ data: { ids, report: 'lnk' } }),
    onOpen: openCreateLnkWorkflowRequestForRows,
    onError: setMessage,
  })
  const headerSelectionIntent = useRef<((rows: WeldRow[]) => void) | null>(null)
  const headerSelectionAction = useReportSelectionAction({
    fresh: true, rowsReady: reportSelectionReady, isModalOpen: isReportModalOpen,
    queryIdentity: `${reportOutputContext}:${reportOutputGeneration}`,
    selectedIds: activeSelectedRowIds, rows: tableActionRows,
    loadRowsByIds: ids => listWeldJointRowsByIds({ data: { ids, report: isServerPagedTab ? activeReport : 'weldingJournal' } }),
    onOpen: rows => { const action = headerSelectionIntent.current; headerSelectionIntent.current = null; action?.(rows) },
    onError: message => { headerSelectionIntent.current = null; setMessage(message) },
  })
  const runReportSelectionAction = (action: (rows: WeldRow[]) => void) => {
    if (!reportSelectionReady) {
      setMessage('Дождитесь загрузки текущей выборки. Состав действия не изменён.')
      return
    }
    if (headerSelectionAction.disabled) return
    headerSelectionIntent.current = action
    void headerSelectionAction.run()
  }
  const pstoResultRegistryRows = useMemo(
    () => heatTreatmentRows.filter((row) => hasPstoDocumentHistory(row)),
    [heatTreatmentRows],
  )
  const hasAvailableTvmtRequestRows = useMemo(
    () => pstoWorkflowAvailabilityQuery.data
      ? pstoWorkflowAvailabilityQuery.data.tvmtRequestCandidates
      : heatTreatmentRows.some(canCreateTvmtRequest),
    [heatTreatmentRows, pstoWorkflowAvailabilityQuery.data],
  )
  const hasAvailableTvmtResultRows = useMemo(
    () => pstoWorkflowAvailabilityQuery.data
      ? pstoWorkflowAvailabilityQuery.data.tvmtResultCandidates
      : heatTreatmentRows.some(canAddTvmtResult),
    [heatTreatmentRows, pstoWorkflowAvailabilityQuery.data],
  )
  const hasAvailablePstoWorkflowRequestRows = useMemo(
    () => pstoWorkflowAvailabilityQuery.data
      ? pstoWorkflowAvailabilityQuery.data.requestCandidates
      : heatTreatmentRows.some(canCreatePstoWorkflowRequest),
    [heatTreatmentRows, pstoWorkflowAvailabilityQuery.data],
  )
  const hasAvailablePstoWorkflowResultRows = useMemo(
    () => pstoWorkflowAvailabilityQuery.data
      ? pstoWorkflowAvailabilityQuery.data.resultCandidates
      : heatTreatmentRows.some(canAddPstoWorkflowResult),
    [heatTreatmentRows, pstoWorkflowAvailabilityQuery.data],
  )
  const preHeatTreatmentResultRegistryRows = useMemo(() => {
    // Do not merge the report's visible rows into a server-filtered page.
    return (lnkWorkflowRowsQuery.data ?? []).slice(0, PRE_HEAT_TREATMENT_REGISTRY_PAGE_SIZE)
  }, [lnkWorkflowRowsQuery.data])
  const hasPreHeatTreatmentContext = (ids: Iterable<number> | null, includeHistory = false) => {
    const selected = new Set(ids ?? [])
    return selected.size > 0
      ? lnkRows.some(row => selected.has(row.id) && (isPreHeatTreatmentLnkAvailable(row) || includeHistory && getPreHeatTreatmentControls(row).length > 0))
      : (lnkWorkflowSummaryQuery.data?.preHeatTreatmentApplicableRowCount ?? 0) > 0 || includeHistory && (
          (lnkWorkflowSummaryQuery.data?.preHeatTreatmentRequestRowCount ?? 0) > 0 ||
          (lnkWorkflowSummaryQuery.data?.preHeatTreatmentResultRowCount ?? 0) > 0 ||
          lnkRows.some(row => getPreHeatTreatmentControls(row).length > 0)
        )
  }
  const hasPreHeatTreatmentResultRegistryRows = lnkWorkflowSummaryQuery.data
    ? lnkWorkflowSummaryQuery.data.preHeatTreatmentResultRowCount > 0
    : lnkRows.some((row) => getPreHeatTreatmentControls(row).some((control) =>
        isFinalLnkResultValue(control.result),
      ))
  const hasPrimaryLnkResultRegistryRows = lnkWorkflowSummaryQuery.data
    ? lnkWorkflowSummaryQuery.data.primaryResultRowCount > 0
    : lnkRows.some((row) => getLnkResultNavigationEntries(row).length > 0)
  useEffect(() => {
    if (!isPstoRequestManagerOpen || managedPstoRequestName || pstoRequestManagerOptions.length === 0) return
    const request = pstoRequestManagerOptions[0]
    setManagedPstoRequestName(request.name)
    setManagedPstoRequestDate(request.date)
  }, [
    isPstoRequestManagerOpen,
    managedPstoRequestName,
    pstoRequestManagerOptions,
    setManagedPstoRequestDate,
    setManagedPstoRequestName,
  ])
  useEffect(() => {
    if (!isLnkRequestManagerOpen || managedLnkRequestName || lnkRequestManagerOptions.length === 0) return
    const request = lnkRequestManagerOptions[0]
    setManagedLnkRequestName(request.name)
    setManagedLnkRequestDate(request.date)
  }, [
    isLnkRequestManagerOpen,
    lnkRequestManagerOptions,
    managedLnkRequestName,
    setManagedLnkRequestDate,
    setManagedLnkRequestName,
  ])
  useEffect(() => {
    if (!isPstoResultManagerOpen || !isPstoResultRegistryAll) {
      pstoResultRegistryInitializedRef.current = false
      return
    }
    if (!isPstoRowsContextReady || pstoResultRegistryInitializedRef.current) return
    pstoResultRegistryInitializedRef.current = true
    setPstoResultDraft((current) => ({
      ...current,
      rowIds: new Set(pstoResultRegistryRows.map((row) => row.id)),
    }))
  }, [
    isPstoResultManagerOpen,
    isPstoResultRegistryAll,
    isPstoRowsContextReady,
    pstoResultRegistryRows,
    setPstoResultDraft,
  ])
  const reportHeaderActionsProps = createReportHeaderActionsProps({
    currentReportDisabled: !reportGridQuery.rowsReady,
    onOpenLineProgram: () => { captureReportContext('percentageLines'); setChainRecord(null); setActiveReport('percentageLines') },
    activeReport,
    onOpenImportDialog: () => setIsImportDialogOpen(true),
    onCreateWeldJoint: () => setEditing({ record: {} }),
    importDisabled: importMutation.isPending,
    isWeldingJournalShowMenuOpen,
    onToggleWeldingJournalShowMenu: () => setIsWeldingJournalShowMenuOpen((current) => !current),
    isWeldingJournalGenerateMenuOpen,
    onToggleWeldingJournalGenerateMenu: () => setIsWeldingJournalGenerateMenuOpen((current) => !current),
    onGenerateChecklistDocument: generateChecklistDocument,
    onGenerateZniDocument: generateZniDocument,
    onGenerateCustomDocument: (type) => { void generateDocumentFromCurrentFilter(type) },
    onOpenWeldingJournalCurrentReport: openWeldingJournalCurrentReport,
    onOpenWeldingJournalWaitingWeldReport: openWeldingJournalWaitingWeldReport,
    onOpenWeldingJournalWaitingRequestReport: openWeldingJournalWaitingRequestReport,
    onOpenWeldingJournalWaitingControlReport: openWeldingJournalWaitingControlReport,
    onOpenWeldingJournalWaitingRepairReport: openWeldingJournalWaitingRepairReport,
    onOpenWeldingJournalSystemReport: openWeldingJournalSystemReport,
    onCreatePstoRequest: () => runReportSelectionAction(() => openPstoRepeatWorkflow('request')),
    createPstoRequestDisabled:
      !reportSelectionReady || pstoWorkflowAvailabilityQuery.isLoading || !hasAvailablePstoWorkflowRequestRows,
    onOpenPstoLineProgram: openPstoLineProgram,
    onEditSelectedPstoRequest: () => runReportSelectionAction(rows => openSelectedPstoHistory(rows)),
    editSelectedPstoRequestDisabled:
      !reportSelectionReady ||
      selectedPstoHeaderRows.length === 0 ||
      !selectedPstoHeaderRows.some((row) => Boolean(getCurrentPstoCycle(row)?.pstoRequest)),
    onOpenPstoRequestRegistry: () => openAllPstoHistory('requests'),
    pstoRequestPending: pstoRequestMutation.isPending,
    pstoAvailability: !reportGridQuery.rowsReady || pstoWorkflowAvailabilityQuery.isFetching ? 'loading'
      : pstoWorkflowAvailabilityQuery.isError ? 'error' : pstoWorkflowAvailabilityQuery.data !== undefined ? 'ready' : 'loading',
    onAddPstoResult: () => runReportSelectionAction(() => openPstoRepeatWorkflow('result')),
    pstoResultDisabled:
      !reportSelectionReady || pstoWorkflowAvailabilityQuery.isLoading || !hasAvailablePstoWorkflowResultRows,
    onEditSelectedPstoResults: () => runReportSelectionAction(rows => openSelectedPstoHistory(rows)),
    editSelectedPstoResultsDisabled: !reportSelectionReady || !selectedPstoHeaderRows.some(hasPstoResultData),
    onOpenPstoResultRegistry: () => openAllPstoHistory('history'),
    onCreateTvmtRequest: () => runReportSelectionAction(() => openTvmtWorkflow('request')),
    createTvmtRequestDisabled:
      !reportSelectionReady || pstoWorkflowAvailabilityQuery.isLoading || !hasAvailableTvmtRequestRows,
    onAddTvmtResult: () => runReportSelectionAction(() => openTvmtWorkflow('result')),
    addTvmtResultDisabled:
      !reportSelectionReady || pstoWorkflowAvailabilityQuery.isLoading || !hasAvailableTvmtResultRows,
    tvmtPending: false,
    isPstoShowMenuOpen,
    onTogglePstoShowMenu: () => setIsPstoShowMenuOpen((current) => !current),
    onOpenPstoCurrentReport: openPstoCurrentReport,
    onOpenPstoWaitingRequestReport: openPstoWaitingRequestReport,
    onOpenPstoResultsReport: openPstoResultsReport,
    onPstoWorkflowMenuOpenChange: setIsPstoWorkflowMenuOpen,
    onCreateLnkRequest: () => void createLnkRequestAction.run(),
    createLnkRequestDisabled: createLnkRequestAction.disabled,
    onExtendLnkRequest: () => runReportSelectionAction(openExtendLnkRequestModalForRows),
    onOpenLnkRequestRegistry: () => openLnkRequestRegistry(),
    lnkRequestPending: lnkRequestMutation.isPending,
    // A successful save can install rows before the summary refetch finishes.
    // Cached availability must not cancel a click queued during that refresh.
    lnkAvailability: !reportGridQuery.rowsReady || lnkWorkflowSummaryQuery.isFetching ? 'loading'
      : lnkWorkflowSummaryQuery.isError ? 'error' : lnkWorkflowSummaryQuery.data !== undefined ? 'ready' : 'loading',
    onAddLnkResult: () => runReportSelectionAction(openAddLnkWorkflowResultFromHeader),
    lnkResultDisabled:
      !reportSelectionReady || lnkResultMutation.isPending ||
      (!tableActionRows.some(row => selectedLnkIds.has(row.id) && getPreferredLnkResultStage(row) !== null) &&
      (lnkWorkflowSummaryQuery.data
        ? lnkWorkflowSummaryQuery.data.pendingPrimaryResultRowCount === 0
        : !isLnkRowsContextReady || selectedLnkResultMethods.length === 0)),
    onEditSelectedLnkResults: () => runReportSelectionAction(openLnkResultRegistryForRows),
    editSelectedLnkResultsDisabled:
      !reportSelectionReady ||
      selectedLnkIds.size === 0 ||
      !tableActionRows.some((row) => selectedLnkIds.has(row.id) && getLnkResultNavigationEntries(row).length > 0),
    onOpenLnkResultRegistry: () => {
      if (!hasPrimaryLnkResultRegistryRows && hasPreHeatTreatmentResultRegistryRows) {
        openPreHeatTreatmentResultRegistry({ registryMode: 'result' })
        return
      }
      openAllLnkResultRegistry()
    },
    lnkResultRegistryDisabled:
      (lnkWorkflowSummaryQuery.data !== undefined || isLnkRowsContextReady) &&
      !hasPrimaryLnkResultRegistryRows &&
      !hasPreHeatTreatmentResultRegistryRows,
    onOpenLnkOfficiality: () => runReportSelectionAction(openLnkOfficialityModal),
    lnkOfficialityPending: !reportSelectionReady || lnkOfficialityMutation.isPending,
    onOpenDuplicateControl: () => runReportSelectionAction(openDuplicateControlModal),
    duplicateControlPending: !reportSelectionReady || saveDuplicateControlMutation.isPending || deleteDuplicateControlMutation.isPending,
    isLnkShowMenuOpen,
    onToggleLnkShowMenu: () => setIsLnkShowMenuOpen((current) => !current),
    onOpenLnkCurrentReport: openLnkCurrentReport,
    onOpenLnkToRequestReport: openLnkToRequestReport,
    onOpenLnkWaitingNkReport: openLnkWaitingNkReport,
    onOpenLnkWaitingRepairReport: openLnkWaitingRepairReport,
    onOpenLnkConclusionsReport: openLnkConclusionsReport,
    onLnkWorkflowMenuOpenChange: setIsLnkWorkflowMenuOpen,
  })
  reportHeaderActionsProps.preHeatTreatmentMenu = {
    selectedCount: selectedLnkIds.size,
    onAction: action => openPreHeatTreatmentAction(action, [...selectedLnkIds]),
  }


  const reportImportDialogProps = {
    checkStampsOnServer: !can('references.view'),
    open: isImportDialogOpen,
    activeReport: 'weldingJournal' as const,
    isPending:
      importMutation.isPending ||
      weldMassFillMutation.isPending ||
      weldReplaceDataMutation.isPending,
    weldFormStampSelectOptions,
    welderStamps,
    welderStampSuspensions,
    columnFilters: dispatcherTaskServerFilters,
    onClose: () => setIsImportDialogOpen(false),
    onImportRecords: (records: WeldInput[], skippedRows: number, importId: string) =>
      runProtectedImport('импорт новых данных', async () => {
        const result = await importMutation.mutateAsync({ records: records.map(withOfficialJoint), importId })
        setMessage(`Добавлено ${result.inserted}, пропущено служебных строк: ${skippedRows}`)
      }),
    onMassFillRecords: (
      records: ReportImportRecord[],
      skippedRows: number,
      expectedVersions: WeldRowVersionTarget[],
    ) =>
      runProtectedImport('массовое заполнение данных', async () => {
        await weldMassFillMutation.mutateAsync({ records, skippedRows, expectedVersions })
      }),
    onReplaceDataRecords: async (
      records: ReportImportRecord[],
      skippedRows: number,
      expectedVersions: WeldRowVersionTarget[],
    ) => runProtectedImport('замену данных импортом', async () => {
      await weldReplaceDataMutation.mutateAsync({ records, skippedRows, expectedVersions })
    }),
  }

  function openDispatcherTaskOfficiality(task: DispatcherTask) {
    if (task.kind === 'create' || task.kind === 'coil') {
      openLnkOfficialityWorkflowForRow(
        task.row,
        isUnofficialJoint(task.row) ? 'official' : 'unofficial',
      )
      return
    }
    if (task.kind !== 'percentage-line-control' || task.issue !== 'rejected-rows') return

    const rowIds = task.targetRowIds && task.targetRowIds.length > 0 ? task.targetRowIds : [task.row.id]
    captureReportContext('lnk')
    setChainRecord(null)
    setActiveReport('lnk', rowIds.length === 1 ? { panel: 'officiality', rowId: String(rowIds[0]) } : { panel: 'officiality' })
    setLnkFilters(buildPercentageLineStampFilters(task))
    setLnkOfficialityDraft({
      rowIds: new Set(rowIds),
      search: '',
      officiality: '',
    })
    setIsLnkOfficialityModalOpen(true)
    setMessage(`Открыта официальность по клейму ${task.stamp} на линии ${task.line}`)
  }

  async function acceptPercentageLineTask(task: PercentageLineControlTask) {
    if (task.issue !== 'excess' && task.issue !== 'new-welder' && task.issue !== 'rejected-rows') return
    const confirmed = await confirmAction({
      title: 'Принять предупреждение',
      itemName: `${task.line} · ${task.stamp}`,
      description: getPercentageLineAcceptDescription(task),
      warning:
        'Это не удаляет стык, заявку или результат. Принятое исключение можно посмотреть в настройках. Расчёт нормы контроля продолжится по данным журнала.',
      confirmLabel: 'Принять',
      tone: 'warning',
    })
    if (!confirmed) return
    if (!(await requireEditPassword('принятие исключения диспетчера'))) return
    await acceptDispatcherTaskWarning(task)
    dismissRepeatedJointTask(task)
    setMessage(`Предупреждение принято: ${task.title.toLowerCase()}`)
  }

  function getPercentageLineAcceptDescription(task: PercentageLineControlTask) {
    if (task.issue === 'excess') {
      return 'Диспетчер скроет текущее предупреждение о лишнем расчетном контроле для этой процентной линии и клейма. Используй это только если дополнительный контроль действительно нужен и его не нужно исправлять.'
    }
    if (task.issue === 'new-welder') {
      return 'Диспетчер скроет текущее предупреждение о новом сварщике на процентной линии. Используй это только если клеймо указано верно и увеличение объема контроля принято осознанно.'
    }
    return 'Диспетчер скроет текущее предупреждение о негодном первичном стыке процентной линии. Используй это только если стык должен остаться официальным, а увеличение объема контроля принято осознанно.'
  }

  function captureWorkflowRootCauseRestore(destination: WorkflowRootCauseDestination) {
    if (destination === 'weld-form') {
      const previous = editing
      return () => setEditing(previous)
    }
    if (destination === 'lnk-request-manager') {
      const previous = {
        open: isLnkRequestManagerOpen,
        name: managedLnkRequestName,
        date: managedLnkRequestDate,
      }
      return () => {
        setManagedLnkRequestName(previous.name)
        setManagedLnkRequestDate(previous.date)
        setIsLnkRequestManagerOpen(previous.open)
      }
    }
    if (destination === 'lnk-request-dialog') {
      const previous = {
        open: isLnkRequestModalOpen,
        draft: lnkRequestDraft,
        naming: lnkRequestNaming,
        search: lnkRequestSearch,
        composerMode: lnkRequestComposerMode,
        targetKey: lnkRequestTargetKey,
        selectedIds: selectedLnkIds,
        orderIds: preservedLnkOrderIds,
      }
      return () => {
        setLnkRequestDraft(previous.draft)
        setLnkRequestNaming(previous.naming)
        setLnkRequestSearch(previous.search)
        setLnkRequestComposerMode(previous.composerMode)
        setLnkRequestTargetKey(previous.targetKey)
        setSelectedLnkIds(previous.selectedIds)
        setPreservedLnkOrderIds(previous.orderIds)
        setIsLnkRequestModalOpen(previous.open)
      }
    }
    if (destination === 'lnk-result-manager') {
      const previous = {
        open: isLnkResultManagerOpen,
        methodKey: managedLnkResultMethodKey,
        conclusionDrafts: managedLnkConclusionDrafts,
        orderIds: managedLnkResultOrderIds,
        targetKey: managedLnkResultTargetKey,
        changeHint: managedLnkResultChangeHint,
        pendingChanges: managedLnkPendingResultChanges,
      }
      return () => {
        setManagedLnkResultMethodKey(previous.methodKey)
        setManagedLnkConclusionDrafts(previous.conclusionDrafts)
        setManagedLnkResultOrderIds(previous.orderIds)
        setManagedLnkResultTargetKey(previous.targetKey)
        setManagedLnkResultChangeHint(previous.changeHint)
        setManagedLnkPendingResultChanges(previous.pendingChanges)
        setIsLnkResultManagerOpen(previous.open)
      }
    }
    if (destination === 'lnk-result-dialog') {
      const previous = {
        open: isLnkResultModalOpen,
        draft: lnkResultDraft,
        orderIds: preservedLnkOrderIds,
      }
      return () => {
        setLnkResultDraft(previous.draft)
        setPreservedLnkOrderIds(previous.orderIds)
        setIsLnkResultModalOpen(previous.open)
      }
    }
    if (destination === 'pre-lnk-manager') {
      const previous = {
        open: isPreHeatTreatmentResultManagerOpen,
        rowIds: preHeatTreatmentResultManagerRowIds,
        relationId: preHeatTreatmentResultManagerInitialRelationId,
        mode: preHeatTreatmentResultManagerMode,
      }
      return () => {
        setPreHeatTreatmentResultManagerRowIds(previous.rowIds)
        setPreHeatTreatmentResultManagerInitialRelationId(previous.relationId)
        setPreHeatTreatmentResultManagerMode(previous.mode)
        setIsPreHeatTreatmentResultManagerOpen(previous.open)
      }
    }
    if (destination === 'psto-request-manager') {
      const previous = {
        open: isPstoRequestManagerOpen,
        name: managedPstoRequestName,
        date: managedPstoRequestDate,
      }
      return () => {
        setManagedPstoRequestName(previous.name)
        setManagedPstoRequestDate(previous.date)
        setIsPstoRequestManagerOpen(previous.open)
      }
    }
    if (destination === 'psto-result-manager') {
      const previous = {
        open: isPstoResultManagerOpen,
        registryAll: isPstoResultRegistryAll,
        panel: historyPanel.current,
        resultDraft: pstoResultDraft,
      }
      return () => {
        historyPanel.current = previous.panel
        setIsPstoResultRegistryAll(previous.registryAll)
        setPstoResultDraft(previous.resultDraft)
        setIsPstoResultManagerOpen(previous.open)
      }
    }
    const previous = {
      open: isDuplicateControlModalOpen,
      draft: duplicateControlDraft,
    }
    return () => {
      setDuplicateControlDraft(previous.draft)
      setIsDuplicateControlModalOpen(previous.open)
    }
  }

  async function openWorkflowRootCauseAction(action: WorkflowRootCauseAction) {
    if (!canLeaveLnkResultEditor()) return
    const target = action.target
    let currentRow: Awaited<ReturnType<typeof getWeldJointById>>
    try {
      currentRow = await getWeldJointById({ data: { id: target.rowId } })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Не удалось загрузить стык для исправления.')
      return
    }
    if (!canLeaveLnkResultEditor()) return
    if (!currentRow) {
      setMessage('Стык для исправления больше не найден. Обновите расчет и повторите действие.')
      return
    }
    const row = currentRow as WeldRow
    if (target.kind === 'lnk-control' && target.stage === 'beforeHeatTreatment' && target.intent === 'complete-stage') {
      const nextAction = getPreHeatTreatmentStageCompletionNextAction(target, row)
      if (!nextAction) {
        setMessage('Этап НК до ТО уже изменился или выключен. Обновите расчет диспетчера и повторите действие.')
        return
      }
      setIsDispatcherWorkspaceOpen(false)
      runJointNextAction(row, nextAction, {
        preHeatTreatmentRequestMethodCode: target.methodCode as PreHeatTreatmentLnkMethodCode,
      })
      return
    }
    if (target.kind === 'psto-cycle' && target.intent === 'complete-stage') {
      const nextAction = getPstoStageCompletionNextAction(target, row)
      if (!nextAction) {
        setMessage('Этап ПСТО/ТВМТ уже изменился. Обновите расчет диспетчера и повторите действие.')
        return
      }
      setIsDispatcherWorkspaceOpen(false)
      runJointNextAction(row, nextAction)
      return
    }
    const destination = getWorkflowRootCauseDestination(target, row)
    const restore = captureWorkflowRootCauseRestore(destination)
    workflowRootCauseStackRef.current.push({ action, destination, restore })
    setCurrentWorkflowRootCauseAction(action)
    setCurrentWorkflowRootCauseDestination(destination)

    try {
      if (destination === 'weld-form' && target.kind === 'weld-field') {
        setEditing({ record: row, focusField: target.fieldKey })
      } else if (destination === 'lnk-request-dialog' && target.kind === 'lnk-control') {
        const method = LNK_METHODS.find((candidate) => candidate.code === target.methodCode)
        if (!method) throw new Error('Вид контроля для исправления не найден.')
        const defaultDraft = createDefaultLnkRequestDraft()
        const currentDate = String(row[method.requestDateKey] ?? '').trim().slice(0, 10)
        setPreservedLnkOrderIds([...new Set([...lnkRows.map((candidate) => candidate.id), row.id])])
        setSelectedLnkIds(new Set([row.id]))
        setLnkRequestDraft({
          ...defaultDraft,
          requestDate: currentDate || defaultDraft.requestDate,
          methods: new Set([method.requestKey]),
        })
        setLnkRequestNaming(defaultLnkRequestNaming)
        setLnkRequestSearch(String(row.joint ?? row.line ?? ''))
        setLnkRequestComposerMode('create')
        setLnkRequestTargetKey('')
        setIsLnkRequestModalOpen(true)
      } else if (destination === 'lnk-request-manager' && target.kind === 'lnk-control') {
        const method = LNK_METHODS.find((candidate) => candidate.code === target.methodCode)
        const identity = getCurrentWorkflowRequestIdentity(target, row)
        if (!method || !identity?.name) throw new Error('Заявка ЛНК для исправления уже изменилась.')
        setManagedLnkRequestName(identity.name)
        setManagedLnkRequestDate(identity.date)
        setLnkWorkflowRequestSearch(identity.name)
        setIsLnkRequestManagerOpen(true)
      } else if (destination === 'lnk-result-manager' && target.kind === 'lnk-control') {
        const method = LNK_METHODS.find((candidate) => candidate.code === target.methodCode)
        if (!method) throw new Error('Вид контроля для исправления не найден.')
        setManagedLnkResultMethodKey(method.requestKey)
        setManagedLnkConclusionDrafts({})
        setManagedLnkResultOrderIds([row.id])
        setManagedLnkResultTargetKey(getManagedLnkResultChangeKey(row.id, method.requestKey))
        setManagedLnkResultChangeHint(null)
        setManagedLnkPendingResultChanges({})
        setIsLnkResultManagerOpen(true)
      } else if (destination === 'lnk-result-dialog' && target.kind === 'lnk-control') {
        const method = LNK_METHODS.find((candidate) => candidate.code === target.methodCode)
        if (!method) throw new Error('Вид контроля для исправления не найден.')
        const requestName = String(row[method.requestKey] ?? '').trim()
        const requestDate = String(row[method.requestDateKey] ?? '').trim()
        if (!requestName) throw new Error(`Для ${method.code} сначала нужна заявка.`)
        setPreservedLnkOrderIds([...new Set([...lnkRows.map((candidate) => candidate.id), row.id])])
        setLnkResultDraft({
          ...createDefaultLnkResultDraft(defaultLnkConclusionNaming),
          requestName,
          requestDate,
          methodKey: method.requestKey,
          rowIds: new Set([row.id]),
          search: String(row.joint ?? row.line ?? ''),
        })
        setIsLnkResultModalOpen(true)
      } else if (destination === 'pre-lnk-manager' && target.kind === 'lnk-control') {
        setPreHeatTreatmentResultManagerRowIds([row.id])
        setPreHeatTreatmentResultManagerInitialRelationId(target.relationId ?? null)
        setPreHeatTreatmentResultManagerMode(target.documentPart === 'request' ? 'request' : 'result')
        setIsPreHeatTreatmentResultManagerOpen(true)
      } else if (destination === 'psto-request-manager' && target.kind === 'psto-cycle') {
        const identity = getCurrentWorkflowRequestIdentity(target, row)
        if (!identity?.name) throw new Error('Заявка ПСТО для исправления уже изменилась.')
        setManagedPstoRequestName(identity.name)
        setManagedPstoRequestDate(identity.date)
        setPstoWorkflowRequestSearch(identity.name)
        setIsPstoRequestManagerOpen(true)
      } else if (destination === 'psto-result-manager' && target.kind === 'psto-cycle') {
        historyPanel.current = 'history'
        setPstoResultDraft((current) => ({ ...current, rowIds: new Set([row.id]) }))
        setIsPstoResultRegistryAll(false)
        setIsPstoResultManagerOpen(true)
      } else if (destination === 'duplicate-control' && target.kind === 'duplicate-control') {
        const control = row.duplicateControls?.find((candidate) => candidate.id === target.relationId)
        setIsDuplicateControlRegistryOpen(false)
        setDuplicateControlDraft(control ? {
          id: control.id,
          expectedVersion: String(control.version ?? ''),
          rowIds: new Set([control.weldJointId]),
          methods: new Set([control.method]),
          result: control.result,
          controlDate: control.controlDate,
          conclusion: control.conclusion,
          conclusionDate: control.conclusionDate,
          search: String(row.joint ?? ''),
        } : {
          ...createEmptyDuplicateControlDraft(),
          rowIds: new Set([row.id]),
          search: String(row.joint ?? ''),
        })
        setIsDuplicateControlModalOpen(true)
      }
      setMessage(`${action.label}. После исправления вы вернетесь в исходное окно.`)
    } catch (error) {
      workflowRootCauseStackRef.current.pop()
      restore()
      setCurrentWorkflowRootCauseAction(workflowRootCauseStackRef.current.at(-1)?.action ?? null)
      setCurrentWorkflowRootCauseDestination(workflowRootCauseStackRef.current.at(-1)?.destination ?? null)
      setMessage(error instanceof Error ? error.message : 'Не удалось открыть место исправления.')
    }
  }

  async function editPercentageLineTaskStamp(task: PercentageLineControlTask) {
    if (task.issue !== 'new-welder') return
    const record = await getWeldJointById({ data: { id: task.row.id } })
    if (!record) {
      setMessage('Стык для редактирования не найден')
      return
    }
    captureReportContext('weldingJournal')
    setActiveReport('weldingJournal', { editor: String(record.id), field: findOfficialWeldRowStampField(record as WeldRow, task.stamp) ?? 'stamp1K' })
    setChainRecord(null)
    setColumnFilters(buildPercentageLineStampFilters(task))
    setEditing({
      record: record as WeldRow,
      focusField: findOfficialWeldRowStampField(record as WeldRow, task.stamp) ?? 'stamp1K',
    })
    setMessage(`Открыто редактирование стыка ${String(task.row.joint ?? '-')}: проверь официальное клеймо ${task.stamp}`)
  }

  function openWelderSuspensionFromPercentageLineTask(task: PercentageLineControlTask) {
    if (task.issue !== 'suspend-welder') return
    captureReportContext('welderStamps')
    setActiveReport('welderStamps')
    setChainRecord(null)
    resetWelderStampSuspensionForm()
    updateWelderStampSuspensionDraft('naksStamp', task.stamp)
    updateWelderStampSuspensionDraft('suspendedFrom', task.suspensionFrom || String(task.row.weldDate ?? ''))
    setWelderStampSuspensionEditorOpenSignal((current) => current + 1)
    setMessage(`Открыто добавление отстранения для клейма ${task.stamp}. Проверь дату и сохрани запись.`)
  }

  async function runDispatcherTaskAction(
    selectedRow: WeldRow,
    task: RepeatedJointTask,
    action: DispatcherTaskActionId | DispatcherTaskActionSpec,
    fromJointPicture = false,
  ) {
    const actionId = typeof action === 'string' ? action : action.id
    if (actionId === 'restore-coil' && task.kind === 'check' && task.systemWarningCode === 'СП-09') {
      setCoilCorrectionTarget({ rootId: task.row.id })
      return
    }
    if (actionId === 'open-root-cause' && typeof action !== 'string' && action.rootCauseAction) {
      await openWorkflowRootCauseAction(action.rootCauseAction)
      return
    }
    if (actionId === 'create-joint' && (task.kind === 'create' || task.kind === 'coil')) {
      await createRepeatedJoint(task, { fromChain: true })
      return
    }
    if (actionId === 'create-early-coil' && task.kind === 'create') {
      await runProtectedEdit('досрочная врезка катушки', () => createEarlyCoil(task, { fromChain: true }))
      return
    }
    if (actionId === 'delete-joint' && task.kind === 'delete') {
      await runProtectedDelete(
        'удаление повторного стыка',
        () => deleteObsoleteRepeatedJoint(task, { fromChain: true }),
      )
      return
    }
    if (actionId === 'rename-joint' && task.kind === 'rename') {
      await runProtectedEdit(
        'переименование стыка',
        () => renameObsoleteRepeatedJoint(task, { fromChain: true }),
      )
      return
    }
    if (actionId === 'toggle-officiality') {
      openDispatcherTaskOfficiality(task)
      return
    }
    if (actionId === 'accept-warning' && task.kind === 'percentage-line-control') {
      await acceptPercentageLineTask(task)
      return
    }
    if (actionId === 'edit-stamp' && task.kind === 'percentage-line-control') {
      await runProtectedEdit('редактирование клейма стыка', () => editPercentageLineTaskStamp(task))
      return
    }
    if (actionId === 'suspend-welder' && task.kind === 'percentage-line-control') {
      await runProtectedEdit(
        'добавление отстранения сварщика',
        () => openWelderSuspensionFromPercentageLineTask(task),
      )
      return
    }
    if (actionId === 'open-line-program' && task.kind === 'line-consistency') {
      percentageLineNavigationRequestIdRef.current += 1
      setPercentageLineNavigationRequest({ id: percentageLineNavigationRequestIdRef.current, action: 'open-line',
        family: isTConnectionType(task.row.connectionType) ? 'supports' : undefined,
        projectTitle: task.projectTitle, subtitleCode: task.subtitleCode, line: task.line, stamp: '',
        jointId: task.row.id })
      captureReportContext('percentageLines'); setChainRecord(null); setActiveReport('percentageLines')
      return
    }
    if (actionId === 'assign-percentage-controls' && task.kind === 'percentage-line-control') {
      percentageLineNavigationRequestIdRef.current += 1
      setPercentageLineNavigationRequest({
        id: percentageLineNavigationRequestIdRef.current,
        action: 'assign-missing-controls',
        projectTitle: task.projectTitle,
        subtitleCode: task.subtitleCode,
        line: task.line,
        stamp: task.stamp,
        family: isTConnectionType(task.row.connectionType) ? 'supports' : undefined,
        demandKind: task.demandKind,
        // The picture targets its joint; the dispatcher still targets the
        // stamp whose quota needs attention, including off-screen stamps.
        jointId: fromJointPicture ? selectedRow.id : undefined,
      })
      captureReportContext('percentageLines')
      setChainRecord(null)
      setActiveReport('percentageLines')
      setMessage(`Открываем назначение контроля по линии ${task.line}${task.stamp ? `, клеймо ${task.stamp}` : ''}.`)
      return
    }
    if (actionId === 'open-psto-program' && task.kind === 'line-consistency') {
      captureReportContext('heatTreatment')
      setChainRecord(null)
      if (activeReport !== 'heatTreatment') {
        setHeatTreatmentFilters(buildLineFilters(task.row))
        setActiveReport('heatTreatment', { panel: 'program' })
      } else {
        openPstoLineProgramForRow(task.row)
      }
      return
    }
    if (actionId === 'open-lnk') {
      openRowsInReport([task.row], 'lnk')
      return
    }
    if (actionId === 'open-psto') {
      openRowsInReport([task.row], 'heatTreatment')
      return
    }
    if (actionId === 'open-stamp-registry') {
      const stamps = task.kind === 'percentage-line-control'
        ? [task.stamp]
        : getOfficialWeldRowStamps(task.row)
      const stamp = stamps.length === 1 ? stamps[0] : ''
      captureReportContext('welderStamps')
      setChainRecord(null)
      setWelderStampFilters(createEmptyWelderStampFilters())
      setWelderStampSearch(stamp)
      setActiveReport('welderStamps')
      setMessage(
        stamp
          ? `Открыт реестр клейм: ${stamp}.`
          : stamps.length > 1
            ? `Открыт реестр клейм. На стыке несколько клейм: ${stamps.join(', ')}.`
            : 'Открыт реестр клейм.',
      )
      return
    }
    if (actionId === 'edit-weld') {
      await runProtectedEdit('редактирование стыка', async () => {
        const currentRow = await getWeldJointById({ data: { id: task.row.id } })
        if (!currentRow) {
          setMessage('Стык больше не найден. Обновите картину стыка и повторите действие.')
          return
        }
        captureReportContext('weldingJournal')
        setChainRecord(null)
        setColumnFilters(buildExactJointFilters(currentRow))
        const focusField = task.kind === 'check' && task.reason === CHAIN_ACTUALITY_REASON ? 'revisionActuality'
          : getDispatcherTaskSettingId(task) === 'check-technology-card' ? 'technologyCardNumber' : undefined
        setActiveReport('weldingJournal', { editor: String(currentRow.id), ...(focusField ? { field: focusField } : {}) })
        setEditing({ record: currentRow, focusField })
      })
      return
    }
    if (actionId === 'show-task') showRepeatedJointTask(task)
  }

  const reportContextLoadError =
    (lnkWorkflowRowsQuery.isEnabled ? lnkWorkflowRowsQuery.error : null) ??
    (lnkWorkflowSummaryQuery.isEnabled ? lnkWorkflowSummaryQuery.error : null) ??
    (lnkWorkflowRequestSummaryQuery.isEnabled ? lnkWorkflowRequestSummaryQuery.error : null) ??
    (pstoWorkflowRowsQuery.isEnabled ? pstoWorkflowRowsQuery.error : null) ??
    (pstoWorkflowAvailabilityQuery.isEnabled ? pstoWorkflowAvailabilityQuery.error : null) ??
    (finalStatusContextQuery.isEnabled ? finalStatusContextQuery.error : null)
  const reportLoadError = reportContextLoadError ?? (isServerPagedTab ? reportGridQuery.error : null)
  const reportLoadErrorMessage = reportLoadError instanceof Error ? reportLoadError.message : null
  const reportSummaryBarProps = {
    ...createReportSummaryBarProps({
      activeReport,
      left: stickyLeft,
      isLoading: isServerPagedTab ? reportGridQuery.isLoading : false,
      summaryStatus: isServerPagedTab ? reportGridQuery.summaryStatus : undefined,
      summaryError: reportGridQuery.summaryError instanceof Error ? reportGridQuery.summaryError.message : undefined,
      onRetrySummary: isServerPagedTab ? reportGridQuery.retrySummary : undefined,
      rowsError: isServerPagedTab && reportGridQuery.error instanceof Error ? reportGridQuery.error.message : undefined,
      onRetryRows: isServerPagedTab ? () => { void reportGridQuery.refetch() } : undefined,
      weldingRows: activeReport === 'weldingJournal' ? filteredVisibleRows : rows,
      weldingRowCount: activeReport === 'weldingJournal' && isServerPagedTab ? reportGridQuery.totalCount : undefined,
      acceptedWdiTotal:
        activeReport === 'weldingJournal' && isServerPagedTab ? reportGridQuery.acceptedWdiTotal : filteredAcceptedWdiTotal,
      heatTreatmentRows: activeReport === 'heatTreatment' ? filteredVisibleRows : heatTreatmentRows,
      heatTreatmentRowCount: activeReport === 'heatTreatment' && isServerPagedTab ? reportGridQuery.totalCount : undefined,
      selectedHeatTreatmentRowCount: selectedHeatTreatmentIds.size,
      lnkRows: activeReport === 'lnk' ? filteredVisibleRows : lnkRows,
      lnkRowCount: activeReport === 'lnk' && isServerPagedTab ? reportGridQuery.totalCount : undefined,
      availableLnkRequestRows: activeReport === 'lnk' ? filteredAvailableLnkRequestRowsForSummary : availableLnkRequestRows,
      availableLnkRequestRowCount:
        activeReport === 'lnk' && isServerPagedTab ? reportGridQuery.availableRequestCount : undefined,
      welderStamps,
      filteredWelderStamps,
    }),
    ...(isServerPagedTab
      ? {
          quickSearchValue: activeColumnFilters.search ?? '',
          onQuickSearchChange: (search: string) => {
            activeFiltersSetter((current) => {
              const next = { ...current }
              if (search) next.search = search
              else delete next.search
              return next
            })
          },
        }
      : {}),
  }
  const reportNotificationToastProps = {
    message: reportLoadErrorMessage ?? selectionWarning ?? lnkNotice ?? message ?? undefined,
    tone: reportLoadErrorMessage || selectionWarning
      ? 'error' as const
      : lnkNotice
        ? 'success' as const
        : 'info' as const,
    onDismiss: reportLoadErrorMessage
      ? undefined
      : selectionWarning
        ? dismissSelectionWarning
        : lnkNotice
        ? dismissLnkNotice
        : dismissMessage,
  }

  const reportTaskPanelsProps = createReportTaskPanelsProps({
    activeReport,
    repeatedJointTasks: visibleRepeatedJointTasks,
    repeatedJointTaskGroups: visibleRepeatedJointTaskGroups,
    repeatedJointTaskCount: isServerPagedTab
      ? dispatcherTaskSnapshot.repeatedJointTaskCount
      : visibleRepeatedJointTasks.length,
    computedRevision: dispatcherTaskSnapshot.data?.computedRevision,
    taskFilterOptions: dispatcherTaskSnapshot.taskFilterOptions,
    hasMoreTasks: dispatcherTaskSnapshot.hasMoreTasks,
    onLoadMoreTasks: () => { void dispatcherTaskSnapshot.loadMoreTasks() },
    isTaskBatchLoading: dispatcherTaskSnapshot.isTaskBatchLoading,
    taskBatchError: dispatcherTaskSnapshot.taskBatchError instanceof Error
      ? dispatcherTaskSnapshot.taskBatchError.message
      : undefined,
    onRetryTaskBatch: () => { void dispatcherTaskSnapshot.retryTaskBatch() },
    onRefreshTasks: dispatcherTaskSnapshot.refreshTasks,
    dispatcherTasksRefreshing: isServerPagedTab && (
      dispatcherTaskSnapshot.isRefreshing || (
        dispatcherTaskSnapshot.data?.isFresh === false && !dispatcherTaskSnapshot.error
      )
    ),
    dispatcherWorkspaceOpen: isDispatcherWorkspaceOpen,
    onDispatcherWorkspaceOpenChange: setIsDispatcherWorkspaceOpen,
    welderStampExpiryTasks: visibleWelderStampExpiryTasks,
    welderStampNotificationGroups: visibleWelderStampNotificationGroups,
    stickyLeft,
    handlers: dispatcherTaskCardProps,
    isTaskExpanded: isRepeatedJointTaskExpanded,
    onToggleDetails: toggleRepeatedJointTaskDetails,
    onCollapseTaskDetails: resetExpandedRepeatedJointTasks,
    onDismissTasks: dismissRepeatedJointTasks,
  })
  function runJointNextAction(
    row: WeldRow,
    action: JointNextAction,
    options: JointNextActionOptions = {},
  ) {
    if (action.kind === 'dispatcherTask' && !options.runDispatcherAction &&
      !snapshotAdviceTasks.some(task => task.key === action.taskKey)) {
      openChainPicture(row, { initialTab: 'actions', focusedTaskKey: action.taskKey })
      return
    }
    const targetReport = action.kind === 'editWeld' || (action.kind === 'dispatcherTask' && !options.runDispatcherAction)
      ? 'weldingJournal'
      : action.kind === 'pstoRequest' || action.kind === 'pstoResult' || action.kind === 'tvmtRequest' || action.kind === 'tvmtResult'
        ? 'heatTreatment'
        : action.kind === 'preLnkRequest' || action.kind === 'preLnkResult' || action.kind === 'primaryLnkRequest' || action.kind === 'primaryLnkResult'
          ? 'lnk'
          : null
    if (targetReport) captureReportContext(targetReport)
    setChainRecord(null)
    if (targetReport && targetReport !== activeReport) {
      if (action.kind === 'dispatcherTask') {
        deferredJointNextActionRef.current = { targetReport, row, action, ...options }
        setActiveReport(targetReport)
      } else if (action.kind === 'editWeld') {
        setActiveReport(targetReport, { editor: String(row.id) })
      } else {
        const isRequest = action.kind.endsWith('Request')
        const method = action.kind === 'preLnkRequest' ? options.preHeatTreatmentRequestMethodCode
          : action.kind === 'preLnkResult' || action.kind === 'primaryLnkResult' ? action.methodCode : null
        const screen: Record<string, string> = { rowId: String(row.id), panel: isRequest ? 'request-editor' : 'result-editor' }
        if (targetReport === 'lnk') screen.stage = action.kind.startsWith('pre') ? 'beforeHeatTreatment' : 'primary'
        if (method) screen.method = method
        if (action.kind === 'tvmtRequest' || action.kind === 'tvmtResult') { screen.panel = 'tvmt'; screen.mode = isRequest ? 'request' : 'result' }
        setActiveReport(targetReport, screen)
      }
      return
    }
    openJointNextAction(row, action, options)
  }

  function openJointNextAction(
    row: WeldRow,
    action: JointNextAction,
    options: JointNextActionOptions = {},
  ) {
    if (action.kind === 'editWeld') {
      setEditing({ record: row })
      return
    }
    if (action.kind === 'preLnkRequest' || action.kind === 'preLnkResult') {
      setSelectedLnkIds(new Set([row.id]))
      openPreHeatTreatmentLnkWorkflow(
        action.kind === 'preLnkRequest' ? 'request' : 'result',
        action.kind === 'preLnkResult'
          ? action.methodCode as PreHeatTreatmentLnkMethodCode | undefined
          : options.preHeatTreatmentRequestMethodCode,
      )
      return
    }
    if (action.kind === 'pstoRequest' || action.kind === 'pstoResult') {
      setSelectedHeatTreatmentIds(new Set([row.id]))
      openPstoRepeatWorkflow(action.kind === 'pstoRequest' ? 'request' : 'result')
      return
    }
    if (action.kind === 'tvmtRequest' || action.kind === 'tvmtResult') {
      setSelectedHeatTreatmentIds(new Set([row.id]))
      openTvmtWorkflow(action.kind === 'tvmtRequest' ? 'request' : 'result')
      return
    }
    if (action.kind === 'primaryLnkRequest') {
      openCreateLnkRequestModalForRow(row)
      return
    }
    if (action.kind === 'primaryLnkResult') {
      const method = getPendingLnkResultMethods(row, controlProcessSettings)
        .find((candidate) => candidate.code === action.methodCode)
      if (method) openAddLnkResultModalForMethod(row, method.requestKey)
      else openAddLnkResultModalForRow(row)
      return
    }
    if (action.kind === 'dispatcherTask') {
      const task = adviceRepeatedJointTasks.find((candidate) => candidate.key === action.taskKey)
      if (options.runDispatcherAction && task && action.taskActionId) {
        void runDispatcherTaskAction(row, task, action.taskAction ?? action.taskActionId, true)
        return
      }
      openRowsInReport([task?.row ?? row], 'weldingJournal')
      if (task) {
        restoreDismissedRepeatedJointTask(task)
        setExpandedRepeatedJointTaskKeys(new Set([task.key]))
        window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
      }
      setMessage(task
        ? `${action.title}. Нужная задача диспетчера раскрыта над таблицей.`
        : 'Задача диспетчера уже изменилась. Обновите отчет и откройте цепочку повторно.')
    }
  }

  function openPstoLineProgramForRow(row: WeldRow) {
    setHeatTreatmentFilters(buildLineFilters(row))
    openPstoLineProgram()
    setMessage(`Открыта программа ПСТО для проверки линии ${row.line}.`)
  }

  useEffect(() => {
    const deferred = deferredJointNextActionRef.current
    if (!deferred || deferred.targetReport !== activeReport) return
    deferredJointNextActionRef.current = null
    openJointNextAction(deferred.row, deferred.action, {
      runDispatcherAction: deferred.runDispatcherAction,
      preHeatTreatmentRequestMethodCode: deferred.preHeatTreatmentRequestMethodCode,
    })
  }, [activeReport])
  const reportChainDialogProps = createReportChainDialogProps({
    chainRecord,
    initialTab: chainPictureIntent.initialTab,
    focusedTaskKey: chainPictureIntent.focusedTaskKey,
    chainRows,
    transitions: chainTransitions,
    earlyCoilCandidates: chainEarlyCoilCandidates,
    chainNotice,
    dispatcherTasks: adviceRepeatedJointTasks,
    taskContextRevision: needsTaskContext ? taskContextRevision : undefined,
    taskContextPending: chainTaskContext.pending && !dispatcherTaskSnapshot.error,
    taskContextError: chainTaskContext.error?.message ?? (needsTaskContext && dispatcherTaskSnapshot.error instanceof Error ? dispatcherTaskSnapshot.error.message : undefined),
    controlProcessSettings,
    errorMessage: chainRowsError,
    isLoading: isChainRowsLoading,
    onClose: () => setChainRecord(null),
    onOpenBase: openChainBaseInCurrentReport,
    onOpenRow: openChainRowInCurrentReport,
    onOpenDocument: openReportDocument,
    onOpenReport: (row, report) => openRowsInReport([row], report),
    onOpenLineInDispatcher: openLineInDispatcher,
    onEditRow: openWeldEditorFromJointPicture,
    onOpenCoilCorrection: row => setCoilCorrectionTarget({ rootId: row.id }),
    onRunNextAction: (row, action) => runJointNextAction(row, action, { runDispatcherAction: true }),
    onRunDispatcherTaskAction: (row, task, action) => runDispatcherTaskAction(row, task, action, true),
    canCreateRepeatedJoint: true,
    isRepeatedJointPending: repeatedJointMutation.isPending,
    onCreateRepeatedJoint: (task) => createRepeatedJoint(task, { fromChain: true }),
    canRenameRepeatedJoint: true,
    isRenameRepeatedJointPending: renameRepeatedJointMutation.isPending,
    onRenameRepeatedJoint: (task) =>
      runProtectedEdit('переименование стыка', () => renameObsoleteRepeatedJoint(task, { fromChain: true })),
    canCreateEarlyCoil: true,
    isEarlyCoilPending: earlyCoilMutation.isPending,
    onCreateEarlyCoil: (row, candidate) =>
      runProtectedEdit('досрочная врезка катушки', () => createEarlyCoilFromChain(row, candidate)),
    onOpenOfficiality: openLnkOfficialityWorkflowForRow,
    onRetry: () => {
      void retryChainRows()
      void dispatcherTaskSnapshot.refreshTasks().then(revision => {
        if (revision === taskContextRevision) return chainTaskContext.refetch()
      }).catch(() => { /* Snapshot errors already expose an explicit retry. */ })
    },
  })
  const activeRootCauseTarget = currentWorkflowRootCauseAction?.target
  const saveEditedWeld = (value: WeldInput) => {
    if (!editing) return
    const saveValue: WeldDraft = {
      ...value,
      officiality: editing.record.officiality ?? null,
      id: editing.record.id,
    }
    if (!saveValue.id) {
      saveMutation.mutate(saveValue)
      return
    }

    const lineMoveSaveData = getPstoLineMoveSaveData(saveValue)
    saveMutation.mutate(lineMoveSaveData
      ? { ...saveValue, ...lineMoveSaveData }
      : saveValue)
  }
  const reportWeldEditorProps = createReportWeldEditorProps({
    onOpenRoot: async (id) => {
      if (!await confirmAction({ title: 'Открыть исходный стык?', description: 'Несохранённые изменения текущей карточки будут отменены.', confirmLabel: 'Открыть' })) return
      await handleProtectedEditRecord({ id } as WeldRow)
    },
    editing,
    suggestionRows: rows.length > 0 ? rows : undefined,
    stampSelectOptions: getWeldFormStampSelectOptions,
    getExternalSaveBlockReason: (draft) => {
      const stampReason = shouldValidateOfficialStampCompatibilityForSave(draft, editing?.record)
        ? getOfficialStampCompatibilitySaveBlockReason(draft, welderStamps, {
            saveCheckSettings,
            suspensions: welderStampSuspensions,
          })
        : null
      return stampReason ?? getPstoLineMoveSaveBlockReason(draft)
    },
    onLineIdentityChange: checkEditedWeldLineMove,
    preSaveDecision: pstoLineMovePreSaveDecision,
    isSaving: saveMutation.isPending,
    onCancel: () => {
      if (currentWorkflowRootCauseDestination === 'weld-form') {
        returnFromWorkflowRootCause()
        return
      }
      resetPstoLineMoveDraftState()
      setEditing(null)
    },
    onSave: (value) =>
      runProtectedEdit('сохранение стыка', () => saveEditedWeld(value)),
    moveDialogProps: pstoLineMoveDraftState?.status === 'required' && pstoLineMoveDraftState.dialogOpen
      ? {
          preview: pstoLineMoveDraftState.preview,
          initialDecisions: pstoLineMoveDraftState.decisions,
          pending: false,
          error: null,
          onClose: () => {
            const current = pstoLineMoveDraftStateRef.current
            if (current?.status !== 'required') return
            commitPstoLineMoveDraftState({ ...current, dialogOpen: false })
          },
          onConfirm: confirmPstoLineMove,
        }
      : null,
    elevated: currentWorkflowRootCauseDestination === 'weld-form',
    onRunRootCauseAction: openWorkflowRootCauseAction,
  })
  const reportFieldEditorProps = createReportFieldEditorProps({
    editing: heatTreatmentFieldEditing,
    requestOptions: lnkRequestOptions,
    isSaving: heatTreatmentFieldMutation.isPending || lnkFieldMutation.isPending,
    isContextReady: !Boolean(
      heatTreatmentFieldEditing &&
        (heatTreatmentFieldEditing.report === 'lnk' ? !isLnkRowsContextReady : !isPstoRowsContextReady),
    ),
    onChange: (value) => setHeatTreatmentFieldEditing((current) => (current ? { ...current, value } : current)),
    onClose: () => setHeatTreatmentFieldEditing(null),
    onSave: () => runProtectedEdit('сохранение поля отчета', saveEditedHeatTreatmentField),
  })
  const reportRkExposureDialogProps = rkExposureEditing
    ? {
        editing: rkExposureEditing,
        isSaving: rkExposureMutation.isPending,
        onClose: () => setRkExposureEditing(null),
        onSave: ({ lines, confirmedDiameter }: {
          lines: import('@/lib/rk-exposure').RkExposureLine[]
          confirmedDiameter: number | null
        }) => {
          void runProtectedEdit('сохранение снимков и описания РК', () => {
            rkExposureMutation.mutate({
              record: rkExposureEditing.record,
              lines,
              confirmedDiameter,
              stage: rkExposureEditing.stage,
            })
          })
        },
      }
    : null
  const confirmClearSelectedRows = async (
    selectedCount: number,
    contextLabel: string,
    onConfirm: () => void,
    warning?: string,
  ) => {
    if (selectedCount === 0) return
    const confirmed = await confirmAction({
      title: 'Снять весь выбор?',
      itemName: `Выбрано стыков: ${selectedCount}`,
      description: `Все галочки будут сняты в окне ${contextLabel}. Данные сварочного журнала не изменятся.`,
      warning,
      confirmLabel: 'Снять выбор',
      tone: 'warning',
    })
    if (confirmed) onConfirm()
  }

  const openModalRowsInWeldingJournal = (dialogRows: readonly WeldRow[], sourceLabel: string) => {
    const opened = openJournalSelectionInNewTab(
      dialogRows.map((row) => row.id),
      sourceLabel,
    )
    if (!opened) {
      setMessage('Браузер заблокировал открытие сварочного журнала в новой вкладке.')
    }
  }
  const copyManagerDocumentName = (documentName: string) => {
    void copyTextToClipboard(documentName)
      .then((copied) => setMessage(copied ? 'Название документа скопировано.' : 'Не удалось скопировать название документа.'))
      .catch(() => setMessage('Не удалось скопировать название документа.'))
  }

  const reportPstoDialogsProps = createReportPstoDialogsProps({
    requestModalOpen: isPstoRequestModalOpen,
    request: {
      nextRequestName: nextPstoRequestName,
      nextRequestNumber: nextPstoRequestNumber,
      selectedRows: selectedHeatTreatmentRows,
      requestNaming: pstoRequestNaming,
      requestDate: pstoRequestDate,
      requestSearch: pstoRequestSearch,
      message,
      requestManagerOptions: pstoRequestManagerOptions,
      heatTreatmentRowsCount: heatTreatmentRows.length,
      filteredRows: filteredPstoRequestRows,
      requestRows: heatTreatmentRows,
      availableRowsCount: filteredAvailablePstoRequestRows.length,
      selectedIds: selectedHeatTreatmentIds,
      isContextReady: isPstoRowsContextReady,
      isPending: pstoRequestMutation.isPending,
      saveCheckSettings,
      onClose: closeCreatePstoRequestModal,
      onOpenRequestManager: () => {
        setPstoWorkflowRequestSearch('')
        openPstoRequestManager()
      },
      onRequestNamingChange: setPstoRequestNaming,
      onRequestDateChange: setPstoRequestDate,
      onRequestSearchChange: setPstoRequestSearch,
      onClearSelection: () => {
        void confirmClearSelectedRows(
          selectedHeatTreatmentIds.size,
          'создания заявки ПСТО',
          () => setSelectedHeatTreatmentIds(new Set()),
        )
      },
      onSetSelectedRows: (rowIds) => setSelectedHeatTreatmentIds(new Set(rowIds)),
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onToggleAllRows: toggleAllPstoRequestRows,
      onToggleRow: togglePstoRequestRow,
      onSubmit: () => runProtectedEdit('создание заявки ПСТО', submitCreatePstoRequest),
      onRunRootCauseAction: openWorkflowRootCauseAction,
    },
    filteredAvailableRequestRows: filteredAvailablePstoRequestRows,
    requestManagerOpen: isPstoRequestManagerOpen,
    requestManager: {
      elevated: currentWorkflowRootCauseDestination === 'psto-request-manager',
      requestName: managedPstoRequestName,
      requestDate: managedPstoRequestDate,
      requestOptions: pstoRequestManagerOptions,
      requestOptionsHasMore: pstoWorkflowRequestOptionsQuery.data?.hasMore ?? false,
      requestSearch: pstoWorkflowRequestSearch,
      requestRows: pstoCompositionNotice ? [] : managedPstoRequestRows,
      compositionNotice: pstoCompositionNotice,
      isManagerPending: pstoRequestManagerMutation.isPending,
      isCorrectionPending: pstoRequestCorrectionMutation.isPending,
      canOpenDocument: availableSystemDocumentTypes.has('pstoRequest'),
      onClose: currentWorkflowRootCauseDestination === 'psto-request-manager'
        ? returnFromWorkflowRootCause
        : () => setIsPstoRequestManagerOpen(false),
      onChangeRequest: changeManagedPstoRequest,
      onRequestSearchChange: setPstoWorkflowRequestSearch,
      onOpenDocument: (row) => openReportDocument(row, 'pstoRequest'),
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onCopyDocumentName: copyManagerDocumentName,
      onClearPosition: (row) => runProtectedDelete('очистку позиции заявки ПСТО', () => clearManagedPstoRequestPosition(row)),
      onDeleteRequest: (request) => runProtectedDelete('удаление заявки ПСТО', () => deleteManagedPstoRequest(request)),
      rootCauseTarget: activeRootCauseTarget?.kind === 'psto-cycle' ? activeRootCauseTarget : undefined,
      onRunRootCauseAction: openWorkflowRootCauseAction,
      onDocumentDateSaved: returnFromWorkflowRootCause,
      onMessage: setMessage,
    },
    resultModalOpen: isPstoResultModalOpen,
    result: {
      draft: pstoResultDraft,
      requestSearch: pstoResultRequestSearch,
      nextDiagramName: nextPstoDiagramName,
      systemDocumentCreationPlan: pstoResultSystemDocumentCreationPlan,
      saveCheckSettings,
      filteredRows: filteredPstoResultRows,
      selectedRows: selectedPstoResultRows,
      filteredRequestOptions: filteredPstoResultRequestOptions,
      availableRequestOptions: pstoResultAvailableRequestOptions,
      saveBlockReason: isPstoRowsContextReady ? pstoResultSaveBlockReason : 'Загрузка выбранных стыков…',
      isSaving: pstoResultMutation.isPending,
      saveError: pstoResultMutation.isError ? pstoResultMutation.error.message : null,
      rootCauseActions: pstoResultRootCauseActions,
      onRunRootCauseAction: openWorkflowRootCauseAction,
      requestRows: pstoResultSearchRows,
      onDraftChange: setPstoResultDraft,
      onRequestSearchChange: setPstoResultRequestSearch,
      onRequestChange: changePstoResultRequest,
      onClearFilters: () => {
        setPstoResultRequestSearch('')
        setPstoResultDraft((current) => ({
          ...current,
          requestName: '',
          rowIds: new Set(),
          search: '',
        }))
      },
      onClearSelection: () => {
        void confirmClearSelectedRows(
          pstoResultDraft.rowIds.size,
          'внесения результата ПСТО',
          () => setPstoResultDraft((current) => ({ ...current, rowIds: new Set() })),
        )
      },
      onSetSelectedRows: setPstoResultRows,
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onToggleAll: toggleAllPstoResultRows,
      onToggleRow: togglePstoResultRow,
      onOpenManager: () => {
        setIsPstoResultRegistryAll(false)
        openPstoResultManager()
      },
      onClose: closeAddPstoResultModal,
      onSave: () => runProtectedEdit('сохранение результата ПСТО', handleAddPstoResult),
    },
    resultManagerOpen: isPstoResultManagerOpen,
    resultManager: {
      elevated: currentWorkflowRootCauseDestination === 'psto-result-manager',
      rows: isPstoResultRegistryAll ? pstoResultRegistryRows : managedPstoResultRows,
      rowsLoading: isPstoResultRegistryAll && pstoWorkflowRowsQuery.isFetching,
      onRetryRows: isPstoResultRegistryAll && pstoWorkflowRowsQuery.isError
        ? () => { void pstoWorkflowRowsQuery.refetch() }
        : undefined,
      registryScope: isPstoResultRegistryAll ? 'all' as const : 'selected' as const,
      isPending:
        pstoResultCorrectionMutation.isPending ||
        pstoCycleCorrectionMutation.isPending ||
        pstoTvmtCorrectionWithLaterCycleRemovalMutation.isPending,
      canOpenDocument: availableSystemDocumentTypes.has('pstoConclusion'),
      hasMoreRows:
        isPstoResultRegistryAll &&
        (pstoWorkflowRowsQuery.data?.length ?? 0) >= pstoResultRegistryLimit &&
        pstoResultRegistryLimit < WORKFLOW_REGISTRY_MAX_LOADED_ROWS,
      onLoadMoreRows: () => setPstoResultRegistryLimit((current) =>
        Math.min(current + WORKFLOW_REGISTRY_PAGE_SIZE, WORKFLOW_REGISTRY_MAX_LOADED_ROWS),
      ),
      onRegistrySearchChange: (value) => {
        setPstoResultRegistrySearch(value)
        setPstoResultRegistryLimit(WORKFLOW_REGISTRY_PAGE_SIZE)
      },
      onClose: currentWorkflowRootCauseDestination === 'psto-result-manager'
        ? returnFromWorkflowRootCause
        : closePstoResultManager,
      onRenameDiagram: (row, diagramName) =>
        runProtectedEdit('переименование диаграммы ПСТО', () => renameManagedPstoDiagram(row, diagramName)),
      onDeleteResult: (row) => runProtectedDelete('удаление результата ПСТО', () => deleteManagedPstoResult(row)),
      onCorrectStage: (payload) => {
        void runProtectedEdit('изменение этапа ПСТО/ТВМТ', () =>
          pstoCycleCorrectionMutation.mutateAsync(payload),
        )
      },
      onDeleteStage: async (row, payload) => {
        const confirmed = await confirmAction({
          title: `Удалить: ${getPstoCycleStageInlineLabel(payload.stage)}`,
          itemName: String(row.joint ?? '-').trim() || '-',
          description: 'Будет удален только выбранный последний этап. Предыдущие заявки, результаты и документы сохранятся.',
          warning: 'Документы этапа «НК» не удаляются. Если от этапа зависят последующие документы или возникнет новое нарушение хронологии, удаление будет заблокировано.',
          confirmLabel: 'Удалить этап',
          tone: 'danger',
        })
        if (!confirmed) return
        await runProtectedDelete('удаление этапа ПСТО/ТВМТ', async () => {
          await pstoCycleCorrectionMutation.mutateAsync(payload)
        })
      },
      onCorrectTvmtAndRemoveLaterCycles: async (row, payload) => {
        const laterCycles = [...(row.pstoRepeatCycles ?? [])]
          .filter((cycle) => cycle.sequence > payload.sequence)
          .sort((left, right) => left.sequence - right.sequence)
        if (laterCycles.length === 0) {
          setMessage('Последующих повторных циклов больше нет. Обновите историю ПСТО и ТВМТ.')
          return
        }
        const cycleLabels = laterCycles.map((cycle) => `№${cycle.sequence}`).join(', ')
        const documentCount = laterCycles.reduce((count, cycle) => count + [
          cycle.pstoRequest,
          cycle.heatTreatmentDiagram,
          cycle.tvmtRequest,
          cycle.tvmtConclusion,
        ].filter((value) => String(value ?? '').trim()).length, 0)
        const confirmed = await confirmAction({
          title: 'Исправить ТВМТ и удалить последующие циклы',
          itemName: `${String(row.line ?? '-').trim() || '-'} · ${String(row.joint ?? '-').trim() || '-'}`,
          description: `Результат ТВМТ цикла №${payload.sequence} будет изменен на «годен». ` +
            `Циклы ${cycleLabels} и связанные с ними документы (${documentCount}) будут удалены.`,
          warning: 'Данные этапа «НК» сохранятся. Перед записью система проверит его даты относительно исправленного цикла; при конфликте не изменится ничего. Действие нельзя отменить.',
          confirmLabel: 'Удалить циклы и сохранить',
          tone: 'danger',
        })
        if (!confirmed) return
        await runProtectedDelete('исправление ТВМТ с удалением последующих циклов', async () => {
          await pstoTvmtCorrectionWithLaterCycleRemovalMutation.mutateAsync(payload)
        })
      },
      onOpenDocument: (row, fieldKey = 'heatTreatmentDiagram') => openReportDocument(row, fieldKey),
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onCopyDocumentName: copyManagerDocumentName,
      canOpenDocumentForField: (fieldKey) => {
        const templateId = getSystemDocumentTemplateIdForField(fieldKey)
        return Boolean(templateId && availableSystemDocumentTypes.has(templateId))
      },
      initialRowId: activeRootCauseTarget?.kind === 'psto-cycle' ? activeRootCauseTarget.rowId : undefined,
      initialSequence: activeRootCauseTarget?.kind === 'psto-cycle' ? activeRootCauseTarget.sequence : undefined,
      initialStage: activeRootCauseTarget?.kind === 'psto-cycle' ? activeRootCauseTarget.stage : undefined,
      rootCauseTarget: activeRootCauseTarget?.kind === 'psto-cycle' ? activeRootCauseTarget : undefined,
      onRunRootCauseAction: openWorkflowRootCauseAction,
      onDocumentDateSaved: returnFromWorkflowRootCause,
      onMessage: setMessage,
    },
    tvmtWorkflow: tvmtWorkflowMode
      ? {
          mode: tvmtWorkflowMode,
          isContextReady: isPstoRowsContextReady,
          rows: heatTreatmentRows,
          initialSelectedIds: selectedHeatTreatmentIds,
          onCandidateSearchChange: setTvmtCandidateSearch,
          onCandidateSelectionChange: setTvmtCandidateIds,
          onCandidateRequestChange: handleTvmtCandidateRequestChange,
          onClose: () => setTvmtWorkflowMode(null),
          onRunProtectedEdit: (actionLabel, action) => runProtectedEdit(actionLabel, action),
          onSaved: (savedRows, fieldKeys, nextMessage) => {
            if (savedRows.length > 0) highlightChangedRows(savedRows, fieldKeys)
            setMessage(nextMessage)
          },
          onOpenJournalRows: openModalRowsInWeldingJournal,
          onOpenPstoHistory: openPstoHistoryFromDialog,
          onOpenResultManager: openPstoHistoryRowsFromDialog,
          onRunRootCauseAction: openWorkflowRootCauseAction,
        }
      : null,
    repeatWorkflow: pstoRepeatWorkflowMode
      ? {
          mode: pstoRepeatWorkflowMode,
          isContextReady: isPstoRowsContextReady,
          rows: heatTreatmentRows,
          initialSelectedIds: selectedHeatTreatmentIds,
          onCandidateSearchChange: setPstoRepeatCandidateSearch,
          onCandidateSelectionChange: setPstoRepeatCandidateIds,
          onCandidateRequestChange: handlePstoRepeatCandidateRequestChange,
          onClose: () => setPstoRepeatWorkflowMode(null),
          onRunProtectedEdit: (actionLabel, action) => runProtectedEdit(actionLabel, action),
          onSaved: (savedRows, fieldKeys, nextMessage) => {
            if (savedRows.length > 0) highlightChangedRows(savedRows, fieldKeys)
            setMessage(nextMessage)
          },
          onOpenJournalRows: openModalRowsInWeldingJournal,
          onOpenPstoHistory: openPstoHistoryFromDialog,
          onOpenResultManager: openPstoHistoryRowsFromDialog,
          onRunRootCauseAction: openWorkflowRootCauseAction,
        }
      : null,
    lineProgram: isPstoLineProgramOpen
      ? {
          open: true,
          onClose: () => setIsPstoLineProgramOpen(false),
          onRunProtectedEdit: (actionLabel, action) => runProtectedEdit(actionLabel, action),
          onRunProtectedDelete: (actionLabel, action) => runProtectedDelete(actionLabel, action),
          onSaved: (savedRows, nextMessage) => {
            if (savedRows.length > 0) highlightChangedRows(savedRows, ['pstoRequired', 'finalStatus'])
            setMessage(nextMessage)
          },
        }
      : null,
  })
  // While the next stage loads the outgoing window is still interactive.
  // Reapply the visible flags to supersede its queued open, then close only
  // the requested window so any already stacked source stays mounted.
  function closeLnkRegistry(close: () => void) {
    setIsLnkRequestManagerOpen(isLnkRequestManagerOpen)
    setIsLnkResultManagerOpen(isLnkResultManagerOpen)
    setIsPreHeatTreatmentResultManagerOpen(isPreHeatTreatmentResultManagerOpen)
    close()
  }
  function closeLnkComposer(close: () => void) {
    setIsLnkRequestModalOpen(isLnkRequestModalOpen)
    setIsLnkResultModalOpen(isLnkResultModalOpen)
    setPreHeatTreatmentLnkWorkflowMode(preHeatTreatmentLnkWorkflowMode)
    close()
  }
  const reportLnkDialogsProps = createReportLnkDialogsProps({
    requestModalOpen: isLnkRequestModalOpen,
    request: {
      elevated: currentWorkflowRootCauseDestination === 'lnk-request-dialog',
      nextRequestName: nextLnkRequestName,
      nextRequestNumber: nextLnkRequestNumber,
      selectedRowsCount: selectedLnkRows.length,
      selectedRows: selectedLnkRows,
      requestNaming: lnkRequestNaming,
      requestDate: lnkRequestDraft.requestDate,
      requestExtensionOptions: lnkRequestExtensionOptions,
      requestOptionsHasMore: lnkWorkflowRequestSummaryQuery.data?.hasMore ?? false,
      isContextReady: isLnkRowsContextReady,
      onRetryRows: retryLnkWorkflowRows,
      initialMode: lnkRequestComposerMode,
      initialRequestKey: lnkRequestTargetKey,
      initialSelectedMethods: lnkRequestDraft.methods,
      requestSearch: lnkRequestSearch,
      message,
      lnkRowsCount: lnkRows.length,
      filteredRows: filteredLnkRequestRows,
      filteredAvailableRows: filteredAvailableLnkRequestRows,
      filteredReadyRows: filteredReadyLnkRequestRows,
      availableRows: availableLnkRequestRows,
      readyRows: readyLnkRequestRows,
      selectedIds: selectedLnkIds,
      isPending: lnkRequestMutation.isPending || lnkRequestExtensionMutation.isPending,
      saveCheckSettings,
      controlProcessSettings,
      onClose: () => closeLnkComposer(currentWorkflowRootCauseDestination === 'lnk-request-dialog' ? returnFromWorkflowRootCause : closeCreateLnkRequestModal),
      onOpenRequestRegistry: () => openLnkRequestRegistry(),
      onRequestNamingChange: setLnkRequestNaming,
      onRequestDateChange: (requestDate) => setLnkRequestDraft((current) => ({ ...current, requestDate })),
      onRequestSearchChange: typeLnkRequestSearch,
      onCandidateMethodsChange: (methodKeys) => setLnkRequestDraft((current) => ({
        ...current,
        methods: new Set(methodKeys),
      })),
      onExistingRequestSearchChange: setLnkWorkflowRequestSearch,
      onClearSelection: () => {
        void confirmClearSelectedRows(
          selectedLnkIds.size,
          'создания заявки ЛНК',
          () => setSelectedLnkIds(new Set()),
        )
      },
      onSetSelectedRows: (rowIds) => setSelectedLnkIds(new Set(rowIds)),
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onStageChange: hasPreHeatTreatmentContext(selectedLnkIds)
        ? (stage, rowIds, requestSubmitMode) => switchLnkWorkflowStage(
            'request',
            stage,
            rowIds,
            requestSubmitMode,
          )
        : undefined,
      onToggleAllRows: toggleAllLnkRequestRows,
      onToggleRow: toggleLnkRequestRow,
      onSubmit: (methodKeys) => runProtectedEdit('создание заявки ЛНК', () => handleCreateLnkRequest(methodKeys)),
      onExtendRequest: (methodKeys, request) =>
        runProtectedEdit('добавление позиций в заявку ЛНК', () => handleExtendLnkRequest(methodKeys, request)),
      onRunRootCauseAction: openWorkflowRootCauseAction,
    },
    requestManagerOpen: isLnkRequestManagerOpen,
    requestManager: {
      elevated: currentWorkflowRootCauseDestination === 'lnk-request-manager',
      requestName: managedLnkRequestName,
      requestDate: managedLnkRequestDate,
      requestOptions: lnkRequestExtensionOptions,
      requestOptionsHasMore: lnkWorkflowRequestSummaryQuery.data?.hasMore ?? false,
      allRows: lnkRows,
      requestRows: lnkCompositionNotice ? [] : managedLnkRequestRows,
      requestMethods: lnkCompositionNotice ? [] : managedLnkRequestMethods,
      compositionNotice: lnkCompositionNotice,
      isManagerPending: lnkRequestManagerMutation.isPending,
      isCorrectionPending: lnkRequestCorrectionMutation.isPending,
      canOpenDocument: (fieldKey) => {
        const templateId = getSystemDocumentTemplateIdForField(fieldKey)
        return Boolean(templateId && availableSystemDocumentTypes.has(templateId))
      },
      onClose: () => closeLnkRegistry(currentWorkflowRootCauseDestination === 'lnk-request-manager' ? returnFromWorkflowRootCause : closeLnkRequestManager),
      onStageChange: hasPreHeatTreatmentContext(null, true)
        ? () => openPreHeatTreatmentResultRegistry({
            // This window is the complete request registry. Its selected
            // primary request is not the scope of the before-TO registry.
            registryMode: 'request',
          })
        : undefined,
      onChangeRequest: changeManagedLnkRequest,
      onRequestSearchChange: setLnkWorkflowRequestSearch,
      onCreateRequest: openCreateLnkRequestFromRegistry,
      onAddPositions: (request) => {
        setIsLnkRequestManagerOpen(false)
        openExtendLnkRequestModal(request)
      },
      onOpenRows: () => {
        setIsLnkRequestManagerOpen(false)
        openGeneratedDocumentRows(
          managedLnkRequestRows.map((row) => row.id),
          managedLnkRequestName,
          'lnk',
        )
      },
      onOpenDocument: openReportDocument,
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onCopyDocumentName: copyManagerDocumentName,
      onClearPosition: (row, methodKey) =>
        runProtectedDelete('очистку позиции заявки ЛНК', () => clearManagedLnkRequestPosition(row, methodKey)),
      onDeleteRequest: (request) => runProtectedDelete('удаление заявки ЛНК', () => deleteManagedLnkRequest(request)),
      rootCauseTarget: activeRootCauseTarget?.kind === 'lnk-control' ? activeRootCauseTarget : undefined,
      onRunRootCauseAction: openWorkflowRootCauseAction,
      onDocumentDateSaved: returnFromWorkflowRootCause,
      onMessage: setMessage,
    },
    resultManagerOpen: isLnkResultManagerOpen,
    resultManager: {
      elevated: currentWorkflowRootCauseDestination === 'lnk-result-manager',
      rows: managedLnkResultRows,
      registryScope: managedLnkResultOrderIds === null ? 'all' : 'selected',
      methods: managedLnkResultMethods,
      entries: managedLnkResultEntries,
      pendingEntries: allManagedLnkPendingResultRows,
      onRemoveLayeredControl: layeredControlRemoval.remove,
      isLayeredControlRemovalPending: layeredControlRemoval.isPending,
      layeredControlRemovalFeedback: layeredControlRemoval.feedback,
      isContextReady: isLnkRowsContextReady,
      methodKey: managedLnkResultMethodKey,
      initialEntryKey: managedLnkResultTargetKey,
      conclusionDrafts: managedLnkConclusionDrafts,
      pendingResultChanges: managedLnkPendingResultChanges,
      changeHint: managedLnkResultChangeHint,
      isResultReplacementPending: lnkResultReplacementMutation.isPending || isConfirmingResultChanges,
      isConclusionCorrectionPending: lnkConclusionCorrectionMutation.isPending,
      isRequestCorrectionPending: lnkRequestCorrectionMutation.isPending,
      hasMoreRows:
        managedLnkResultOrderIds === null &&
        (lnkWorkflowRowsQuery.data?.length ?? 0) >= lnkResultRegistryLimit &&
        lnkResultRegistryLimit < WORKFLOW_REGISTRY_MAX_LOADED_ROWS,
      onLoadMoreRows: () => setLnkResultRegistryLimit((current) =>
        Math.min(current + WORKFLOW_REGISTRY_PAGE_SIZE, WORKFLOW_REGISTRY_MAX_LOADED_ROWS),
      ),
      onRegistrySearchChange: (value) => {
        setLnkResultRegistrySearch(value)
        setLnkResultRegistryLimit(WORKFLOW_REGISTRY_PAGE_SIZE)
      },
      onRegistryResultFilterChange: (value) => {
        setLnkResultRegistryFilter(value)
        setLnkResultRegistryLimit(WORKFLOW_REGISTRY_PAGE_SIZE)
      },
      onClose: () => closeLnkRegistry(currentWorkflowRootCauseDestination === 'lnk-result-manager' ? returnFromWorkflowRootCause : closeLnkResultManager),
      onStageChange: hasPreHeatTreatmentContext(managedLnkResultOrderIds, true)
        ? () => openPreHeatTreatmentResultRegistry({
            // Preserve the requested scope, not the currently loaded page of
            // primary results: other welds may have only before-TO history.
            rowIds: managedLnkResultOrderIds,
            registryMode: 'result',
          })
        : undefined,
      onOpenAddResult: openAddLnkResultFromRegistry,
      onOpenRows: (row) => {
        if (!canLeaveLnkResultEditor()) return
        closeLnkResultManager()
        filterSelectedRowsInCurrentReport([row])
      },
      onOpenDocument: openReportDocument,
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onCopyDocumentName: copyManagerDocumentName,
      canOpenDocument: (fieldKey) => {
        const templateId = getSystemDocumentTemplateIdForField(fieldKey)
        return Boolean(templateId && availableSystemDocumentTypes.has(templateId))
      },
      onMethodChange: changeManagedLnkResultMethod,
      setConclusionDrafts: setManagedLnkConclusionDrafts,
      onRenameConclusion: (row, methodKey, conclusionName, conclusionDate) =>
        runProtectedEdit(
          'переименование заключения ЛНК',
          () => renameManagedLnkConclusionForRow(row, methodKey, conclusionName, conclusionDate),
        ),
      onRepairRequest: (row, methodKey, requestName, requestDate) =>
        runProtectedEdit(
          'восстановление заявки ЛНК',
          () => canLeaveLnkResultEditor() ? lnkRequestCorrectionMutation.mutateAsync({
            record: row,
            methodKey,
            requestName,
            requestDate,
          }) : undefined,
        ),
      onReplaceResult: (row, methodKey, result) =>
        runProtectedEdit('изменение результата ЛНК', () => replaceLnkResult(row, methodKey, result)),
      onClearResult: clearLnkResult,
      onResetPendingChanges: resetManagedLnkResultChanges,
      onSaveChanges: () => runProtectedLnkResultChanges(managedLnkPendingResultChanges, 'ЛНК', saveManagedLnkResultChanges),
      rootCauseTarget: activeRootCauseTarget?.kind === 'lnk-control' ? activeRootCauseTarget : undefined,
      onRunRootCauseAction: openWorkflowRootCauseAction,
      onDocumentDateSaved: returnFromWorkflowRootCause,
      onMessage: setMessage,
    },
    officialityModalOpen: isLnkOfficialityModalOpen,
    officiality: {
      draft: lnkOfficialityDraft,
      filteredRows: filteredLnkOfficialityRows,
      selectedRows: selectedLnkOfficialityRows,
      counters: lnkOfficialityCounters,
      saveBlockReason: lnkOfficialitySaveBlockReason,
      isSaveDisabled: isLnkOfficialitySaveDisabled,
      isSaving: lnkOfficialityMutation.isPending || lnkOfficialityPreviewMutation.isPending,
      onClose: closeLnkOfficialityModal,
      onSave: () => runProtectedEdit('сохранение официальности ЛНК', saveLnkOfficiality),
      onDraftChange: setLnkOfficialityDraft,
      onToggleRow: toggleLnkOfficialityRow,
      onSetVisibleRowsSelected: setVisibleLnkOfficialityRowsSelected,
    },
    duplicateControlModalOpen: isDuplicateControlModalOpen,
    duplicateControl: {
      elevated: currentWorkflowRootCauseDestination === 'duplicate-control',
      draft: duplicateControlDraft,
      filteredRows: filteredDuplicateControlRows,
      filteredRowCount: duplicateControlCandidates.totalCount,
      candidateRowsLoading: duplicateControlCandidates.isLoading,
      candidateRowsError: duplicateControlCandidates.error instanceof Error
        ? duplicateControlCandidates.error.message
        : null,
      candidatePagination: {
        totalCount: duplicateControlCandidates.totalCount,
        firstItemNumber: duplicateControlCandidates.firstItemNumber,
        lastItemNumber: duplicateControlCandidates.lastItemNumber,
        pageSize: duplicateControlCandidates.pageSize,
        hasMore: duplicateControlCandidates.hasMore,
        onLoadMore: duplicateControlCandidates.loadMore,
        onPageSizeChange: duplicateControlCandidates.setPageSize,
      },
      selectedRows: selectedDuplicateControlRows,
      selectedRowsLoading: selectedDuplicateControlRowsLoading,
      selectingFilteredRows: isSelectingDuplicateControlRows,
      controls: duplicateControlDialogControls,
      controlCount: duplicateControlDraft.rowIds.size > 0
        ? duplicateControlDialogControls.length
        : duplicateControlRegistryReady
          ? duplicateControlCount
          : undefined,
      controlsLoading: duplicateControlDraft.rowIds.size > 0
        ? selectedDuplicateControlRowsLoading
        : duplicateControlRegistryLoading || duplicateControlRegistryFetching,
      controlsError: duplicateControlDraft.rowIds.size > 0
        ? selectedDuplicateControlRowsError
        : duplicateControlRegistryError instanceof Error
          ? duplicateControlRegistryError.message
          : null,
      controlsPagination: duplicateControlDraft.rowIds.size > 0
        ? undefined
        : {
            totalCount: duplicateControlCount,
            firstItemNumber: duplicateControlRegistryFirstItemNumber,
            lastItemNumber: duplicateControlRegistryLastItemNumber,
            pageSize: duplicateControlRegistryPageSize,
            hasMore: duplicateControlRegistryHasMore,
            onLoadMore: loadMoreDuplicateControls,
            onPageSizeChange: setDuplicateControlPageSize,
          },
      saveBlockReason: duplicateControlSaveBlockReason,
      isSaving: saveDuplicateControlMutation.isPending || deleteDuplicateControlMutation.isPending,
      onClose: currentWorkflowRootCauseDestination === 'duplicate-control'
        ? returnFromWorkflowRootCause
        : closeDuplicateControlModal,
      onSave: saveDuplicateControl,
      onDelete: deleteDuplicateControlRecord,
      onEdit: editDuplicateControl,
      onDraftChange: setDuplicateControlDraft,
      onToggleRow: toggleDuplicateControlRow,
      onSetVisibleRowsSelected: setVisibleDuplicateControlRowsSelected,
      onToggleMethod: toggleDuplicateControlMethod,
      onExistingControlsOpenChange: setIsDuplicateControlRegistryOpen,
    },
    resultModalOpen: isLnkResultModalOpen,
    result: {
      elevated: currentWorkflowRootCauseDestination === 'lnk-result-dialog',
      draft: lnkResultDraft,
      selectedMethods: selectedLnkResultMethods,
      requestRows: lnkResultSearchRows,
      selectedRows: selectedLnkResultRows,
      visibleRows: visibleLnkResultRows,
      availableRequestOptions: lnkResultAvailableRequestOptions,
      systemDocumentCreationPlan: lnkResultSystemDocumentCreationPlan,
      saveCheckSettings,
      controlProcessSettings,
      saveBlockReason: isLnkRowsContextReady ? lnkResultSaveBlockReason : lnkRowsUnavailableReason,
      isSaving: lnkResultMutation.isPending,
      saveError: lnkResultMutation.isError ? lnkResultMutation.error.message : null,
      onRetryRows: retryLnkWorkflowRows,
      rootCauseActions: lnkResultRootCauseActions,
      onRunRootCauseAction: openWorkflowRootCauseAction,
      isSaveDisabled: isLnkResultSaveDisabled,
      contextReady: lnkResultContextReady,
      canBulkToggleRows: canBulkToggleLnkResultRows,
      onClose: () => closeLnkComposer(currentWorkflowRootCauseDestination === 'lnk-result-dialog' ? returnFromWorkflowRootCause : closeAddLnkResultModal),
      onOpenManager: openAllLnkResultRegistry,
      onMethodChange: changeLnkResultMethod,
      onControlDateChange: (controlDate) => setLnkResultDraft((current) => ({ ...current, controlDate })),
      onDefaultResultChange: (result) => {
        if (selectedLnkResultRows.some(row => selectedLnkResultMethods.some(method =>
          getLnkResultRestrictionReason(row, method.code, result, {
            systemIndexSettings, pvkGoodOnly: controlProcessSettings.pvkGoodOnly,
            layeredControlSelected: lnkResultDraft.layeredControlRowIds.has(row.id),
          })))) return
        if (['ремонт', 'вырез'].includes(result) && lnkResultDraft.methodKey !== 'tvmtRequest' && selectedLnkResultRows.some((row) =>
          row.layeredControlAssigned || (lnkResultDraft.methodKey === 'pvkRequest' && lnkResultDraft.layeredControlRowIds.has(row.id)))) return
        setLnkResultDraft((current) => ({
          ...current,
          result,
          rowResults: {},
        }))
      },
      onConclusionNamingChange: (conclusionNaming) =>
        setLnkResultDraft((current) => ({ ...current, conclusionNaming })),
      onClearSelection: () => {
        void confirmClearSelectedRows(
          lnkResultDraft.rowIds.size,
          'внесения результатов ЛНК',
          () => {
            setLnkResultDraft((current) => ({
              ...current,
              rowIds: new Set(),
              rowResults: {},
              layeredControlRowIds: new Set(),
            }))
          },
          'Несохраненные индивидуальные результаты выбранных стыков также будут очищены.',
        )
      },
      onSetSelectedRows: setLnkResultRows,
      onSetRowsResult: setLnkResultForRows,
      onOpenJournalRows: openModalRowsInWeldingJournal,
      onOpenPstoHistory: openPstoHistoryFromDialog,
      onStageChange: hasPreHeatTreatmentContext(lnkResultDraft.rowIds)
        ? (stage, rowIds) => switchLnkWorkflowStage('result', stage, rowIds)
        : undefined,
      onToggleAllRows: toggleAllLnkResultRows,
      onSearchChange: (search) => setLnkResultDraft((current) => ({ ...current, search })),
      onRequestChange: changeLnkResultRequest,
      onToggleRow: toggleLnkResultRow,
      onSetRowResult: setLnkResultForRow,
      onSetLayeredControl: setLnkResultLayeredControl,
      onSave: () => runProtectedEdit('сохранение результата ЛНК', handleAddLnkResult),
    },
    selectableResultRows: selectableVisibleLnkResultRows,
    preHeatTreatmentWorkflow: preHeatTreatmentLnkWorkflowMode
      ? {
          mode: preHeatTreatmentLnkWorkflowMode,
          isContextReady: isLnkRowsContextReady,
          rows: lnkRows,
          initialSelectedIds: selectedLnkIds,
          initialMethodCode: preHeatTreatmentLnkInitialMethodCode,
          initialRequestSubmitMode: preHeatTreatmentLnkRequestSubmitMode,
          onCandidateSearchChange: setPreHeatTreatmentCandidateSearch,
          onCandidateSelectionChange: setPreHeatTreatmentCandidateIds,
          onCandidateFilterChange: handlePreHeatTreatmentCandidateFilterChange,
          onClose: () => closeLnkComposer(() => {
            setPreHeatTreatmentLnkWorkflowMode(null)
            setPreHeatTreatmentLnkInitialMethodCode(undefined)
          }),
          onRunProtectedEdit: (actionLabel, action) => runProtectedEdit(actionLabel, action),
          onSaved: (savedRows, fieldKeys, nextMessage) => {
            if (savedRows.length > 0) highlightChangedRows(savedRows, fieldKeys)
            setMessage(nextMessage)
          },
          onOpenJournalRows: openModalRowsInWeldingJournal,
          onOpenPstoHistory: openPstoHistoryFromDialog,
          onOpenResultRegistry: () => openPreHeatTreatmentResultRegistry({
            registryMode: preHeatTreatmentLnkWorkflowMode,
          }),
          onStageChange: (stage, rowIds, requestSubmitMode) => switchLnkWorkflowStage(
            preHeatTreatmentLnkWorkflowMode,
            stage,
            rowIds,
            requestSubmitMode,
          ),
          onRunRootCauseAction: openWorkflowRootCauseAction,
        }
      : null,
    preHeatTreatmentResultManager: isPreHeatTreatmentResultManagerOpen
      ? {
          elevated: currentWorkflowRootCauseDestination === 'pre-lnk-manager',
          readOnly: false,
          rows: preHeatTreatmentResultRegistryRows,
          registryScope: preHeatTreatmentResultManagerRowIds ? 'selected' as const : 'all' as const,
          serverPage: currentWorkflowRootCauseDestination === 'pre-lnk-manager' ? undefined : {
            filters: preRegistry,
            page: preRegistry.page,
            hasMore: (lnkWorkflowRowsQuery.data?.length ?? 0) > PRE_HEAT_TREATMENT_REGISTRY_PAGE_SIZE,
            isLoading: lnkWorkflowRowsQuery.isFetching,
            error: lnkWorkflowRowsQuery.error?.message,
            onRetry: () => { void lnkWorkflowRowsQuery.refetch() },
            onPageChange: (page: number) => setPreRegistry(current => ({ ...current, page })),
            onFiltersChange: (filters: PreHeatTreatmentRegistryFilters) => setPreRegistry({ ...filters, page: 0 }),
          },
          registryMode: preHeatTreatmentResultManagerMode,
          initialRelationId: preHeatTreatmentResultManagerInitialRelationId,
          isPending: preHeatTreatmentResultCorrectionMutation.isPending || preHeatTreatmentResultEdits.isPending,
          pendingResultChanges: preHeatTreatmentResultEdits.pendingResultChanges,
          pendingResultCount: preHeatTreatmentResultEdits.pendingResultCount,
          onStageResultChange: preHeatTreatmentResultEdits.stageResultChange,
          onSaveChanges: () => { void runProtectedLnkResultChanges(preHeatTreatmentResultEdits.pendingResultChanges,
            'НК до ТО', preHeatTreatmentResultEdits.saveChanges) },
          onResetChanges: preHeatTreatmentResultEdits.resetChanges,
          onClose: () => closeLnkRegistry(currentWorkflowRootCauseDestination === 'pre-lnk-manager' ? returnFromWorkflowRootCause : preHeatTreatmentResultEdits.discardAndClose),
          onStageChange: openPrimaryLnkRegistryFromPreHeatTreatment,
          onOpenWorkflow: () => openPreHeatTreatmentLnkWorkflow(preHeatTreatmentResultManagerMode),
          onCorrect: (payload) => {
            if (preHeatTreatmentResultEdits.pendingResultCount > 0 || preHeatTreatmentResultEdits.isPending) {
              setMessage('Сначала сохраните или сбросьте изменения результатов.')
              return
            }
            void runProtectedEdit('изменение НК до ТО', () =>
              preHeatTreatmentResultCorrectionMutation.mutateAsync(payload),
            )
          },
          onDeleteRequest: deletePreHeatTreatmentRequest,
          onOpenDocument: openReportDocument,
          onOpenJournalRows: openModalRowsInWeldingJournal,
          onOpenPstoHistory: openPstoHistoryFromDialog,
          onCopyDocumentName: copyManagerDocumentName,
          canOpenDocument: (fieldKey) => {
            const templateId = getSystemDocumentTemplateIdForField(fieldKey)
            return Boolean(templateId && availableSystemDocumentTypes.has(templateId))
          },
          rootCauseTarget: activeRootCauseTarget?.kind === 'lnk-control' ? activeRootCauseTarget : undefined,
          onRunRootCauseAction: openWorkflowRootCauseAction,
          onDocumentDateSaved: returnFromWorkflowRootCause,
          onMessage: setMessage,
      }
      : null,
  })

  const reportPathActive = typeof window !== 'undefined' && window.location.pathname === getAppReportPath(activeReport)
  useWeldRecordLocation({
    chainRecord, chainRows, chainPictureIntent, setChainRecord, editing, setEditing, read: can('welding.view'), edit: can('welding.edit'),
    editorPath: reportPathActive && (activeReport === 'weldingJournal' || activeReport === 'lineSchemes'),
    picturePath: reportPathActive, setMessage,
  })

  const registryRowId = pstoResultDraft.rowIds.size === 1 && !isPstoResultRegistryAll ? [...pstoResultDraft.rowIds][0] : null
  const currentPanel = isDispatcherWorkspaceOpen ? 'dispatcher' : isImportDialogOpen ? 'import'
    : documentGenerationRequest ? 'generate' : isPstoLineProgramOpen ? 'program' : tvmtWorkflowMode ? 'tvmt'
    : pstoRepeatWorkflowMode === 'request' || isPstoRequestModalOpen ? 'request-editor'
    : pstoRepeatWorkflowMode === 'result' || isPstoResultModalOpen ? 'result-editor'
    : isPstoResultManagerOpen ? historyPanel.current : isPstoRequestManagerOpen ? 'requests'
    : preHeatTreatmentLnkWorkflowMode === 'request' || isLnkRequestModalOpen ? 'request-editor'
    : preHeatTreatmentLnkWorkflowMode === 'result' || isLnkResultModalOpen ? 'result-editor'
    : isPreHeatTreatmentResultManagerOpen ? (preHeatTreatmentResultManagerMode === 'request' ? 'requests' : 'results')
    : isLnkRequestManagerOpen ? 'requests' : isLnkResultManagerOpen ? 'results'
    : isLnkOfficialityModalOpen ? 'officiality' : isDuplicateControlModalOpen ? 'duplicate-control'
    : rkExposureEditing ? 'rk-exposure' : preHeatTreatmentFillRowIds ? 'pre-fill' : null
  const beforeHeat = Boolean(isPreHeatTreatmentResultManagerOpen || preHeatTreatmentLnkWorkflowMode)
  const panelStage = rkExposureEditing?.stage ?? (activeReport === 'lnk' && ['requests','results','request-editor','result-editor'].includes(currentPanel ?? '') ? (beforeHeat ? 'beforeHeatTreatment' : 'primary') : null)
  const editorContext = useRef<{ key: string; rowId: number | null; officiality: string | null }>({ key: '', rowId: null, officiality: null })
  const panelKey = [activeReport, currentPanel, panelStage, tvmtWorkflowMode].join('/')
  if (editorContext.current.key !== panelKey) {
    const selected = currentPanel === 'officiality' ? lnkOfficialityDraft.rowIds : activeReport === 'heatTreatment' ? selectedHeatTreatmentIds
      : !beforeHeat && currentPanel === 'result-editor' ? lnkResultDraft.rowIds : selectedLnkIds
    const rowId = ['request-editor', 'result-editor', 'tvmt', 'officiality'].includes(currentPanel ?? '') && selected.size === 1 ? [...selected][0] : null
    editorContext.current = { key: panelKey, rowId, officiality: currentPanel === 'officiality' && rowId ? lnkOfficialityDraft.officiality || null : null }
  }
  const lnkRegistryRowIds = beforeHeat ? preHeatTreatmentResultManagerRowIds : managedLnkResultOrderIds
  const rowContext = rkExposureEditing?.record.id ?? (isPstoResultManagerOpen ? registryRowId
    : (currentPanel === 'results' || (beforeHeat && currentPanel === 'requests')) && lnkRegistryRowIds?.length === 1 ? lnkRegistryRowIds[0]
    : currentPanel === 'pre-fill' && preHeatTreatmentFillRowIds?.length === 1 ? preHeatTreatmentFillRowIds[0] : editorContext.current.rowId)
  const panelLocation = { panel: currentPanel, stage: panelStage, mode: tvmtWorkflowMode ?? (currentPanel === 'request-editor' ?
    ((beforeHeat ? preHeatTreatmentLnkRequestSubmitMode : lnkRequestComposerMode) === 'extend' && activeReport === 'lnk' ? 'add' : 'new') : null),
    ...(currentPanel === 'generate' ? { type: documentGenerationRequest!.type } : {}),
    officiality: editorContext.current.officiality,
    rowId: rowContext ? String(rowContext) : null, duplicate: currentPanel === 'duplicate-control' && duplicateControlDraft.id ? String(duplicateControlDraft.id) : null }
  useReportScreenLocation(activeReport === 'heatTreatment' ? ['panel','rowId','mode'] : activeReport === 'weldingJournal' ? ['panel','type'] : ['panel','stage','rowId','duplicate','officiality'], panelLocation, isServerPagedTab && reportPathActive, async (location, signal) => {
    const panel = location.get('panel'), stage = location.get('stage'), mode = location.get('mode')
    const rowId = workspaceRecordId(location.get('rowId'))
    if (panel === currentPanel && ['request-editor','result-editor','tvmt'].includes(panel ?? '') && rowId && rowContext === rowId && stage === panelStage
      && (panel !== 'tvmt' || tvmtWorkflowMode === mode)) return
    if (panel === currentPanel && (panel === 'history' || panel === 'requests') && activeReport === 'heatTreatment'
      && (registryRowId === rowId || (rowId && pstoResultRegistryRows.some(row => row.id === rowId)))) return
    setIsDispatcherWorkspaceOpen(false); setIsImportDialogOpen(false); setIsPstoLineProgramOpen(false)
    setIsLnkRequestModalOpen(false); setIsLnkRequestManagerOpen(false); setIsLnkResultModalOpen(false); setIsLnkResultManagerOpen(false)
    setIsLnkOfficialityModalOpen(false); setIsDuplicateControlModalOpen(false); setPreHeatTreatmentLnkWorkflowMode(null)
    setIsPreHeatTreatmentResultManagerOpen(false); setRkExposureEditing(null); setPreHeatTreatmentFillRowIds(null)
    pstoController.closePrimaryPstoDialogs(); setTvmtWorkflowMode(null); setPstoRepeatWorkflowMode(null)
    if (documentGenerationRequest) handleDocumentGenerationRequest(documentGenerationRequest.id)
    if (!panel) return
    const unavailable = () => { if (!signal.aborted) setMessage('Это окно или запись недоступны по текущей ссылке.') }
    try {
      if (panel === 'dispatcher') { if (can('welding.view') || can('lnk.view') || can('psto.view')) setIsDispatcherWorkspaceOpen(true); else unavailable(); return }
      if (activeReport === 'weldingJournal') {
        if (panel === 'import' && can('welding.import')) setIsImportDialogOpen(true)
        else if (panel === 'generate' && can('welding.generate') && can('documents.generate')) {
          const type = location.get('type')
          if (isManualGeneratedDocumentType(type) && type !== 'weldingJournal') await generateDocumentFromCurrentFilter(type, signal)
          else unavailable()
        }
        return
      }
      if (activeReport === 'heatTreatment' || panel === 'history') {
        const reading = panel === 'history' || panel === 'requests' || panel === 'program'
        if (!can(reading ? 'psto.view' : 'psto.edit')) { unavailable(); return }
        if (panel === 'program') openPstoLineProgram()
        else if (panel === 'tvmt' || panel === 'request-editor' || panel === 'result-editor') {
          if (location.has('rowId')) {
            if (!rowId) { unavailable(); return }
            const rows = await listPstoWorkflowRows({ signal, data: { scope: 'fieldRows', rowIds: [rowId] } })
            if (signal.aborted) return
            if (!rows.some(row => row.id === rowId)) { unavailable(); return }
            setSelectedHeatTreatmentIds(new Set([rowId]))
          }
          if (panel === 'tvmt') openTvmtWorkflow(mode === 'result' ? 'result' : 'request')
          else openPstoRepeatWorkflow(panel === 'request-editor' ? 'request' : 'result')
        }
        else if (panel === 'requests' || panel === 'history') {
          if (location.has('rowId') && !rowId) unavailable()
          else if (!rowId) openAllPstoHistory(panel)
          else {
            const rows = await listPstoWorkflowRows({ signal, data: { scope: 'resultRegistry', rowIds: [rowId] } })
            if (signal.aborted) return
            if (rows.length) openSelectedPstoHistory(rows, panel)
            else unavailable()
          }
        }
        return
      }
      if (activeReport !== 'lnk' || !can('lnk.edit')) { unavailable(); return }
      const linkedLnkRow = async () => {
        if (!rowId) return null
        const rows = await listLnkWorkflowRows({ data: { scope: 'fieldRows', rowIds: [rowId] }, signal })
        return rows.find(row => row.id === rowId)
      }
      if (panel === 'duplicate-control') {
        if (!location.has('duplicate')) { openDuplicateControlModal(); return }
        const id = workspaceRecordId(location.get('duplicate'))
        const control = id && await getDuplicateControlForEditor({ data: id, signal })
        if (signal.aborted) return
        if (control) await editDuplicateControl(control); else unavailable()
      } else if (panel === 'rk-exposure' || panel === 'pre-fill') {
        if (!rowId) { unavailable(); return }
        const row = await linkedLnkRow()
        if (signal.aborted) return
        if (!row) { unavailable(); return }
        if (panel === 'pre-fill') setPreHeatTreatmentFillRowIds([rowId])
        else handleEditRecord(row, stage === 'beforeHeatTreatment' ? 'preRkExposureScheme' : 'rkExposureScheme')
      } else if (panel === 'officiality') {
        const direction = location.get('officiality') ?? ''
        if (!location.has('rowId') && !direction) { openLnkOfficialityModal(); return }
        if (!rowId || (direction !== '' && direction !== 'official' && direction !== 'unofficial')) { unavailable(); return }
        const row = await linkedLnkRow()
        if (signal.aborted) return
        if (row && isActionableLnkOfficialityRow(row)) openLnkOfficialityModalForRow(row, direction)
        else unavailable()
      } else if (panel === 'requests' || panel === 'results') {
        if (stage !== 'beforeHeatTreatment' && panel === 'requests') { openLnkRequestRegistry(); return }
        const row = location.has('rowId') ? await linkedLnkRow() : null
        if (signal.aborted) return
        if (location.has('rowId') && !row) { unavailable(); return }
        if (stage === 'beforeHeatTreatment') openPreHeatTreatmentResultRegistry({
          registryMode: panel === 'requests' ? 'request' : 'result', rowIds: row ? [row.id] : null,
        })
        else if (row) openLnkResultRegistryForRows([row])
        else openAllLnkResultRegistry()
      } else if (panel === 'request-editor' || panel === 'result-editor') {
        const row = location.has('rowId') ? await linkedLnkRow() : null
        if (signal.aborted) return
        if (location.has('rowId') && !row) { unavailable(); return }
        if (row) setSelectedLnkIds(new Set([row.id]))
        const method = LNK_METHODS.find(item => item.code === location.get('method'))
        if (stage === 'beforeHeatTreatment') openPreHeatTreatmentLnkWorkflow(panel === 'request-editor' ? 'request' : 'result', method?.code, mode === 'add' ? 'extend' : 'create')
        else if (panel === 'request-editor') {
          if (mode === 'add') { if (row) openExtendLnkRequestModalForRows([row]); else openExtendLnkRequestModal() }
          else if (row) openCreateLnkRequestModalForRow(row)
          else openCreateLnkRequestModal()
        } else if (row && method && getPendingLnkResultMethods(row, controlProcessSettings).some(item => item.code === method.code)) openAddLnkResultModalForMethod(row, method.requestKey)
        else if (row) openAddLnkResultModalForRow(row)
        else openAddLnkResultModal()
      }
    } catch { unavailable() }
  }, ['requestId','method','mode','workTab','programTab','exception','lineId','importMode','code','taskSearch','cycle'])
  useWorkspaceNavigationGuard(pendingResultNavigationRef.current, (current, next) => {
    if (current.pathname === next.pathname && ['panel','stage','rowId'].every(key => current.searchParams.get(key) === next.searchParams.get(key))) return false
    return !canLeaveLnkResultEditor()
  })

  return {
    activeReport,
    onCancelEarlyCoil: (sourceId: number) => setCoilCorrectionTarget({ rootId: sourceId, earlyDecision: true }),
    coilCorrectionReturnProps: coilCorrectionReturnTarget == null ? null : {
      onReturn: () => setCoilCorrectionTarget(coilCorrectionReturnTarget), onDismiss: () => setCoilCorrectionReturnTarget(null),
    },
    coilRestorationDialogProps: coilCorrectionTarget == null ? null : { ...coilCorrectionTarget, onClose: () => setCoilCorrectionTarget(null), onSaved: setMessage,
      onRestored: () => setCoilCorrectionReturnTarget(null),
      onCancellationSaved: (rootId: number | null) => setCoilCorrectionReturnTarget(rootId == null ? null : { rootId }),
      onOpenReport: (rows: WeldRow[], report: 'weldingJournal' | 'lnk' | 'heatTreatment', target = coilCorrectionTarget) => {
        setCoilCorrectionReturnTarget(target)
        setIsDispatcherWorkspaceOpen(false)
        openReportRowIds(rows.map(row => row.id), report)
      } },
    activeTitle,
    reportPreviewProps,
    documentConnectionsProps: documentConnectionsReference ? { reference: documentConnectionsReference, onClose: closeDocumentConnections } : null,
    preHeatTreatmentBatchProps: preHeatTreatmentBatch ? {
      ...preHeatTreatmentBatch,
      onClose: () => setPreHeatTreatmentBatch(null),
      onSaved: (rows: WeldRow[]) => scheduleWeldDataRefresh(queryClient, { upsertRows: rows }),
    } : null,
    preHeatTreatmentFillProps: preHeatTreatmentFillRowIds ? {
      rowIds: preHeatTreatmentFillRowIds,
      onClose: () => setPreHeatTreatmentFillRowIds(null),
      onSaved: (rows: WeldRow[]) => scheduleWeldDataRefresh(queryClient, { upsertRows: rows }),
    } : null,
    documentPreviewProps: documentPreviewRequest ? { request: documentPreviewRequest, onClose: closeDocumentPreview } : null,
    freezeReportBackground: isReportModalOpen || coilCorrectionTarget !== null || Boolean(documentGenerationRequest) || Boolean(reportPreviewProps) || Boolean(documentPreviewRequest) || Boolean(documentConnectionsReference) || Boolean(preHeatTreatmentFillRowIds) || Boolean(preHeatTreatmentBatch),
    navCollapsed,
    registerMinWidth,
    stickyLeft,
    onNavCollapsedChange: setNavCollapsed,
    onReportChange: changeActiveReport,
    reportHeaderActionsProps,
    reportNotificationToastProps,
    reportSummaryBarProps,
    reportTaskPanelsProps,
    documentGenerationRequest,
    documentGenerationContextLoading:
      Boolean(documentGenerationRequest) && finalStatusContextQuery.isFetching,
    documentGenerationContextError:
      documentGenerationRequest && finalStatusContextQuery.error instanceof Error
        ? finalStatusContextQuery.error.message
        : '',
    documentGenerationFinalStatusContext: remoteFinalStatusContext,
    welderStamps,
    welderStampsRegistryProps: { ...welderStampsRegistryProps, onTasksVisibilityChange: setAreWelderTasksVisible },
    weldTableProps: isServerPagedTab ? { ...weldTableProps, journalServer: reportGridQuery.source, showSavedJournalRowRef } : weldTableProps,
    reportExportFieldsRef,
    onOpenPercentageLineStampRows: openPercentageLineStampRows,
    onOpenReportRowIds: openReportRowIds,
    onOpenWeldRowIds: openWeldRowIds,
    percentageLineNavigationRequest,
    onPercentageLineNavigationRequestHandled: (
      requestId: number,
      outcome: PercentageLineNavigationOutcome,
    ) => {
      if (percentageLineNavigationRequest?.id !== requestId) return
      setPercentageLineNavigationRequest((current) => current?.id === requestId ? null : current)
      setMessage(
        outcome === 'opened'
          ? `Открыта программа линии ${percentageLineNavigationRequest.line}${percentageLineNavigationRequest.stamp ? `, клеймо ${percentageLineNavigationRequest.stamp}` : ''}.`
          : 'Программа этой линии не найдена. Обновите данные и проверьте проект, шифр и линию.',
      )
    },
    onDocumentGenerationRequestHandled: handleDocumentGenerationRequest,
    onDocumentGenerated: setMessage,
    onOpenDocumentRows: openGeneratedDocumentRows,
    onOpenDocumentJointHistory: openDocumentJointHistory,
    documentsPageType,
    onDocumentsPageTypeChange: setDocumentsPageType,
    documentNavigationRequest,
    onDocumentNavigationRequestHandled: handleDocumentNavigationRequest,
    reportChainDialogProps,
    reportWeldEditorProps,
    reportPstoDialogsProps,
    reportLnkDialogsProps,
    reportFieldEditorProps,
    reportRkExposureDialogProps,
    reportImportDialogProps,
    rootCauseNavigationProps: currentWorkflowRootCauseAction
      ? {
          actionLabel: currentWorkflowRootCauseAction.label,
          depth: workflowRootCauseStackRef.current.length,
          onReturn: returnFromWorkflowRootCause,
        }
      : null,
  }
}

function getDuplicateControlSaveBlockReason({
  draft,
  selectedRows,
  systemIndexSettings,
}: {
  draft: DuplicateControlDraft
  selectedRows: WeldRow[]
  systemIndexSettings: SystemIndexSettings
}) {
  if (selectedRows.length === 0) return 'Выберите один или несколько стыков.'
  if (draft.methods.size === 0) return 'Выберите метод дубль-контроля.'
  if ([...draft.methods].some(method => !isDuplicateControlMethod(method))) return DUPLICATE_CONTROL_METHOD_ERROR
  if (!draft.result) return 'Выберите результат дубль-контроля.'
  const requisiteErrors = getDuplicateControlRequisiteErrors(draft)
  if (requisiteErrors.length) return requisiteErrors.join('\n')
  if (draft.id && (selectedRows.length !== 1 || draft.methods.size !== 1)) {
    return 'При редактировании должна быть выбрана одна запись дубль-контроля.'
  }
  for (const row of selectedRows) {
    for (const method of draft.methods) {
      const reason = getLnkResultRestrictionReason(row, method, draft.result, { systemIndexSettings })
      if (reason) return formatLnkResultRuleReason(reason)
    }
  }
  return null
}
