import {useWorkspaceNavigation, useWorkspaceParam} from '@/lib/workspace-navigation'
import {useWorkspaceFormGuard, useWorkspaceText, workspaceRecordId} from '@/lib/use-workspace-form-navigation'
import { getSpecialistCertificates } from '@/lib/specialist-certificates'
import { SpecialistCertificatesEditor, emptySpecialistCertificate } from './specialist-certificates-editor'
import { useRef, useState, useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { deepEqual } from '@tanstack/react-router'
import { Archive, ArchiveRestore, BadgeCheck, Check, ChevronLeft, ChevronRight, Pencil, Plus, Search, ShieldCheck, Thermometer, UsersRound, X } from 'lucide-react'
import { archiveSpecialist, listSpecialists, saveSpecialist } from '@/server/specialists'
import { type SpecialistRecord } from '@/lib/document-specialists'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { useAccess } from '@/lib/security-context'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Select } from './ui/select'
import { DialogHeader } from './dialog-header'
import { ReportPageHeader } from './report-page-header'
import { FieldHelp } from './field-help'
import { SpecialistDialogShell } from './specialist-dialog-shell'

type Draft = Omit<SpecialistRecord, 'id' | 'revision'> & { id?: number; revision?: number }

export function SpecialistsRegistry() {
  const client = useQueryClient()
  const { can } = useAccess()
  const [search, setSearch] = useWorkspaceText('q')
  const debounced = useDebouncedValue(search, 250)
  const [offset, setOffset] = useState(0)
  const [status, setStatus] = useWorkspaceParam('filter', ['all','active','archived'] as const, 'all')
  const scope = JSON.stringify([debounced, status])
  const [previousScope, setPreviousScope] = useState(scope)
  if (previousScope !== scope) {
    setPreviousScope(scope)
    setOffset(0)
  }
  const [archiveTarget, setArchiveTarget] = useState<SpecialistRecord | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const query = useQuery({ queryKey: ['specialists', 'registry', debounced, offset, status], queryFn: () => listSpecialists({ data: { search: debounced, offset, status, includeCounts: true } }), staleTime: 30000, refetchOnWindowFocus: false, refetchOnReconnect: false })
  const {params, update} = useWorkspaceNavigation()
  const id = workspaceRecordId(params.get('specialist'))
  const creating = params.get('panel') === 'new-specialist'
  const [known, setKnown] = useState<SpecialistRecord|null>(null)
  const initial = useRef<Draft|null>(null)
  const source = id && known?.id === id ? known : undefined
  const lookup = useQuery({queryKey:['specialists','id',id], enabled:!!id && !source && can('references.view'), retry:false,
    queryFn:async () => (await listSpecialists({data:{id:id!,status:'all'}})).records.find(record=>record.id===id) ?? null })
  const target = source ?? lookup.data
  const opened = useRef('')
  const readOnly = !can('references.edit')
  const identity = id && can('references.view') ? 'id:' + id : creating && !readOnly ? 'new' : ''
  const dialogTitle = readOnly ? 'Карточка специалиста' : id ? 'Редактирование специалиста' : 'Добавление специалиста'
  useEffect(() => { if (!identity) setKnown(null) }, [identity])
  useEffect(() => {
    if (opened.current === identity) return
    if (id && identity && !target) { setDraft(null); return }
    opened.current = identity
    initial.current = !identity ? null : id && target ? { ...target, certificates:getSpecialistCertificates(target) } :
      { name:'',certificate:'',stamp:'',kind:'inspector',methods:[],certificates:[emptySpecialistCertificate()] }
    setDraft(initial.current); setError('')
  },[identity,id,target])
  const original = initial.current
  // Both new and legacy drafts already have certificates. Save derives the summary methods and number from them.
  const isDirty = !!draft && !!original && (draft.name !== original.name || draft.kind !== original.kind ||
    (draft.stamp ?? '') !== (original.stamp ?? '') || !deepEqual(draft.certificates, original.certificates))
  const allowLeave = useWorkspaceFormGuard(isDirty, busy, ['tab','specialist','panel'])
  const close = () => { if (!saving.current) update({specialist:null,panel:null}) }
  async function save() {
    if (!draft || saving.current) return
    saving.current = true; setBusy(true); setError('')
    try {
      if (!can('references.edit')) return
      await saveSpecialist({ data: draft })
      allowLeave(); update({specialist:null,panel:null})
      void client.invalidateQueries({ queryKey: ['specialists'], refetchType: 'active' })
    } catch (error) { setError((error as Error).message) }
    finally { saving.current = false; setBusy(false) }
  }
  async function changeArchive() {
    if (!archiveTarget || saving.current) return
    saving.current = true; setBusy(true); setError('')
    try {
      if (!can('references.delete')) return
      await archiveSpecialist({ data: { id: archiveTarget.id, revision: archiveTarget.revision, archived: !archiveTarget.archived } })
      setArchiveTarget(null); setOffset(0)
      void client.invalidateQueries({ queryKey: ['specialists'], refetchType: 'active' })
    } catch (error) { setError((error as Error).message) }
    finally { saving.current = false; setBusy(false) }
  }
  return <section className="space-y-4" aria-label="Реестр специалистов">
    <ReportPageHeader title="Специалисты" stickyLeft={0} fluid summary="Дефектоскописты и термисты для заключений НК, ТВМТ и ПСТО.">
      <div className="flex flex-wrap justify-end gap-2"><Button onClick={() => { update({tab:'specialists',specialist:null,panel:'new-specialist'}) }} disabled={busy || !can('references.edit')}><Plus aria-hidden="true" className="h-4 w-4" />Добавить специалиста</Button></div>
    </ReportPageHeader>
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
      <div className="relative min-w-0 flex-1 basis-64">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
        <Input type="search" aria-label="Поиск специалистов в справочнике" placeholder="ФИО или № удостоверения" value={search} onChange={event => { setSearch(event.target.value); setOffset(0) }} className="pl-9 pr-10" />
        {search ? <Button variant="ghost" size="icon" className="absolute right-1 top-1 h-8 w-8" aria-label="Очистить поиск специалистов" onClick={() => { setSearch(''); setOffset(0) }}><X aria-hidden="true" className="h-4 w-4" /></Button> : null}
      </div>
      <span className="flex items-center gap-1.5 px-1 text-xs text-slate-500"><ShieldCheck aria-hidden="true" className="h-4 w-4 text-slate-400" />История документов сохраняется<FieldHelp label="Как изменения карточки влияют на документы">Правка карточки сама по себе не изменяет сохранённые назначения. Явное переназначение использует новые реквизиты. При смене даты заключения с новым назначением номер удостоверения также проверяется заново; ФИО и клеймо сохраняются.</FieldHelp></span>
    </div>
    <div className="grid gap-2 sm:grid-cols-3" aria-label="Сводка по состоянию специалистов">
      {([{ id: 'all', label: 'Все специалисты', tone: 'border-sky-200 bg-sky-50 text-sky-800' }, { id: 'active', label: 'Действующие', tone: 'border-emerald-200 bg-emerald-50 text-emerald-800' }, { id: 'archived', label: 'В архиве', tone: 'border-slate-300 bg-slate-100 text-slate-700' }] as const).map(item => <button key={item.id} type="button" aria-pressed={status === item.id} onClick={() => { setStatus(item.id); setOffset(0) }} className={`flex min-h-14 items-center justify-between gap-3 rounded-md border px-3 py-2 text-left transition-colors ${status === item.id ? item.tone : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-white'}`}><span className="text-xs font-semibold">{item.label}</span><span className="text-lg font-semibold tabular-nums">{query.data?.counts?.[item.id] ?? '—'}</span></button>)}
    </div>
    {query.isError ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">Не удалось загрузить справочник. <Button variant="ghost" onClick={() => void query.refetch()}>Повторить</Button></div>
      : query.isPending ? <p className="p-6 text-sm text-slate-500">Загрузка специалистов…</p>
      : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-sm"><thead className="border-b border-slate-200 bg-slate-50/80 text-xs text-slate-500"><tr>{['Специалист', 'Тип', 'Удостоверение', 'Виды контроля', ''].map((label, index) => <th className="px-4 py-3 font-medium" key={index}>{label}</th>)}</tr></thead>
          <tbody>{query.data.records.map(record => <tr key={record.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
            <td className="min-w-48 px-4 py-3 font-medium text-slate-800"><button type="button" className="text-left hover:underline" onClick={() => { setKnown(record); update({ tab: 'specialists', specialist: String(record.id), panel: null }) }}>{record.name}</button>{record.archived ? <span className="ml-2 inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-500"><Archive aria-hidden="true" className="h-3 w-3" />В архиве</span> : null}</td>
            <td className="px-4 py-3"><span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs ${record.kind === 'inspector' ? 'bg-sky-50 text-sky-700' : 'bg-amber-50 text-amber-800'}`}>{record.kind === 'inspector' ? <UsersRound aria-hidden="true" className="h-3.5 w-3.5" /> : <Thermometer aria-hidden="true" className="h-3.5 w-3.5" />}{record.kind === 'inspector' ? 'Дефектоскопист' : 'Термист'}</span></td>
            <td className="px-4 py-3 text-slate-600">{getSpecialistCertificates(record).map(item => item.number).join('; ')}</td>
            <td className="px-4 py-3"><div className="flex flex-wrap gap-1">{(record.kind === 'thermist' ? ['ПСТО'] : record.methods).map(method => <span key={method} className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600">{method}</span>)}</div></td>
            <td className="px-4 py-3 text-right"><div className="flex justify-end gap-1"><Button size="sm" variant="ghost" disabled={busy || !can('references.edit')} onClick={() => { setKnown(record); update({tab:'specialists',specialist:String(record.id),panel:null}) }}><Pencil aria-hidden="true" className="h-3.5 w-3.5" />Изменить</Button><Button size="sm" variant="ghost" disabled={busy || !can('references.delete')} onClick={() => { setArchiveTarget(record); setError('') }}>{record.archived ? <ArchiveRestore aria-hidden="true" className="h-3.5 w-3.5" /> : <Archive aria-hidden="true" className="h-3.5 w-3.5" />}{record.archived ? 'Восстановить' : 'В архив'}</Button></div></td>
          </tr>)}</tbody>
        </table>
        {!query.data.records.length ? <div className="flex flex-col items-center gap-2 px-5 py-12 text-center"><span className="mb-1 rounded-2xl bg-slate-50 p-3 text-slate-400"><UsersRound aria-hidden="true" className="h-6 w-6" /></span><p className="text-sm font-medium text-slate-700">{search ? 'Специалисты не найдены' : 'Добавьте первого специалиста'}</p><p className="max-w-sm text-sm text-slate-500">{search ? 'Попробуйте другое ФИО или номер удостоверения.' : 'Укажите ФИО, удостоверение и доступные методы контроля.'}</p></div> : null}
      </div>}
    {(offset > 0 || query.data?.hasMore) ? <div className="flex items-center justify-end gap-2"><Button size="sm" variant="ghost" disabled={!offset || query.isFetching} onClick={() => setOffset(Math.max(0, offset - 100))}><ChevronLeft aria-hidden="true" className="h-4 w-4" />Назад</Button><span className="text-xs text-slate-500">Страница {offset / 100 + 1}</span><Button size="sm" variant="ghost" disabled={!query.data?.hasMore || query.isFetching} onClick={() => setOffset(offset + 100)}>Далее<ChevronRight aria-hidden="true" className="h-4 w-4" /></Button></div> : null}
    {(params.has('specialist') || creating) && (!identity || id && !target && !lookup.isPending) && <p role="alert">Специалист или действие недоступны.</p>}
    {identity && opened.current === identity && draft ? <SpecialistDialogShell label={dialogTitle} busy={busy} onClose={close}>
      <DialogHeader title={dialogTitle} subtitle={draft.archived ? 'Архивная карточка в общем справочнике' : 'Карточка в общем справочнике'} onClose={close} closeDisabled={busy} />
      <form noValidate className="flex min-h-0 min-w-0 flex-col" onSubmit={event => { event.preventDefault(); void save() }}>
        <div className="min-h-0 overflow-y-auto p-5"><fieldset disabled={busy || readOnly} className="min-w-0 space-y-5">
          <label className="block space-y-1.5 text-sm font-medium text-slate-700">ФИО<Input autoFocus required maxLength={300} placeholder="Иванов Иван Иванович" value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
          <label className="block space-y-1.5 text-sm font-medium text-slate-700">Тип специалиста<Select aria-label="Тип специалиста" value={draft.kind} onChange={event => setDraft({ ...draft, kind: event.target.value as Draft['kind'], methods: [], certificates: getSpecialistCertificates(draft).map(item => ({ ...item, methods: [] })) })}><option value="inspector">Дефектоскопист</option><option value="thermist">Термист</option></Select></label>
          <label className="block space-y-1.5 text-sm font-medium text-slate-700">Клеймо специалиста<Input maxLength={200} placeholder="Необязательно" value={draft.stamp ?? ''} onChange={event => setDraft({ ...draft, stamp: event.target.value })} /></label>
          <SpecialistCertificatesEditor kind={draft.kind} value={getSpecialistCertificates(draft)} onChange={certificates => setDraft({ ...draft, certificates })} />
          <p className="flex items-start gap-2 text-xs leading-5 text-slate-500"><BadgeCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />Сохранённые ФИО, удостоверения и клейма в документах не изменятся.</p>
        </fieldset>{error ? <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p> : null}</div>
        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-4 sm:flex-row sm:justify-end"><Button variant="outline" type="button" disabled={busy} onClick={close}>{readOnly ? 'Закрыть' : 'Отмена'}</Button>{!readOnly && <Button type="submit" disabled={busy || !can('references.edit')}><Check aria-hidden="true" className="h-4 w-4" />{busy ? 'Сохраняем…' : 'Сохранить специалиста'}</Button>}</div>
      </form>
    </SpecialistDialogShell> : null}
    {archiveTarget ? <SpecialistDialogShell label={archiveTarget.archived ? 'Восстановить специалиста' : 'Архивировать специалиста'} busy={busy} onClose={() => { if (!saving.current) { setArchiveTarget(null); setError('') } }}>
      <DialogHeader title={archiveTarget.archived ? 'Вернуть специалиста из архива?' : 'Переместить специалиста в архив?'} onClose={() => { if (!saving.current) setArchiveTarget(null) }} closeDisabled={busy} />
      <div className="space-y-3 p-5 text-sm text-slate-600"><p className="font-medium text-slate-800">{archiveTarget.name}</p><p>{archiveTarget.archived ? 'Специалист снова будет доступен для новых назначений.' : 'Специалист исчезнет из списков выбора. ФИО, удостоверение и клеймо в сохранённых заключениях останутся без изменений.'}</p>{error ? <p role="alert" className="text-rose-700">{error}</p> : null}</div>
      <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-4"><Button variant="outline" disabled={busy} onClick={() => setArchiveTarget(null)}>Отмена</Button><Button disabled={busy || !can('references.delete')} onClick={() => void changeArchive()}>{busy ? 'Сохраняем…' : archiveTarget.archived ? 'Восстановить' : 'В архив'}</Button></div>
    </SpecialistDialogShell> : null}
  </section>
}
