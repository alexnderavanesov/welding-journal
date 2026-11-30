import { lazy, Suspense, useState, useEffect, useRef } from 'react'
import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import type { SchemeLine } from '@/lib/line-schemes'
import { useLineSchemeSession } from '@/lib/use-line-scheme-session'
import { LineSchemeOpening } from './line-scheme-navigation-guard'
import { prepareSchemeDrawing } from './line-scheme-drawing-load'

const Files = lazy(() => import('./line-scheme-files-dialog').then(module => ({ default: module.LineSchemeFilesDialog })))
const Drawing = lazy(() => import('./line-scheme-dialog').then(module => ({ default: module.LineSchemeDialog })))
export function LineSchemeWorkspace({ line, lineId = line!.lineId, initialMode, initialFile, clicked = true, onOpened, onChanged, onClose, onOpenJoint }: {
  lineId?: number; line?: SchemeLine; initialMode: 'drawing' | 'files'; initialFile?: File; clicked?: boolean
  onOpened?: () => void; onChanged?: () => void; onClose: () => void; onOpenJoint?: (id: number) => void
}) {
  const [acquire] = useState(clicked)
  const session = useLineSchemeSession(lineId, acquire)
  const { params, update } = useWorkspaceNavigation(['schemeView', 'revision'])
  const mode = params.has('schemeView') ? params.get('schemeView') === 'files' ? 'files' : 'drawing' : initialMode
  const revision = params.get('revision') || undefined
  const [file, setFile] = useState(initialFile)
  const initialLine = useRef(line)
  const identity = session.bundle ?? session.identity ?? line ?? initialLine.current ?? { lineId, line: '#' + lineId, projectTitle: '', subtitleCode: '' }
  const latestChanged = useRef(onChanged)
  latestChanged.current = onChanged
  const changed = useRef(false)
  useEffect(() => { onOpened?.(); return () => { if (changed.current) latestChanged.current?.() } }, [])
  const markChanged = () => { changed.current = true }
  return <Suspense fallback={<LineSchemeOpening hasSelectedFile={!!file} />}>{mode === 'files'
    ? <Files line={identity} session={session} initialFile={file} onFileHandled={() => setFile(undefined)} onClose={onClose} onChanged={markChanged}
        onOpen={id => { prepareSchemeDrawing(); update({ schemeView: 'drawing', revision: id, sheet: null, schemeTab: null }) }} />
    : <Drawing key={revision ?? 'main'} line={identity} session={session} initialRevisionId={revision} onChanged={markChanged} onClose={onClose} onOpenJoint={onOpenJoint}
        onManageFiles={() => update({ schemeView: 'files' })} />}</Suspense>
}
