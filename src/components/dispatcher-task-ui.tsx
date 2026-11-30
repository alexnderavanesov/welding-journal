import { overflowTitle } from '@/lib/overflow-title'
import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { isTConnectionType } from '@/lib/connection-type'
import { formatDisplayDate } from '@/lib/date-format'
import { formatDaysLeft, formatReminderCount, formatTaskCount } from '@/lib/dispatcher-format'
import {
  getDispatcherTaskCode,
  getDispatcherTaskTypeLabel,
} from '@/lib/dispatcher-settings'
import { compareDispatcherTaskCodes } from '@/lib/dispatcher-task-row-codes'
import { getSystemRule } from '@/lib/system-rule-catalog'
import { getRepeatedJointTaskDetails, getRepeatedJointTaskDetailsHeading } from '@/lib/dispatcher-text'
import type { DispatcherTask, RepeatedJointTaskGroup } from '@/lib/dispatcher-types'

export const dispatcherActionButtonClass =
  'h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 shadow-none hover:bg-slate-100 hover:text-slate-900'
export const dispatcherStandaloneActionButtonClass =
  'h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 shadow-none hover:bg-slate-100 hover:text-slate-900'
export const dispatcherPrimaryActionButtonClass =
  'h-8 rounded-md border border-sky-200 bg-sky-50 px-2.5 text-xs font-semibold text-sky-800 shadow-none hover:bg-sky-100 hover:text-sky-950'
export const dispatcherDangerActionButtonClass =
  'h-8 rounded-md border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 shadow-none hover:bg-rose-100 hover:text-rose-800'

export function DispatcherIncrementalListControls({
  visibleCount,
  totalCount,
  itemLabel,
  hasMore,
  canCollapse,
  onLoadMore,
  onCollapse,
  tone = 'sky',
}: {
  visibleCount: number
  totalCount: number
  itemLabel: string
  hasMore: boolean
  canCollapse: boolean
  onLoadMore: () => void
  onCollapse: () => void
  tone?: 'sky' | 'amber'
}) {
  if (!hasMore && !canCollapse) return null

  const amber = tone === 'amber'
  const borderClass = amber ? 'border-amber-200/70' : 'border-slate-200'
  const textClass = amber ? 'text-amber-800' : 'text-slate-500'
  const buttonClass = amber
    ? 'border-amber-300 bg-white text-amber-900 hover:bg-amber-100'
    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'

  return (
    <div
      data-dispatcher-list-controls
      className={`flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 ${borderClass}`}
    >
      <span className={`text-xs ${textClass}`}>
        Показано {itemLabel}: {visibleCount} из {totalCount}
      </span>
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {canCollapse ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCollapse}
            className={`h-7 px-3 text-xs ${buttonClass}`}
          >
            Свернуть список
          </Button>
        ) : null}
        {hasMore ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onLoadMore}
            className={`h-7 px-3 text-xs ${buttonClass}`}
          >
            Показать ещё
          </Button>
        ) : null}
      </div>
    </div>
  )
}

type DispatcherTaskDetailsProps = {
  task: DispatcherTask
  showHeading?: boolean
  workspace?: boolean
  workspaceTitle?: string
}

export function DispatcherTaskDetails({ task, showHeading = true, workspace = false, workspaceTitle }: DispatcherTaskDetailsProps) {
  const metrics = getDispatcherTaskMetrics(task)
  const details = getRepeatedJointTaskDetails(task)
  const showDetails = !workspace || details.trim() !== workspaceTitle?.trim()

  return (
    <div
      data-dispatcher-task-details
      data-dispatcher-hierarchy-level="3"
      className={workspace
        ? 'mt-1 text-[13px] leading-5 text-slate-600'
        : 'border-t border-sky-100 bg-white/75 px-4 py-3 text-xs leading-5 text-slate-600'}
    >
      <div className={workspace ? 'min-w-0' : 'w-full border-l-2 border-sky-200 pl-3'}>
        {!workspace || metrics.length > 0 ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {!workspace ? <div className="text-[11px] font-semibold uppercase text-sky-700">Что обнаружено</div> : null}
          {metrics.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" aria-label="Показатели задачи">
              {metrics.map((metric) => (
                <span data-dispatcher-badge
                  key={metric.label}
                  className={`inline-flex min-h-6 items-center gap-1 rounded border px-2 leading-none ${
                    metric.emphasis
                      ? 'border-amber-200 bg-amber-50 font-semibold text-amber-800'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <span className="text-slate-400">{metric.label}</span>
                  <strong className="font-semibold text-slate-800">{metric.value}</strong>
                </span>
              ))}
            </div>
          ) : null}
        </div> : null}
        {showHeading ? <div className="mt-1 font-semibold text-slate-800">{getRepeatedJointTaskDetailsHeading(task)}</div> : null}
        {showDetails ? <div className={`${workspace && metrics.length === 0 ? '' : 'mt-1'} max-w-none break-words text-[13px] leading-5 text-slate-600`}>
          {details}
        </div> : null}
      </div>
    </div>
  )
}

function getDispatcherTaskMetrics(task: DispatcherTask) {
  if (task.kind !== 'percentage-line-control') return []

  const rowPercent = task.demandKind === 'pvk' ? task.row.pvkControlPercent ?? task.row.weldControlPercent : task.row.weldControlPercent
  const percent = String(task.controlPercent ?? (isTConnectionType(task.row.connectionType) ? '' : rowPercent) ?? '').trim()
  const issueLabel = task.issue === 'missing'
    ? 'Осталось'
    : task.issue === 'excess'
    ? 'Лишних'
    : task.issue === 'new-welder'
    ? 'Стыков'
    : 'Негодных'

  return [
    { label: 'Контроль', value: percent ? (percent.endsWith('%') ? percent : `${percent}%`) : '-' },
    ...(task.stamp ? [{ label: 'Клеймо', value: task.stamp }] : []),
    { label: 'Требуется', value: task.requiredControls },
    { label: 'Закрыто', value: task.coveredControls },
    { label: 'Назначено', value: task.assignedControls },
    { label: issueLabel, value: task.count, emphasis: true },
  ]
}

type DispatcherTaskGroupFrameProps = {
  group: RepeatedJointTaskGroup
  reminder?: boolean
  hideTaskSummaries?: boolean
  children: ReactNode | (() => ReactNode)
  onOpenChange?: (open: boolean) => void
}

export function DispatcherTaskGroupFrame({
  group,
  reminder = false,
  hideTaskSummaries = false,
  children,
  onOpenChange,
}: DispatcherTaskGroupFrameProps) {
  const [isOpen, setIsOpen] = useState(false)
  const summaries = getDispatcherTaskGroupSummaries(group.tasks)
  const visibleSummaries = summaries.slice(0, 2)
  const hiddenSummaryCount = Math.max(0, summaries.length - visibleSummaries.length)
  const metric = getDispatcherTaskGroupMetric(group.tasks)

  return (
    <details
      data-dispatcher-hierarchy-level="1"
      data-expanded={isOpen ? 'true' : 'false'}
      className="group/object w-full border-b border-slate-200 bg-white last:border-b-0"
      onToggle={(event) => {
        const open = event.currentTarget.open
        setIsOpen(open)
        onOpenChange?.(open)
      }}
    >
      <summary
        data-dispatcher-object-summary
        className="min-h-10 cursor-pointer list-none px-3 py-2 text-sm marker:hidden transition-colors hover:bg-slate-50 group-open/object:bg-[#eaf6fb] group-open/object:shadow-[inset_3px_0_0_0_rgb(14_165_233_/_0.72)]"
      >
        <span className="flex w-full items-center gap-2">
          <span className="font-semibold text-slate-900">{group.baseJoint}</span>
          <span data-dispatcher-badge className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-xs font-semibold text-amber-800">
            {reminder ? formatReminderCount(group.tasks.length) : formatTaskCount(group.tasks.length)}
          </span>
          {hideTaskSummaries ? <span className="min-w-0 flex-1" /> : (
            <span
              className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden"
              aria-label={`Краткое описание задач ${group.baseJoint}`}
            >
              {visibleSummaries.map((summary) => (
                <span data-dispatcher-badge
                  key={summary.code}
                  className={`inline-flex min-w-0 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs ${
                    visibleSummaries.length === 1 ? 'max-w-[440px]' : 'max-w-[280px]'
                  }`}
                  {...overflowTitle(`${summary.code} · ${summary.label}`)}
                >
                  <strong className="shrink-0 font-semibold text-violet-700">{summary.code}</strong>
                  <span className="truncate text-slate-600">· {summary.label}</span>
                </span>
              ))}
              {hiddenSummaryCount > 0 ? (
                <span data-dispatcher-badge
                  className="shrink-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs font-semibold text-slate-500"
                  title={summaries.slice(visibleSummaries.length).map((summary) => `${summary.code} · ${summary.label}`).join('; ')}
                >
                  +{hiddenSummaryCount}
                </span>
              ) : null}
            </span>
          )}
          {metric ? (
            <span data-dispatcher-badge
              className="hidden max-w-[280px] shrink-0 items-center truncate rounded border border-sky-100 bg-sky-50/70 px-2 py-0.5 text-xs font-medium text-sky-800 md:inline-flex"
              {...overflowTitle(metric)}
            >
              {metric}
            </span>
          ) : null}
          {isOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}
          <span className="sr-only">{isOpen ? 'Свернуть' : 'Открыть'}</span>
        </span>
      </summary>
      {isOpen ? (
        <div
          data-dispatcher-hierarchy-children
          className="border-t border-sky-100 bg-sky-50/30 pl-3"
        >
          <div className="divide-y divide-sky-100 bg-white/70">
            {typeof children === 'function' ? children() : children}
          </div>
        </div>
      ) : null}
    </details>
  )
}

function getDispatcherTaskGroupSummaries(tasks: DispatcherTask[]) {
  const summaries = new Map<string, { code: string; label: string }>()
  for (const task of tasks) {
    const code = getDispatcherTaskCode(task)
    if (summaries.has(code)) continue
    summaries.set(code, {
      code,
      label: getSystemRule(code)?.title ?? getDispatcherTaskTypeLabel(task),
    })
  }
  return [...summaries.values()].sort((left, right) => compareDispatcherTaskCodes(left.code, right.code))
}

function getDispatcherTaskGroupMetric(tasks: DispatcherTask[]) {
  if (tasks.length !== 1) return null
  const task = tasks[0]

  if (task.kind === 'percentage-line-control') {
    const issueLabel = task.issue === 'missing'
      ? 'осталось'
      : task.issue === 'excess'
      ? 'лишних'
      : task.issue === 'new-welder'
      ? 'стыков'
      : task.issue === 'suspend-welder'
      ? 'негодных'
      : 'проблем'
    return `${task.stamp ? `Клеймо ${task.stamp}` : 'Вся линия'} · ${issueLabel} ${task.count}`
  }
  if (task.kind === 'welder-stamp-expiry') {
    const permitName = task.permitKind === 'dls' ? 'ДЛС' : 'НАКС'
    return task.expired
      ? `${permitName} просрочен ${formatDisplayDate(task.validTo)}`
      : `${permitName} до ${formatDisplayDate(task.validTo)} · ${formatDaysLeft(task.daysLeft)}`
  }
  if (task.kind === 'duplicate-check') return `Совпадающих записей: ${task.count}`
  if (task.kind === 'create') return `Создать ${task.targetJoint}`
  if (task.kind === 'coil') return `Создать ${task.targetJoints.join(' + ')}`
  if (task.kind === 'delete') return `Удалить ${task.targetJoint}`
  if (task.kind === 'rename') return `${task.currentJoint} → ${task.targetJoint}`
  return null
}
