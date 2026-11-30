import { createServerFn } from '@tanstack/react-start'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { WeldFormSuggestion } from '@/lib/weld-form-suggestions'
import type {
  ReportOutputRequest,
  ReportOutputSnapshot,
  DocumentGenerationSelection,
  DocumentGenerationDataResult,
  WeldColumnFilterOption,
  WeldColumnFilterOptionsRequest,
  WeldDataUsageSummary,
  WeldFormSuggestionsRequest,
  WeldJointChainResult,
  LnkWorkflowRequestSummary,
  LnkWorkflowRequestSummaryRequest,
  LnkWorkflowRowsRequest,
  LnkWorkflowSummary,
  PstoWorkflowRowsRequest,
  PstoWorkflowRequestOptionsRequest,
  PstoWorkflowRequestOptionsResult,
  PstoWorkflowSummary,
  PstoWorkflowAvailability,
  WeldPageRequest,
  WeldPageResult,
  WeldReportSummaryRequest,
  WeldReportSummaryResult,
  WeldReportContextKind,
  WeldSort,
  WeldSortDirection,
  WeldRowsByIdsRequest,
  WeldSnapshotPageRequest,
  WeldSnapshotPageResult,
} from '@/server/weld-contracts'
import {
  normalizeLnkWorkflowRowsRequest,
  normalizePstoWorkflowRowsRequest,
} from '@/server/weld-contracts'

export const getLnkWorkflowSummary = createServerFn({ method: 'GET' })
  .handler(async (): Promise<LnkWorkflowSummary> => {
    const server = await import('@/server/lnk-workflow-context')
    return server.getLnkWorkflowSummary()
  })

export const getLnkWorkflowRequestSummary = createServerFn({ method: 'POST' })
  .validator((data: LnkWorkflowRequestSummaryRequest | undefined) => data)
  .handler(async ({ data }): Promise<LnkWorkflowRequestSummary> => {
    const server = await import('@/server/lnk-workflow-context')
    return server.getLnkWorkflowRequestSummary(data)
  })

export const resolveBeforeHeatRequestAddress = createServerFn({ method: 'GET' })
  .validator((input: { id: number } | { name: string; date: string }) => {
    if ('id' in input && Number.isSafeInteger(input.id) && input.id > 0 && input.id <= 2147483647) return { id: input.id } as const
    if ('name' in input && typeof input.name === 'string' && input.name.trim() && typeof input.date === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(input.date)) return { name: input.name.trim(), date: input.date } as const
    throw new Error('Некорректная ссылка на заявку НК до ТО.')
  })
  .handler(async ({ data }) => {
    const server = await import('@/server/lnk-workflow-context')
    return server.resolveBeforeHeatRequestAddress(data)
  })

export const listLnkWorkflowRows = createServerFn({ method: 'POST' })
  .validator((data: LnkWorkflowRowsRequest) => normalizeLnkWorkflowRowsRequest(data))
  .handler(async ({ data }): Promise<WeldRow[]> => {
    const server = await import('@/server/lnk-workflow-context')
    return server.listLnkWorkflowRows(data)
  })

export const getPstoWorkflowSummary = createServerFn({ method: 'GET' })
  .handler(async (): Promise<PstoWorkflowSummary> => {
    const server = await import('@/server/psto-workflow-context')
    return server.getPstoWorkflowSummary()
  })

export const getPstoWorkflowAvailability = createServerFn({ method: 'GET' })
  .handler(async (): Promise<PstoWorkflowAvailability> => {
    const server = await import('@/server/psto-workflow-context')
    return server.getPstoWorkflowAvailability()
  })

export const getPstoWorkflowRequestOptions = createServerFn({ method: 'POST' })
  .validator((data: PstoWorkflowRequestOptionsRequest | undefined) => data)
  .handler(async ({ data }): Promise<PstoWorkflowRequestOptionsResult> => {
    const server = await import('@/server/psto-workflow-context')
    return server.getPstoWorkflowRequestOptions(data)
  })

export const listPstoWorkflowRows = createServerFn({ method: 'POST' })
  .validator((data: PstoWorkflowRowsRequest) => normalizePstoWorkflowRowsRequest(data))
  .handler(async ({ data }): Promise<WeldRow[]> => {
    const server = await import('@/server/psto-workflow-context')
    return server.listPstoWorkflowRows(data)
  })

export const listWeldJointSnapshotPage = createServerFn({ method: 'GET' })
  .validator((data: WeldSnapshotPageRequest | undefined) => data)
  .handler(async ({ data }): Promise<WeldSnapshotPageResult> => {
    const server = await import('@/server/weld-read')
    return server.listWeldJointSnapshotPage({ data })
  })

export const readReportOutputSnapshot = createServerFn({ method: 'POST' })
  .validator((data: ReportOutputRequest) => data)
  .handler(async ({ data }): Promise<ReportOutputSnapshot> => {
    const server = await import('@/server/weld-read')
    return server.readReportOutputSnapshot(data, (await import('@tanstack/react-start/server')).getRequest().signal)
  })

export const listWeldReportContextRows = createServerFn({ method: 'GET' })
  .validator((data: { report: WeldReportContextKind }) => data)
  .handler(async ({ data }): Promise<WeldRow[]> => {
    const server = await import('@/server/weld-read')
    return server.listWeldReportContextRows({ data })
  })

export const listWeldFinalStatusContextKeys = createServerFn({ method: 'GET' })
  .handler(async (): Promise<string[]> => {
    const server = await import('@/server/weld-read')
    return server.listWeldFinalStatusContextKeys()
  })

export const listWeldFormSuggestions = createServerFn({ method: 'POST' })
  .validator((data: WeldFormSuggestionsRequest) => data)
  .handler(async ({ data }): Promise<WeldFormSuggestion[]> => {
    const server = await import('@/server/weld-read')
    return server.listWeldFormSuggestions({ data })
  })

export const listWeldJointChain = createServerFn({ method: 'GET' })
  .validator((data: { id: number }) => data)
  .handler(async ({ data }): Promise<WeldJointChainResult> => {
    const server = await import('@/server/weld-read')
    return server.listWeldJointChain({ data })
  })

export const getWeldJointById = createServerFn({ method: 'GET' })
  .validator((data: { id: number }) => data)
  .handler(async ({ data }): Promise<WeldRow | null> => {
    const server = await import('@/server/weld-read')
    return server.getWeldJointById({ data })
  })

export const listWeldingJournalPage = createServerFn({ method: 'GET' })
  .validator((data: WeldPageRequest | undefined) => data)
  .handler(async ({ data }): Promise<WeldPageResult> => {
    const server = await import('@/server/weld-read')
    return server.listWeldingJournalPage({ data })
  })

export const getWeldReportSummary = createServerFn({ method: 'GET' })
  .validator((data: WeldReportSummaryRequest) => data)
  .handler(async ({ data }): Promise<WeldReportSummaryResult> => {
    const server = await import('@/server/weld-read')
    return server.getWeldReportSummary({ data })
  })

export const listLnkReportPage = createServerFn({ method: 'POST' })
  .validator((data: WeldPageRequest | undefined) => data)
  .handler(async ({ data }): Promise<WeldPageResult> => {
    const server = await import('@/server/weld-read')
    return server.listLnkReportPage({ data })
  })

export const listHeatTreatmentReportPage = createServerFn({ method: 'POST' })
  .validator((data: WeldPageRequest | undefined) => data)
  .handler(async ({ data }): Promise<WeldPageResult> => {
    const server = await import('@/server/weld-read')
    return server.listHeatTreatmentReportPage({ data })
  })

export const listWeldColumnFilterOptions = createServerFn({ method: 'GET' })
  .validator((data: WeldColumnFilterOptionsRequest | undefined) => data)
  .handler(async ({ data }): Promise<WeldColumnFilterOption[]> => {
    const server = await import('@/server/weld-read')
    return server.listWeldColumnFilterOptions({ data })
  })

export const getDocumentGenerationData = createServerFn({ method: 'POST' })
  .validator((data: DocumentGenerationSelection) => data)
  .handler(async ({ data }): Promise<DocumentGenerationDataResult> => {
    const server = await import('./document-generation-selection')
    return server.previewDocumentGeneration(data)
  })

export const getDocumentGenerationScopeOptions = createServerFn({ method: 'GET' })
  .handler(async () => (await import('./document-generation-selection')).loadDocumentGenerationScopeOptions())

export const getWeldDataUsageSummary = createServerFn({ method: 'GET' })
  .handler(async (): Promise<WeldDataUsageSummary> => {
    const server = await import('@/server/weld-read')
    return server.getWeldDataUsageSummary()
  })

export const listWeldJointRowsByIds = createServerFn({ method: 'POST' })
  .validator((data: WeldRowsByIdsRequest) => data)
  .handler(async ({ data }): Promise<WeldRow[]> => {
    const server = await import('@/server/weld-read')
    return server.listWeldJointRowsByIds({ data })
  })

export {
  WELD_PAGE_ALL_SIZE,
  WELD_PAGE_SIZE_OPTIONS,
  WELD_SNAPSHOT_BATCH_SIZE,
} from '@/server/weld-contracts'
export type {
  DocumentGenerationDataRequest,
  DocumentGenerationDataResult,
  WeldColumnFilterOption,
  WeldColumnFilterOptionsRequest,
  WeldDataUsageSummary,
  WeldFilters,
  WeldFormSuggestionsRequest,
  WeldJointChainResult,
  LnkWorkflowRowsRequest,
  LnkWorkflowRowScope,
  LnkWorkflowSummary,
  PstoWorkflowRowsRequest,
  PstoWorkflowRequestOptionsRequest,
  PstoWorkflowRequestOptionsResult,
  PstoWorkflowRowScope,
  PstoWorkflowSummary,
  PstoWorkflowAvailability,
  WeldPageRequest,
  WeldPageResult,
  WeldPageSize,
  WeldReportSummaryRequest,
  WeldReportSummaryResult,
  WeldReportContextKind,
  WeldReportKind,
  WeldSort,
  WeldSortDirection,
  WeldRowsByIdsRequest,
  WeldSnapshotPageRequest,
  WeldSnapshotPageResult,
} from '@/server/weld-contracts'
