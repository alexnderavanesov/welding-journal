import type { HistoryDocumentPreviewRequest } from '@/components/history-document-preview'
import type { StoredGeneratedDocument } from './generated-document-storage'
import type { SystemDocumentSummary, SystemDocumentType } from './system-document-types'
import type { WelderStampRecord } from './welder-stamp-types'
import { GENERATED_DOCUMENT_TYPES } from './generated-document-types'
import { isDocumentHistoryGroupRow } from './document-history-grid'
import { workspaceRecordId } from './workspace-navigation'

export type WorkspaceDocumentRef = { kind: 'generated' | 'system'; id: number }
export type WorkspaceDocument = { kind: 'generated'; record: StoredGeneratedDocument } | { kind: 'system'; record: SystemDocumentSummary }

export function parseWorkspaceDocument(value: string | null): WorkspaceDocumentRef | null {
  const [kind, rawId, ...extra] = (value ?? '').split('-')
  if ((kind !== 'generated' && kind !== 'system') || extra.length) return null
  const id = workspaceRecordId(rawId ?? null)
  return id ? { kind, id } : null
}

export async function loadWorkspaceDocument(ref: WorkspaceDocumentRef, systemType?: SystemDocumentType): Promise<WorkspaceDocument> {
  if (ref.kind === 'generated') {
    const { loadGeneratedDocumentHistoryGrid } = await import('./generated-document-storage')
    const result = await loadGeneratedDocumentHistoryGrid({ types: [...GENERATED_DOCUMENT_TYPES], documentId: ref.id, startRow: 0, endRow: 1, groupKeys: [], rowGroupCols: [], sortModel: [] })
    const record = result.rows[0]
    if (result.total === 1 && record && !isDocumentHistoryGroupRow(record) && record.id === ref.id) return { kind: 'generated', record }
  } else if (systemType) {
    const { loadSystemDocumentHistoryGrid } = await import('./system-document-storage')
    const result = await loadSystemDocumentHistoryGrid({ type: systemType, documentId: ref.id, startRow: 0, endRow: 1, groupKeys: [], rowGroupCols: [], sortModel: [] })
    const record = result.rows[0]
    if (result.total === 1 && record && !isDocumentHistoryGroupRow(record) && record.documentId === ref.id && record.type === systemType) return { kind: 'system', record }
  }
  throw new Error('Документ не найден или недоступен.')
}

export function createWorkspaceDocumentPreview(document: WorkspaceDocument, welderStamps: WelderStampRecord[]): HistoryDocumentPreviewRequest {
  const { title, fileName } = document.record
  return { title, fileName, createBlob: async () => {
    if (document.kind === 'system') {
      const { createCurrentSystemDocumentBlob } = await import('./system-document-storage')
      return createCurrentSystemDocumentBlob({ reference: document.record, summary: document.record, welderStamps })
    }
    const [{ loadGeneratedDocumentRows }, { createCurrentGeneratedDocumentBlob }] = await Promise.all([
      import('./generated-document-storage'), import('./welding-journal-document'),
    ])
    const rows = await loadGeneratedDocumentRows(document.record.id)
    if (!rows.length) throw new Error('В документе больше нет стыков.')
    return createCurrentGeneratedDocumentBlob({ rows, documentRecord: document.record, type: document.record.type, welderStamps })
  } }
}
