import type { Dispatch, SetStateAction } from 'react'
import type { WeldRow } from './dispatcher-types'
import type { EditingState } from './home-state'
import { FIELD_BY_KEY, type WeldFieldKey } from './weld-fields'
import { isWeldFormFieldHidden } from './weld-form-field-sets'
import type { JointPictureIntent } from './joint-picture-navigation'
import { useReportScreenLocation, workspaceRecordId } from './use-report-screen-location'
import { getWeldJointById } from '@/server/weld-read-api'

export function useWeldRecordLocation({
  chainRecord, chainRows, chainPictureIntent, setChainRecord, editing, setEditing, read, edit, editorPath, picturePath, setMessage,
}: {
  chainRecord: WeldRow | null; chainRows: readonly WeldRow[]; chainPictureIntent: JointPictureIntent; setChainRecord: Dispatch<SetStateAction<WeldRow | null>>
  editing: EditingState | null; setEditing: Dispatch<SetStateAction<EditingState | null>>
  read: boolean; edit: boolean; editorPath: boolean; picturePath: boolean; setMessage: (message: string) => void
}) {
  const load = async (raw: string, signal: AbortSignal) => {
    const id = workspaceRecordId(raw)
    if (!read || !id) { setMessage('Стык по этой ссылке недоступен.'); return null }
    try {
      const row = await getWeldJointById({ data: { id }, signal })
      if (!row && !signal.aborted) setMessage('Стык по этой ссылке больше не найден.')
      return signal.aborted ? null : row
    } catch {
      if (!signal.aborted) setMessage('Не удалось открыть стык по ссылке. Проверьте доступ и обновите страницу.')
      return null
    }
  }
  useReportScreenLocation(['joint'], { joint: chainRecord ? String(chainRecord.id) : null,
    jointTab: chainRecord ? chainPictureIntent.initialTab : null, pictureTask: chainRecord ? chainPictureIntent.focusedTaskKey : null }, picturePath, async (params, signal) => {
    const id = params.get('joint')
    if (!id) { setChainRecord(null); return }
    const known = read && chainRecord ? chainRows.find(row => String(row.id) === id) : null
    if (known) { setChainRecord(known); return }
    setChainRecord(null)
    const row = await load(id, signal)
    if (!signal.aborted) setChainRecord(row)
  })
  useReportScreenLocation(['editor', 'field'], {
    editor: editing ? String(editing.record.id ?? 'new') : null, field: editing?.focusField ?? null,
  }, editorPath, async (params, signal) => {
    const id = params.get('editor')
    if (!id) { setEditing(null); return }
    if (!edit) { setEditing(null); setMessage('Недостаточно прав для редактирования стыка.'); return }
    const field = params.get('field') as WeldFieldKey
    const definition = FIELD_BY_KEY.get(field)
    const focusField = definition && !isWeldFormFieldHidden(definition) ? field : undefined
    setEditing(null)
    if (id === 'new') { setEditing({ record: {}, focusField }); return }
    const record = await load(id, signal)
    if (!signal.aborted) setEditing(record ? { record, focusField } : null)
  }, ['editTab'])
}
