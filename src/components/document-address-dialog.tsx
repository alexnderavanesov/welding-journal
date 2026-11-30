import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getSpecialistDocumentProfile } from '@/lib/document-specialists'
import type { StoredGeneratedDocument } from '@/lib/generated-document-storage'
import { useAccess } from '@/lib/security-context'
import type { SystemDocumentType } from '@/lib/system-document-types'
import type { WelderStampRecord } from '@/lib/welder-stamp-types'
import {
  createWorkspaceDocumentPreview, loadWorkspaceDocument, parseWorkspaceDocument, type WorkspaceDocument,
} from '@/lib/workspace-document'
import { useWorkspaceNavigation, useWorkspaceUpdate } from '@/lib/workspace-navigation'
import { getSavedDocumentCompositionPage } from '@/server/generated-documents'
import { Button } from './ui/button'
import { DialogHeader } from './dialog-header'
import { DocumentConnectionsDialog } from './document-connections-dialog'
import { DocumentSpecialistAssignmentDialog } from './document-specialist-assignment'
import { HistoryDocumentPreview } from './history-document-preview'
import { LargeDialogShell } from './large-dialog-shell'

type DocumentView = 'preview' | 'composition' | 'connections' | 'specialists'

function documentId(document: WorkspaceDocument) {
  return document.kind === 'system' ? document.record.documentId : document.record.id
}

export function useDocumentAddressDialog({ kind, types, welderStamps, createBlob, accepts }: {
  kind: WorkspaceDocument['kind']
  types: readonly string[]
  welderStamps?: WelderStampRecord[]
  createBlob?: (record: StoredGeneratedDocument) => Promise<Blob>
  accepts?: (record: WorkspaceDocument) => boolean
}) {
  const { params, update } = useWorkspaceNavigation(['document', 'docView', 'role', 'focus'])
  const { can } = useAccess()
  const raw = params.get('document')
  const view = params.get('docView')
  const ref = parseWorkspaceDocument(raw)
  const [known, setKnown] = useState<WorkspaceDocument | null>(null)
  const local = known && known.kind === ref?.kind && documentId(known) === ref.id ? known : null
  useEffect(() => { if (!view) setKnown(null) }, [view])
  const allowed = can('documents.view') && (view !== 'preview' || can('documents.export'))
    && (view !== 'specialists' || can('documents.edit'))
  const query = useQuery({
    queryKey: ['document-address', raw, kind, ...types],
    enabled: !!view && ref?.kind === kind && allowed && !local,
    queryFn: () => loadWorkspaceDocument(ref!, kind === 'system' ? types[0] as SystemDocumentType : undefined),
    retry: false,
    staleTime: 0,
  })
  const current = local ?? query.data
  const record = current?.kind === kind && types.includes(current.record.type) && (!accepts || accepts(current)) ? current : null

  function open(document: WorkspaceDocument, next: DocumentView, role?: 'first' | 'second') {
    const id = documentId(document)
    if (!id) return false
    setKnown(document)
    update({ document: document.kind + '-' + id, docView: next, role: role ?? null, ...(!view && raw ? { focus: raw } : {}) })
    return true
  }
  const close = () => update({ document: params.get('focus'), docView: null, role: null })
  const builder = useRef({ createBlob, welderStamps })
  builder.current = { createBlob, welderStamps }
  const preview = useMemo(() => {
    if (!record || view !== 'preview') return null
    if (record.kind === 'generated' && builder.current.createBlob) {
      const { title, fileName } = record.record
      return { title, fileName, createBlob: () => builder.current.createBlob!(record.record) }
    }
    return createWorkspaceDocumentPreview(record, builder.current.welderStamps ?? [])
  }, [record, view])

  let dialog = null
  if (view) {
    if (allowed && ref?.kind === kind && !record && query.isPending && !local) {
      dialog = <p role="status">Загрузка документа…</p>
    } else if (allowed && record && preview) {
      dialog = <HistoryDocumentPreview request={preview} onClose={close} />
    } else if (allowed && record && view === 'composition') {
      dialog = <DocumentComposition key={documentId(record)} record={record} onClose={close} />
    } else if (allowed && record?.kind === 'system' && view === 'connections') {
      dialog = <DocumentConnectionsDialog reference={record.record} onClose={close} />
    } else if (allowed && record && view === 'specialists' && getSpecialistDocumentProfile(
      record.record.type, record.kind === 'system' ? record.record.methodCode : undefined,
    )) {
      const role = params.get('role')
      dialog = <DocumentSpecialistAssignmentDialog key={raw + ':' + role} documents={[record.record]}
        onlyRole={role === 'first' || role === 'second' ? role : undefined} onClose={close} />
    } else {
      dialog = <p role="alert">Документ или действие недоступны. <button type="button" onClick={close}>Закрыть</button></p>
    }
  }
  return { open, dialog }
}

function DocumentComposition({ record, onClose }: { record: WorkspaceDocument; onClose: () => void }) {
  const { can } = useAccess()
  const update = useWorkspaceUpdate()
  const [cursors, setCursors] = useState([0])
  const afterId = cursors[cursors.length - 1]
  const id = documentId(record)!
  const query = useQuery({
    queryKey: ['saved-document-composition', id, record.record.updatedAt, afterId],
    queryFn: () => getSavedDocumentCompositionPage({ data: { id, afterId } }),
    retry: false,
  })
  return <LargeDialogShell onEscape={onClose} ariaLabel="Состав документа" maxWidthClassName="max-w-3xl">
    <DialogHeader title="Состав документа" subtitle={record.record.title} onClose={onClose} />
    <div className="overflow-auto p-4">
      {query.isPending ? <p role="status">Загрузка состава…</p> : query.isError ? <p role="alert">Не удалось загрузить состав.</p>
        : query.data.members.length ? <ul className="divide-y">
          {query.data.members.map(row => <li key={row.id} className="flex items-center justify-between gap-3 py-2">
            <span>{[row.projectTitle, row.subtitleCode, row.line, row.joint].filter(Boolean).join(' · ') || 'Стык №' + row.id}</span>
            {can('welding.view') && <Button size="sm" variant="outline" onClick={() => update({ joint: String(row.id), jointTab: 'joint' })}>
              Картина стыка
            </Button>}
          </li>)}
        </ul> : <p>В составе документа нет стыков.</p>}
    </div>
    {(afterId > 0 || query.data?.next) && <footer className="flex items-center justify-end gap-3 border-t p-3">
      <Button variant="outline" disabled={!afterId} onClick={() => setCursors(current => current.slice(0, -1))}>Назад</Button>
      <span>Страница {cursors.length}</span>
      <Button variant="outline" disabled={!query.data?.next} onClick={() => {
        const next = query.data?.next
        if (next) setCursors(current => [...current, next])
      }}>Далее</Button>
    </footer>}
  </LargeDialogShell>
}
