import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { JointHistoryOverview } from '@/components/joint-history-overview'
import { DEFAULT_DATA_LIST_SETTINGS } from '@/lib/data-list-settings'
import { createTechnologyCardReview } from '@/lib/technology-card-review'
import { buildTechnologyCardTasks } from '@/lib/technology-card-tasks'
import { LNK_VIK_DATE_ORDER_REASON } from '@/lib/lnk-chronology-checks'
import type { RepeatedJointCheckTask, RepeatedJointCreateTask, WeldRow } from '@/lib/dispatcher-types'

describe('JointHistoryOverview', () => {
  it('shows DZ-06 as a technology card check on a welded support without a matching card', () => {
    const row: WeldRow = {
      id: 11, joint: 'ОП-1', weldDate: '2026-08-08', connectionType: 'Т1', weldingMethod: 'РД',
      materialGroup: 'М05', d1: 159, t1: 6, hasVik: 'да', finalStatus: 'годен',
      vikRequest: 'ВИК-1', vikRequestDate: '2026-08-08', vikResult: 'годен',
      vikConclusion: 'ВИК-З1', vikConclusionDate: '2026-08-08',
    }
    const review = createTechnologyCardReview({ cards: [], names: [] }, { ...DEFAULT_DATA_LIST_SETTINGS, connectionTypes: ['Т1'] })
    const onRunNextAction = vi.fn()
    render(<JointHistoryOverview row={row} dispatcherTasks={buildTechnologyCardTasks([row], review)}
      onOpenDocument={vi.fn()} onOpenReport={vi.fn()} onShowInReport={vi.fn()} onEditRow={vi.fn()}
      onRunNextAction={onRunNextAction} onOpenTasks={vi.fn()} />)

    expect(screen.getByText('ДЗ-06 · Проверить технологическую карту')).toBeVisible()
    expect(screen.getByText(/Подходящей действующей ТК нет/)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Проверить ТК' }))
    expect(onRunNextAction).toHaveBeenCalledWith(row, expect.objectContaining({ taskActionId: 'edit-weld' }))
  })
  it.each([null, 'отменен'])('labels an unperformed repeat as history, not waiting, on an inactive line (%s)', pstoRequired => {
    const row = { preHeatTreatmentRequired: true, id: 91, joint: 'S91', pstoRequired, pstoRequest: 'P1', pstoResult: 'проведено', tvmtResult: 'не годен',
      pstoRepeatCycles: [{ id: 92, weldJointId: 91, sequence: 2, pstoRequest: 'P2', pstoRequestDate: '2026-09-02', pstoResult: 'ожидает ПСТО' }],
    } as WeldRow
    const onOpenDocument = vi.fn()
    render(<JointHistoryOverview row={row} onOpenDocument={onOpenDocument} onOpenReport={vi.fn()}
      onShowInReport={vi.fn()} onEditRow={vi.fn()} onRunNextAction={vi.fn()} onOpenTasks={vi.fn()} />)
    expect(screen.getByText('Сохранённая заявка; выполнение ПСТО не требуется')).toBeInTheDocument()
    expect(screen.queryByText(/ПСТО: ожидает ПСТО/)).not.toBeInTheDocument()
    expect(screen.getByText('ТВМТ: не годен')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'P2' }))
    expect(screen.getByRole('button', { name: 'P2' })).toHaveFocus()
    expect(onOpenDocument).toHaveBeenCalledWith(expect.objectContaining({ pstoRequest: 'P2' }), 'pstoRequest')
  })
  it('uses the compact PSTO label and opens the standard weld editor', () => {
    const row = {
      id: 2,
      projectTitle: 'Проект',
      subtitleCode: '400',
      line: 'L-1',
      joint: 'F2',
      weldDate: '2026-08-01',
    } as WeldRow
    const onOpenReport = vi.fn()
    const onShowInReport = vi.fn()
    const onEditRow = vi.fn()

    render(
      <JointHistoryOverview
        row={row}
        onOpenDocument={vi.fn()}
        onOpenReport={onOpenReport}
        onShowInReport={onShowInReport}
        onEditRow={onEditRow}
        onRunNextAction={vi.fn()}
        onOpenTasks={vi.fn()}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Термообработка' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'ПСТО' }))
    fireEvent.click(screen.getByRole('button', { name: 'Показать в отчете' }))
    fireEvent.click(screen.getByRole('button', { name: 'Редактировать' }))
    expect(onOpenReport).toHaveBeenCalledWith(row, 'heatTreatment')
    expect(onShowInReport).toHaveBeenCalledWith(row)
    expect(onEditRow).toHaveBeenCalledWith(row)
  })

  it('shows and routes the exact dispatcher continuation after a rejected result', () => {
    const row = {
      id: 3,
      projectTitle: 'Проект',
      subtitleCode: '400',
      line: 'L-1',
      joint: 'F3',
      weldDate: '2026-08-01',
      rkResult: 'ремонт',
      finalStatus: 'не годен',
    } as WeldRow
    const task: RepeatedJointCreateTask = {
      kind: 'create',
      key: 'create:F3:F3R1',
      row,
      sourceJoint: 'F3',
      targetJoint: 'F3R1',
      result: 'ремонт',
      suffix: 'R',
      methodCode: 'РК',
    }
    const onRunNextAction = vi.fn()

    render(
      <JointHistoryOverview
        row={row}
        dispatcherTasks={[task]}
        onOpenDocument={vi.fn()}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={onRunNextAction}
        onOpenTasks={vi.fn()}
      />,
    )

    expect(screen.getByText('Что дальше')).toBeInTheDocument()
    expect(screen.getAllByText('Создать F3R1')).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Создать F3R1' }))
    expect(onRunNextAction).toHaveBeenCalledWith(row, expect.objectContaining({
      kind: 'dispatcherTask',
      taskKey: task.key,
      taskActionId: 'create-joint',
    }))
  })

  it('shows a performed PSTO as pending until TVMT finishes the cycle', () => {
    render(
      <JointHistoryOverview
        row={{ preHeatTreatmentRequired: true,
          id: 8,
          projectTitle: 'Проект',
          subtitleCode: '400',
          line: 'L-1',
          joint: 'F8',
          weldDate: '2026-08-01',
          pstoRequired: 'да',
          pstoRequest: 'Заявка ПСТО-1',
          pstoRequestDate: '2026-08-02',
          pstoDate: '2026-08-03',
          pstoResult: 'проведено',
          heatTreatmentDiagram: 'ПСТО-Д-1',
        } as WeldRow}
        onOpenDocument={vi.fn()}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={vi.fn()}
        onOpenTasks={vi.fn()}
      />,
    )

    const status = screen.getByText('ПСТО: проведено · Ожидает заявку ТВМТ')
    expect(status.className).toContain('bg-amber-50')
    expect(status.className).not.toContain('bg-emerald-50')
  })

  it('opens documents from the exact PSTO cycle shown in the picture', () => {
    const onOpenDocument = vi.fn()
    const row = { preHeatTreatmentRequired: true,
      id: 8,
      projectTitle: 'Проект',
      subtitleCode: '400',
      line: 'L-1',
      joint: 'F8',
      weldDate: '2026-08-01',
      pstoRequired: 'да',
      pstoRequest: 'Основная заявка ПСТО',
      pstoRequestDate: '2026-08-02',
      pstoRepeatCycles: [{
        id: 18,
        weldJointId: 8,
        sequence: 2,
        pstoRequest: 'Повторная заявка ПСТО',
        pstoRequestDate: '2026-08-12',
      }],
    } as WeldRow

    render(
      <JointHistoryOverview
        row={row}
        onOpenDocument={onOpenDocument}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={vi.fn()}
        onOpenTasks={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Основная заявка ПСТО' }))
    expect(onOpenDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pstoRequest: 'Основная заявка ПСТО',
        pstoRepeatCycles: [],
      }),
      'pstoRequest',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Повторная заявка ПСТО' }))
    expect(onOpenDocument).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pstoRequest: 'Повторная заявка ПСТО',
        pstoRepeatCycles: [expect.objectContaining({ sequence: 2 })],
      }),
      'pstoRequest',
    )
  })

  it('keeps one primary next step and links to the dedicated task tab', () => {
    const row = {
      id: 9,
      projectTitle: 'Проект',
      subtitleCode: '400',
      line: 'L-1',
      joint: 'F9',
      weldDate: '2026-08-01',
      hasVik: 'да',
      vikRequest: 'Заявка ВИК-1',
    } as WeldRow
    const task: RepeatedJointCheckTask = {
      kind: 'check',
      key: 'check:F9:lnk-completeness',
      row,
      sourceRow: row,
      sourceJoint: 'F9',
      targetJoint: 'F9',
      baseJoint: 'F9',
      suffix: 'R',
      reason: LNK_VIK_DATE_ORDER_REASON,
      details: 'Дата РК раньше даты ВИК.',
    }

    const onOpenTasks = vi.fn()
    render(
      <JointHistoryOverview
        row={row}
        dispatcherTasks={[task]}
        onOpenDocument={vi.fn()}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={vi.fn()}
        onOpenTasks={onOpenTasks}
      />,
    )

    expect(screen.getByText('Внести результат НК')).toBeInTheDocument()
    expect(screen.getByText('Требует действия')).toBeInTheDocument()
    expect(screen.getByText('СП: 1')).toBeInTheDocument()
    expect(screen.queryByText('Дозаполнить результат ЛНК')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Открыть задачи по стыку: 1' }))
    expect(onOpenTasks).toHaveBeenCalledOnce()
  })

  it('passes the exact DZ root-cause action through the joint picture', () => {
    const row = {
      id: 5,
      projectTitle: 'Проект',
      subtitleCode: '400',
      line: 'L-1',
      joint: 'F5',
      weldDate: '2026-08-01',
    } as WeldRow
    const rootCauseAction = {
      key: 'lnk:5:primary:ВИК:request:date:0',
      label: 'Исправить дату заявки ВИК',
      tone: 'primary' as const,
      target: {
        kind: 'lnk-control' as const,
        rowId: 5,
        stage: 'primary' as const,
        methodCode: 'ВИК',
        documentPart: 'request' as const,
        focus: 'date' as const,
        documentName: 'Заявка ВИК',
        documentDate: '2026-08-09',
      },
    }
    const task: RepeatedJointCheckTask = {
      kind: 'check',
      key: 'check:F5:chronology',
      row,
      sourceRow: row,
      sourceJoint: 'F5',
      targetJoint: 'F5',
      baseJoint: 'F5',
      suffix: 'R',
      reason: 'проверить даты ЛНК',
      rootCauseActions: [rootCauseAction],
    }
    const onRunNextAction = vi.fn()

    render(
      <JointHistoryOverview
        row={row}
        dispatcherTasks={[task]}
        onOpenDocument={vi.fn()}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={onRunNextAction}
        onOpenTasks={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: rootCauseAction.label }))
    expect(onRunNextAction).toHaveBeenCalledWith(row, expect.objectContaining({
      taskAction: expect.objectContaining({
        id: 'open-root-cause',
        rootCauseAction,
      }),
    }))
  })

  it('does not show an active-DZ section when the joint has no active DZ', () => {
    render(
      <JointHistoryOverview
        row={{
          id: 18,
          projectTitle: 'Проект',
          subtitleCode: '400',
          line: 'L-1',
          joint: 'F18',
          weldDate: '2026-08-01',
          finalStatus: 'годен',
        } as WeldRow}
        dispatcherTasks={[]}
        onOpenDocument={vi.fn()}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={vi.fn()}
        onOpenTasks={vi.fn()}
      />,
    )

    expect(screen.queryByText('Активные ДЗ')).not.toBeInTheDocument()
  })

  it('shows cancellation without inventing a pending PSTO cycle for a completed joint', () => {
    render(
      <JointHistoryOverview
        row={{ preHeatTreatmentRequired: true,
          id: 14,
          projectTitle: 'Проект',
          subtitleCode: '400',
          line: 'L-1',
          joint: 'S14',
          weldDate: '2026-08-01',
          pstoRequired: 'отменен',
          pstoCancellationDate: '2026-09-03',
          pstoResult: 'ожидает заявку',
          hasVik: 'да',
          vikRequest: 'Заявка ВИК-1',
          vikResult: 'годен',
          finalStatus: 'годен',
        } as WeldRow}
        onOpenDocument={vi.fn()}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={vi.fn()}
        onOpenTasks={vi.fn()}
      />,
    )

    expect(screen.getByText('Работа по стыку завершена')).toBeInTheDocument()
    expect(screen.getByText('Линия ПСТО')).toBeInTheDocument()
    expect(screen.getAllByText('ПСТО отменено')).toHaveLength(2)
    expect(screen.queryByText('Цикл 1')).not.toBeInTheDocument()
    expect(screen.queryByText(/ПСТО: ожидает заявку/)).not.toBeInTheDocument()
  })

  it('uses the same no-need statuses and section name after rejected pre-TO control', () => {
    render(
      <JointHistoryOverview
        row={{ preHeatTreatmentRequired: true,
          id: 15,
          projectTitle: 'Риформинг',
          subtitleCode: '73281024/4152-330-ТКМ5',
          line: '2',
          joint: 'F9Y1',
          weldDate: '2026-09-02',
          pstoRequired: 'да',
          pstoResult: 'ожидает заявку',
          hasVik: 'да',
          hasPvk: 'да',
          preHeatTreatmentControls: [{
            id: 24,
            weldJointId: 15,
            method: 'ВИК',
            requestName: 'Заявка ВИК до ТО',
            requestDate: '2026-09-03',
            result: 'вырез',
            conclusionDate: '2026-09-03',
          }, {
            id: 25,
            weldJointId: 15,
            method: 'ПВК',
            requestName: 'Заявка ПВК до ТО',
            requestDate: '2026-09-03',
            result: 'ожидает НК',
          }],
          finalStatus: 'не годен',
        } as WeldRow}
        onOpenDocument={vi.fn()}
        onOpenReport={vi.fn()}
        onShowInReport={vi.fn()}
        onEditRow={vi.fn()}
        onRunNextAction={vi.fn()}
        onOpenTasks={vi.fn()}
      />,
    )

    expect(screen.getByText('НК до ТО не годен')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'НК' })).toBeInTheDocument()
    expect(screen.queryByText('Основной НК')).not.toBeInTheDocument()
    expect(screen.getAllByText('нет потребности')).toHaveLength(3)
    expect(screen.getByText('ПСТО не требуется: НК до ТО имеет негодный результат')).toBeInTheDocument()
    expect(screen.queryByText(/ожидает заявку ПСТО/)).not.toBeInTheDocument()
    expect(screen.queryByText('Цикл ПСТО пока заблокирован')).not.toBeInTheDocument()
  })

  it.each([null, 'отменен'])('keeps captions inside the sections and preserves old document links (%s)', pstoRequired => {
    const row = { preHeatTreatmentRequired: true, id: 81, joint: 'F81', weldDate: '2026-09-01', pstoRequired,
      preHeatTreatmentControls: [{ id: 81, weldJointId: 81, method: 'ВИК', requestName: 'Старая заявка ВИК', conclusionName: 'Старое заключение ВИК', result: 'годен' }],
      vikConclusion: 'Старое заключение ВИК',
      pstoRequest: 'Старая заявка ПСТО',
    } as WeldRow
    const onOpenDocument = vi.fn()
    render(<JointHistoryOverview row={row} onOpenDocument={onOpenDocument} onOpenReport={vi.fn()}
      onShowInReport={vi.fn()} onEditRow={vi.fn()} onRunNextAction={vi.fn()} onOpenTasks={vi.fn()} />)
    const label = pstoRequired ? 'ПСТО отменено' : 'ПСТО не предусмотрено'
    expect(screen.getAllByText(label)).toHaveLength(2)
    for (const title of ['НК до ТО', 'ПСТО и ТВМТ']) {
      const section = screen.getByRole('heading', { name: title }).closest('section')!
      expect(within(section).getByText(label)).toBeInTheDocument()
      expect(within(section).queryByText('Нет данных')).not.toBeInTheDocument()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Старая заявка ВИК' }))
    expect(onOpenDocument).toHaveBeenLastCalledWith(row, 'preVikRequest')
    for (const [stage, field] of [['НК до ТО', 'preVikConclusion'], ['НК', 'vikConclusion']] as const) {
      const section = screen.getByRole('heading', { name: stage }).closest('section')!
      fireEvent.click(within(section).getByRole('button', { name: 'Старое заключение ВИК' }))
      expect(onOpenDocument).toHaveBeenLastCalledWith(row, field)
    }
    fireEvent.click(screen.getByRole('button', { name: 'Старая заявка ПСТО' }))
    expect(onOpenDocument).toHaveBeenLastCalledWith(expect.objectContaining({ id: 81, pstoRequest: 'Старая заявка ПСТО' }), 'pstoRequest')
    expect(onOpenDocument).toHaveBeenCalledTimes(4)
  })

  it('updates the empty captions and settings without adding anything above the two sections', () => {
    const props = { onOpenDocument: vi.fn(), onOpenReport: vi.fn(), onShowInReport: vi.fn(), onEditRow: vi.fn(), onRunNextAction: vi.fn(), onOpenTasks: vi.fn() }
    const row = { preHeatTreatmentRequired: true, id: 82, joint: 'F82', pstoRequired: 'да', hasVik: 'да' } as WeldRow
    const { rerender } = render(<JointHistoryOverview {...props} row={row} />)
    const pre = () => within(screen.getByRole('heading', { name: 'НК до ТО' }).closest('section')!)
    const psto = () => within(screen.getByRole('heading', { name: 'ПСТО и ТВМТ' }).closest('section')!)
    expect(pre().getByText('Ожидает сварку')).toBeInTheDocument()
    expect(psto().getByText('Ожидает сварку')).toBeInTheDocument()
    expect(psto().queryByText('Цикл 1')).not.toBeInTheDocument()
    rerender(<JointHistoryOverview {...props} row={{ ...row, weldDate: '2026-09-01' }} />)
    expect(pre().getByText('Ожидает заявку НК до ТО')).toBeInTheDocument()
    expect(psto().getByText('Ожидает НК до ТО')).toBeInTheDocument()
    rerender(<JointHistoryOverview {...props} row={{ ...row, preHeatTreatmentRequired: false, weldDate: '2026-09-01' }}
      controlProcessSettings={{ preHeatTreatmentMode: 'selected' as const,  }} />)
    expect(pre().getByText('НК до ТО для цепочки не требуется')).toBeInTheDocument()
    expect(psto().getByText('Ожидает заявку ПСТО')).toBeInTheDocument()
    rerender(<JointHistoryOverview {...props} row={{ preHeatTreatmentRequired: true, ...row, pstoRequired: null, pstoResult: 'ожидает заявку' }} />)
    expect(pre().getByText('ПСТО не предусмотрено')).toBeInTheDocument()
    expect(psto().getByText('ПСТО не предусмотрено')).toBeInTheDocument()
    expect(psto().queryByText('Цикл 1')).not.toBeInTheDocument()
  })

  it('does not hide partial old result text or a note after cancellation without other cycle documents', () => {
    const row = { preHeatTreatmentRequired: true, id: 83, joint: 'F83', pstoRequired: 'отменен',
      pstoResult: 'Старое значение результата', pstoNote: 'Сохранённое пояснение',
    } as WeldRow
    render(<JointHistoryOverview row={row} onOpenDocument={vi.fn()} onOpenReport={vi.fn()}
      onShowInReport={vi.fn()} onEditRow={vi.fn()} onRunNextAction={vi.fn()} onOpenTasks={vi.fn()} />)
    const section = within(screen.getByRole('heading', { name: 'ПСТО и ТВМТ' }).closest('section')!)
    expect(section.getByText('ПСТО отменено')).toBeInTheDocument()
    expect(section.getByText('ПСТО: Старое значение результата')).toBeInTheDocument()
    expect(section.getByText('Сохранённое пояснение')).toBeInTheDocument()
  })
})
