import { describe, expect, it } from 'vitest'

import {
  canOpenDispatcherTaskPicture,
  getDispatcherTaskActionSpecs,
  getDispatcherTaskScopeLabel,
} from '@/lib/dispatcher-task-actions-model'
import type { LineConsistencyTask, PercentageLineControlTask, RepeatedJointCheckTask, WeldRow } from '@/lib/dispatcher-types'
import { LNK_VIK_DATE_ORDER_REASON } from '@/lib/lnk-chronology-checks'
import { PSTO_REQUEST_DATE_ORDER_REASON } from '@/lib/psto-chronology-checks'
import { getRepeatedJointTaskTitle, getRepeatedJointTaskDetailsHeading } from '@/lib/dispatcher-text'
import { buildProgramRepairTasks } from '@/lib/line-program-repair-requirements'

describe('dispatcher task action model', () => {
  it('marks unofficiality unavailable with duplicates but leaves official restoration available', () => {
    const task = { kind: 'create', key: 'create:duplicate', row: { ...row(), duplicateControls: [{ id: 9, method: 'УЗК', result: 'годен' }] } as WeldRow,
      sourceJoint: 'F1', targetJoint: 'F1R1', result: 'ремонт', suffix: 'R', methodCode: 'РК' } as const
    expect(getDispatcherTaskActionSpecs(task).find(action => action.id === 'toggle-officiality')?.disabledReason).toContain('есть дубль-контроль')
    expect(getDispatcherTaskActionSpecs({ ...task, row: { ...task.row, officiality: 'неофициальный' } }).find(action => action.id === 'toggle-officiality')).toMatchObject({ label: 'Сделать официальным' })
    expect(getDispatcherTaskActionSpecs({ ...task, row: { ...task.row, officiality: 'неофициальный' } }).find(action => action.id === 'toggle-officiality')?.disabledReason).toBeUndefined()
  })
  it('opens the existing assignment workflow for percentage-line shortages', () => {
    const task = percentageTask('missing')

    expect(getDispatcherTaskActionSpecs(task)).toEqual([
      expect.objectContaining({ id: 'assign-percentage-controls', label: 'Назначить контроль' }),
      expect.objectContaining({ id: 'show-task', label: 'Показать стыки' }),
    ])
    expect(getDispatcherTaskScopeLabel(task)).toBe('Линия и клеймо')
    const wholeLine = { ...task, stamp: '' }
    expect(getDispatcherTaskScopeLabel(wholeLine)).toBe('Вся линия')
    expect(getRepeatedJointTaskDetailsHeading(wholeLine)).not.toContain('клеймо')
  })

  it('identifies the repair joint in СП-08 even though assignments open in the line program', () => {
    const [repair] = buildProgramRepairTasks([row(), { ...row(), id: 2, joint: 'S1R1' }], new Set())
    expect(getDispatcherTaskScopeLabel(repair)).toBe('Этот стык')
    expect(getRepeatedJointTaskTitle(repair).joint).toBe('S1R1')
    expect(getRepeatedJointTaskDetailsHeading(repair)).toContain('S1R1')
  })

  it('routes LNK and PSTO chronology checks to their own reports', () => {
    expect(getDispatcherTaskActionSpecs(checkTask(LNK_VIK_DATE_ORDER_REASON))[0]).toMatchObject({
      id: 'open-lnk',
      label: 'Исправить в ЛНК',
    })
    expect(getDispatcherTaskActionSpecs(checkTask(PSTO_REQUEST_DATE_ORDER_REASON))[0]).toMatchObject({
      id: 'open-psto',
      label: 'Исправить в ПСТО',
    })
  })

  it('opens the line program for a PSTO line conflict', () => {
    const task: LineConsistencyTask = {
      kind: 'line-consistency',
      key: 'line-psto',
      row: row(),
      projectTitle: 'Проект',
      subtitleCode: 'Шифр',
      line: 'LIN-1',
      fieldKey: 'pstoPresence',
      fieldLabel: 'ПСТО',
      title: 'Проверить ПСТО линии',
      values: ['да', 'нет'],
      details: 'Значения различаются.',
    }

    expect(getDispatcherTaskActionSpecs(task).map((action) => action.id)).toEqual([
      'open-psto-program',
      'show-task',
    ])
    expect(getDispatcherTaskScopeLabel(task)).toBe('Вся линия')
    expect(canOpenDispatcherTaskPicture(task)).toBe(true)
  })

  it('uses the task root-cause registry without losing its exact target', () => {
    const task = checkTask('проверить даты ЛНК')
    const rootCauseAction = {
      key: 'lnk:1:primary:ВИК:request:date:0',
      label: 'Исправить дату заявки ВИК',
      tone: 'primary' as const,
      target: {
        kind: 'lnk-control' as const,
        rowId: 1,
        stage: 'primary' as const,
        methodCode: 'ВИК',
        documentPart: 'request' as const,
        focus: 'date' as const,
        documentName: 'Заявка ВИК',
        documentDate: '2026-08-09',
      },
    }
    task.rootCauseActions = [rootCauseAction]

    expect(canOpenDispatcherTaskPicture(task)).toBe(true)

    expect(getDispatcherTaskActionSpecs(task)).toEqual([
      {
        id: 'open-root-cause',
        key: rootCauseAction.key,
        label: rootCauseAction.label,
        tone: 'primary',
        rootCauseAction,
      },
      expect.objectContaining({ id: 'show-task', label: 'Показать в отчете' }),
    ])
  })
})

function percentageTask(issue: PercentageLineControlTask['issue']): PercentageLineControlTask {
  return {
    kind: 'percentage-line-control',
    key: `percentage:${issue}`,
    row: row(),
    issue,
    projectTitle: 'Проект',
    subtitleCode: 'Шифр',
    line: 'LIN-1',
    stamp: 'K1',
    title: 'Задача процентной линии',
    details: 'Описание',
    requiredControls: 2,
    coveredControls: 1,
    assignedControls: 1,
    count: 1,
  }
}

function checkTask(reason: string): RepeatedJointCheckTask {
  const current = row()
  return {
    kind: 'check',
    key: `check:${reason}`,
    row: current,
    sourceRow: current,
    sourceJoint: 'S1',
    targetJoint: 'S1',
    baseJoint: 'S1',
    suffix: 'R',
    reason,
  }
}

function row(): WeldRow {
  return {
    id: 1,
    projectTitle: 'Проект',
    subtitleCode: 'Шифр',
    line: 'LIN-1',
    joint: 'S1',
  }
}
