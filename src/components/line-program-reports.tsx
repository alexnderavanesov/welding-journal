import { useWorkspaceNavigation } from '@/lib/workspace-navigation'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { getLineProgramReport } from '@/server/line-program-report'
import type { PrintableReport } from '@/lib/printable-report'
import type { ProgramReportRequest } from '@/lib/line-program-report'
import { ReportShowMenu } from './report-show-menu'
import { PrintableReportPreview } from './printable-report-preview'
import { downloadPrintableReport } from '@/lib/download-printable-report'

export type LineProgramReportsHandle = { open: (request: ProgramReportRequest) => void }
export const LineProgramReports = forwardRef<LineProgramReportsHandle, { ids: number[]; family?: 'supports'; context: string; canExport: boolean; disabled: boolean; children?: ReactNode }>(function LineProgramReports({ ids, family, context, canExport, disabled, children }, ref) {
  const { params, update } = useWorkspaceNavigation()
  const mode = params.get('report')
  const token = params.get('reportSelection')
  const reportLine = Number(params.get('reportLine'))
  const reportStamp = params.get('reportStamp')
  const attempted = useRef<string | null>(null)
  const [host, setHost] = useState<Element | null>(null)
  const [menuOpen, setMenuOpen] = useState(false), [previewOpen, setPreviewOpen] = useState(false)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [report, setReport] = useState<PrintableReport | null>(null)
  const menu = useRef<HTMLDivElement>(null), generation = useRef(0)
  const selection = useRef<ProgramReportRequest | null>(null), returnFocus = useRef<HTMLElement | null>(null)
  const pending = useRef(false)
  useEffect(() => { setHost(document.querySelector('[data-line-program-report-actions]')); return () => { generation.current += 1 } }, [])
  useEffect(() => {
    if (!menuOpen) return
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setMenuOpen(false) }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setMenuOpen(false); menu.current?.querySelector('button')?.focus() }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape) }
  }, [menuOpen])
  const dismiss = useCallback(() => {
    generation.current += 1
    pending.current = false
    setPreviewOpen(false); setBusy(false); setReport(null); setError('')
    const target = returnFocus.current
    requestAnimationFrame(() => (target?.isConnected ? target : menu.current?.querySelector('button'))?.focus({ preventScroll: true }))
  }, [])
  const open = async (data: ProgramReportRequest, retry = false, target: HTMLElement | null = menu.current?.querySelector('button') ?? null) => {
    if (!canExport || pending.current) return
    pending.current = true
    const request = ++generation.current
    selection.current = { ...data, family: data.family ?? family, ids: [...data.ids] }
    if (!retry) returnFocus.current = target
    setMenuOpen(false); setPreviewOpen(true); setReport(null); setBusy(true); setError('')
    try {
      const result = await getLineProgramReport({ data: selection.current })
      if (request === generation.current) setReport(result)
    } catch (cause) {
      if (request === generation.current) setError(cause instanceof Error ? cause.message : 'Не удалось подготовить сводку. Повторите действие.')
    } finally { if (request === generation.current) { pending.current = false; setBusy(false) } }
  }
  const select = (data: ProgramReportRequest) => {
    if (!canExport) return
    // A link can reproduce the filtered report in another browser. The current
    // tab also retains its exact captured selection across Back and refresh.
    const key = crypto.randomUUID()
    try { sessionStorage.setItem('program-report:' + key, JSON.stringify({ ...data, family: data.family ?? family })) } catch { /* Storage may be unavailable. */ }
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    attempted.current = key
    const line = data.ids !== ids && data.ids.length === 1 ? data.ids[0] : null
    update({ report: data.mode, reportSelection: key, reportLine: line ? String(line) : null, reportStamp: line ? data.stamp ?? null : null })
    void open(data, false, returnFocus.current)
  }
  useEffect(() => {
    if (!canExport || (mode !== 'lines' && mode !== 'stamps')) {
      if (attempted.current) { attempted.current = null; dismiss() }
      return
    }
    const key = token || mode
    if (attempted.current === key || disabled) return
    attempted.current = key
    generation.current++
    pending.current = false
    const oneLine = Number.isSafeInteger(reportLine) && reportLine > 0
    let data: ProgramReportRequest = { mode, ids: oneLine ? [reportLine] : ids, context, family,
      ...(oneLine && mode === 'stamps' && reportStamp ? { stamp: reportStamp } : {}) }
    if (token) {
      try {
        const stored = JSON.parse(sessionStorage.getItem('program-report:' + token) ?? 'null') as ProgramReportRequest | null
        if (stored?.mode === mode && stored.family === family && Array.isArray(stored.ids)) data = stored
      } catch { /* Use current filter membership in a new tab. */ }
    }
    void open(data)
  }, [mode, token, canExport, disabled, ids, context, family, reportLine, reportStamp])
  const close = () => update({ report: null, reportSelection: null, reportLine: null, reportStamp: null })
  useImperativeHandle(ref, () => ({ open: select }))
  const control = <div className="flex flex-wrap items-center gap-2">{canExport && <div ref={menu} className="inline-block align-middle" title="Просмотр и печать по всем страницам текущего отбора">
    <ReportShowMenu isOpen={menuOpen} onToggle={() => setMenuOpen(value => !value)} disabled={disabled || busy}
      buttonClassName="h-10 text-sm" items={[
        { label: 'Сводка по линиям', onClick: () => { select({ ids, mode: 'lines', context }) } },
        { label: 'Сводка по клеймам', onClick: () => { select({ ids, mode: 'stamps', context }) } },
      ]} />
  </div>}{children}</div>
  return <>{host ? createPortal(control, host) : control}{!canExport && (mode === 'lines' || mode === 'stamps') && <p role="status">Недостаточно прав для просмотра сводки. <button type="button" onClick={close}>Закрыть</button></p>}{canExport && previewOpen ? <PrintableReportPreview report={report} busy={busy} error={error} onClose={close} onRetry={() => { if (selection.current) void open(selection.current, true) }} onDownloadExcel={report ? () => downloadPrintableReport(report) : undefined} /> : null}</>
})
