import { useReportScreenLocation } from './use-report-screen-location'
import { SYSTEM_DOCUMENT_TYPES } from './system-document-types'
import { parseWorkspaceDocument, loadWorkspaceDocument, createWorkspaceDocumentPreview } from './workspace-document'
import { useCustomDocumentNames } from '@/lib/custom-document-settings'
import { useCallback, useState, type Dispatch, type SetStateAction } from 'react'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { DocumentGenerationRequest } from '@/lib/document-generation'
import { getDocumentNavigationReferenceForField, type DocumentNavigationReference, type DocumentNavigationRequest } from '@/lib/document-navigation'
import { getGeneratedDocumentProfile } from '@/lib/generated-document-types'
import { createRowDocumentPreviewRequest } from '@/lib/row-document-preview'
import type { HistoryDocumentPreviewRequest } from '@/components/history-document-preview'
import type { WeldFieldKey } from '@/lib/weld-fields'
import type { WelderStampRecord } from '@/lib/welder-stamp-types'
import type { SystemDocumentReference } from '@/lib/system-document-types'

type UseHomeDocumentControllerOptions = {
  setMessage: (message: string) => void
  setGenerationMenuOpen: Dispatch<SetStateAction<boolean>>
  setShowMenuOpen: Dispatch<SetStateAction<boolean>>
  bindReportDocuments?: boolean
  canPreview?: boolean
  canView?: boolean
  welderStamps: WelderStampRecord[]
}

export function useHomeDocumentController({
  setMessage,
  setGenerationMenuOpen,
  setShowMenuOpen,
  welderStamps, bindReportDocuments = false, canPreview = false, canView = false,
}: UseHomeDocumentControllerOptions) {
  const customNames = useCustomDocumentNames()
  const [documentPreviewRequest, setDocumentPreviewRequest] = useState<HistoryDocumentPreviewRequest | null>(null)
  const [previewReference, setPreviewReference] = useState<DocumentNavigationReference | null>(null)
  const closeDocumentPreview = useCallback(() => setDocumentPreviewRequest(null), [])
  const [documentConnectionsReference, openDocumentConnections] = useState<SystemDocumentReference | null>(null)
  const closeDocumentConnections = useCallback(() => openDocumentConnections(null), [])
  const [documentGenerationRequest, setDocumentGenerationRequest] =
    useState<DocumentGenerationRequest | null>(null)
  const [documentNavigationRequest, setDocumentNavigationRequest] =
    useState<DocumentNavigationRequest | null>(null)

  const generateDocumentForRows = useCallback((
    type: DocumentGenerationRequest['type'],
    rows: WeldRow[],
  ) => {
    const documentLabel = getGeneratedDocumentProfile(type, customNames).formationLabel
    if (rows.length === 0) {
      setMessage(`Нет стыков для формирования ${documentLabel}.`)
      return
    }
    setDocumentGenerationRequest({ id: Date.now(), type, rows })
    setGenerationMenuOpen(false)
    setShowMenuOpen(false)
  }, [setGenerationMenuOpen, setMessage, setShowMenuOpen, customNames])

  const handleDocumentGenerationRequest = useCallback((requestId: number) => {
    setDocumentGenerationRequest((current) => (current?.id === requestId ? null : current))
  }, [])

  const handleDocumentNavigationRequest = useCallback((requestId: number) => {
    setDocumentNavigationRequest((current) =>
      current?.requestId === requestId ? null : current,
    )
  }, [])

  const openReportDocument = useCallback((row: WeldRow, fieldKey: WeldFieldKey) => {
    setPreviewReference(getDocumentNavigationReferenceForField(row, fieldKey))
    setDocumentPreviewRequest(createRowDocumentPreviewRequest(row, fieldKey, welderStamps))
  }, [welderStamps])

  const reference = documentConnectionsReference ?? (documentPreviewRequest ? previewReference : null)
  const kind = reference && 'kind' in reference ? reference.kind : 'system'
  useReportScreenLocation(['document','docView','docType'], {
    document: reference?.documentId ? `${kind}-${reference.documentId}` : null,
    docView: documentConnectionsReference?.documentId ? 'connections' : null,
    docType: reference?.documentId && kind === 'system' ? reference.type : null,
  }, bindReportDocuments, async (location, signal) => {
    const address = parseWorkspaceDocument(location.get('document'))
    if (!address) { closeDocumentConnections(); closeDocumentPreview(); return }
    if (!(location.get('docView') === 'connections' ? canView : canPreview)) { closeDocumentConnections(); closeDocumentPreview(); setMessage('Недостаточно прав для просмотра документа.'); return }
    closeDocumentConnections(); closeDocumentPreview()
    try {
      const docType = SYSTEM_DOCUMENT_TYPES.find(type => type === location.get('docType'))
      const loaded = await loadWorkspaceDocument(address, docType)
      if (signal.aborted) return
      if (loaded.kind === 'system' && location.get('docView') === 'connections') {
        closeDocumentPreview(); openDocumentConnections(loaded.record)
      } else {
        closeDocumentConnections()
        if (loaded.kind === 'system') setPreviewReference({ ...loaded.record, kind: 'system' })
        else setPreviewReference({ kind: 'generated', documentId: address.id, title: loaded.record.title, type: loaded.record.type })
        setDocumentPreviewRequest(createWorkspaceDocumentPreview(loaded, welderStamps))
      }
    } catch { if (!signal.aborted) setMessage('Документ не найден или недоступен.') }
  })

  return {
    documentConnectionsReference,
    openDocumentConnections,
    closeDocumentConnections,
    documentPreviewRequest,
    closeDocumentPreview,
    documentGenerationRequest,
    setDocumentGenerationRequest,
    generateDocumentForRows,
    handleDocumentGenerationRequest,
    openReportDocument,
    documentNavigationRequest,
    setDocumentNavigationRequest,
    handleDocumentNavigationRequest,
  }
}
