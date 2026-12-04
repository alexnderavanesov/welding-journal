import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { HeatTreatmentHeaderActions, LnkHeaderActions } from '@/components/report-header-action-groups'

function renderActions(onWorkflowMenuOpenChange = vi.fn()) {
  const onCreateRequest = vi.fn()
  const onExtendRequest = vi.fn()
  const onOpenRequestRegistry = vi.fn()
  const onAddResult = vi.fn()
  const onEditSelectedResults = vi.fn()
  const onOpenResultRegistry = vi.fn()
  render(
    <LnkHeaderActions
      onCreateRequest={onCreateRequest}
      onExtendRequest={onExtendRequest}
      onOpenRequestRegistry={onOpenRequestRegistry}
      requestPending={false}
      onAddResult={onAddResult}
      resultDisabled={false}
      onEditSelectedResults={onEditSelectedResults}
      editSelectedResultsDisabled={false}
      onOpenResultRegistry={onOpenResultRegistry}
      resultRegistryDisabled={false}
      onOpenOfficiality={vi.fn()}
      officialityPending={false}
      onOpenDuplicateControl={vi.fn()}
      duplicateControlPending={false}
      isShowMenuOpen={false}
      onToggleShowMenu={vi.fn()}
      onOpenCurrentReport={vi.fn()}
      onOpenToRequestReport={vi.fn()}
      onOpenWaitingNkReport={vi.fn()}
      onOpenWaitingRepairReport={vi.fn()}
      onOpenConclusionsReport={vi.fn()}
      onWorkflowMenuOpenChange={onWorkflowMenuOpenChange}
    />,
  )
  return {
    onCreateRequest,
    onExtendRequest,
    onOpenRequestRegistry,
    onAddResult,
    onEditSelectedResults,
    onOpenResultRegistry,
    onWorkflowMenuOpenChange,
  }
}

describe('LnkHeaderActions', () => {
  it('closes with Escape before page-level selection or filter handlers', () => {
    const clearPage = vi.fn()
    window.addEventListener('keydown', clearPage)
    try {
      renderActions()
      fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
      fireEvent.keyDown(window, { key: 'Escape' })
      expect(screen.queryByRole('button', { name: 'Внести результаты' })).not.toBeInTheDocument()
      expect(clearPage).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
      expect(screen.getByRole('button', { name: 'Внести результаты' })).toBeInTheDocument()
    } finally { window.removeEventListener('keydown', clearPage) }
  })

  it('uses one visual treatment for every primary workflow button', () => {
    renderActions()

    for (const name of ['Заявка', 'Результат', 'Официальность', 'Дубль контроль', 'Показать']) {
      expect(screen.getByRole('button', { name })).toHaveClass(
        'border-sky-100',
        'bg-sky-50',
        'text-sky-700',
      )
    }
  })

  it('keeps only one workflow menu open at a time', () => {
    renderActions()

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    expect(screen.getByRole('button', { name: 'Новая заявка' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    expect(screen.queryByRole('button', { name: 'Новая заявка' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Внести результаты' })).toBeInTheDocument()
  })

  it('closes a workflow menu and releases its context after an outside click', () => {
    const actions = renderActions()

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    fireEvent.pointerDown(document.body)

    expect(screen.queryByRole('button', { name: 'Новая заявка' })).not.toBeInTheDocument()
    expect(actions.onWorkflowMenuOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('keeps the show menu mutually exclusive with the workflow menus', () => {
    function Harness() {
      const [isShowMenuOpen, setIsShowMenuOpen] = useState(false)
      return (
        <LnkHeaderActions
          onCreateRequest={vi.fn()}
          onExtendRequest={vi.fn()}
          onOpenRequestRegistry={vi.fn()}
          requestPending={false}
          onAddResult={vi.fn()}
          resultDisabled={false}
          onEditSelectedResults={vi.fn()}
          editSelectedResultsDisabled={false}
          onOpenResultRegistry={vi.fn()}
          resultRegistryDisabled={false}
          onOpenOfficiality={vi.fn()}
          officialityPending={false}
          onOpenDuplicateControl={vi.fn()}
          duplicateControlPending={false}
          isShowMenuOpen={isShowMenuOpen}
          onToggleShowMenu={() => setIsShowMenuOpen((current) => !current)}
          onOpenCurrentReport={vi.fn()}
          onOpenToRequestReport={vi.fn()}
          onOpenWaitingNkReport={vi.fn()}
          onOpenWaitingRepairReport={vi.fn()}
          onOpenConclusionsReport={vi.fn()}
        />
      )
    }

    render(<Harness />)

    fireEvent.click(screen.getByRole('button', { name: 'Показать' }))
    expect(screen.getByRole('button', { name: 'Текущая версия' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    expect(screen.queryByRole('button', { name: 'Текущая версия' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Новая заявка' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Показать' }))
    expect(screen.queryByRole('button', { name: 'Новая заявка' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Текущая версия' })).toBeInTheDocument()
  })

  it('keeps one shared registry entry for request workflows', () => {
    const actions = renderActions()

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    fireEvent.click(screen.getByRole('button', { name: 'Добавить позиции' }))
    expect(actions.onExtendRequest).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    fireEvent.click(screen.getByRole('button', { name: 'Все заявки ЛНК' }))
    expect(actions.onOpenRequestRegistry).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    fireEvent.click(screen.getByRole('button', { name: 'Новая заявка' }))
    expect(actions.onCreateRequest).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    expect(screen.queryByRole('button', { name: 'Все заявки до ТО' })).not.toBeInTheDocument()
  })

  it('keeps one shared registry entry for result workflows', () => {
    const actions = renderActions()

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    fireEvent.click(screen.getByRole('button', { name: 'Внести результаты' }))
    expect(actions.onAddResult).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    fireEvent.click(screen.getByRole('button', { name: 'Редактировать выбранные' }))
    expect(actions.onEditSelectedResults).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    fireEvent.click(screen.getByRole('button', { name: 'Все результаты ЛНК' }))
    expect(actions.onOpenResultRegistry).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    expect(screen.queryByRole('button', { name: 'Все результаты до ТО' })).not.toBeInTheDocument()
  })
})

function renderPstoActions(onWorkflowMenuOpenChange = vi.fn(), refreshingRows = false) {
  const onOpenLineProgram = vi.fn()
  const onCreateRequest = vi.fn()
  const onEditSelectedRequest = vi.fn()
  const onOpenRequestRegistry = vi.fn()
  const onAddResult = vi.fn()
  const onEditSelectedResults = vi.fn()
  const onOpenResultRegistry = vi.fn()
  const onCreateTvmtRequest = vi.fn()
  const onAddTvmtResult = vi.fn()
  render(
    <HeatTreatmentHeaderActions
      onOpenLineProgram={onOpenLineProgram}
      onCreateRequest={onCreateRequest}
      createRequestDisabled={false}
      onEditSelectedRequest={onEditSelectedRequest}
      editSelectedRequestDisabled={false}
      onOpenRequestRegistry={onOpenRequestRegistry}
      requestPending={false}
      availability={refreshingRows ? 'loading' : 'ready'}
      onAddResult={onAddResult}
      resultDisabled={false}
      onEditSelectedResults={onEditSelectedResults}
      editSelectedResultsDisabled={false}
      onOpenResultRegistry={onOpenResultRegistry}
      onCreateTvmtRequest={onCreateTvmtRequest}
      createTvmtRequestDisabled={false}
      onAddTvmtResult={onAddTvmtResult}
      addTvmtResultDisabled={false}
      tvmtPending={false}
      isShowMenuOpen={false}
      onToggleShowMenu={vi.fn()}
      onOpenCurrentReport={vi.fn()}
      onOpenWaitingRequestReport={vi.fn()}
      onOpenResultsReport={vi.fn()}
      onWorkflowMenuOpenChange={onWorkflowMenuOpenChange}
    />,
  )
  return {
    onOpenLineProgram,
    onCreateRequest,
    onEditSelectedRequest,
    onOpenRequestRegistry,
    onAddResult,
    onEditSelectedResults,
    onOpenResultRegistry,
    onCreateTvmtRequest,
    onAddTvmtResult,
    onWorkflowMenuOpenChange,
  }
}

describe('HeatTreatmentHeaderActions', () => {
  it('uses one visual treatment for every primary workflow button', () => {
    renderPstoActions()

    for (const name of ['Программа ПСТО', 'Заявка', 'Результат', 'ТВМТ', 'Показать']) {
      expect(screen.getByRole('button', { name })).toHaveClass(
        'border-sky-100',
        'bg-sky-50',
        'text-sky-700',
      )
    }
  })

  it('opens the line-level PSTO program as a separate command', () => {
    const actions = renderPstoActions()

    fireEvent.click(screen.getByRole('button', { name: 'Программа ПСТО' }))

    expect(actions.onOpenLineProgram).toHaveBeenCalledTimes(1)
  })

  it('opens the global history while workflow command availability is still loading', () => {
    const actions = renderPstoActions(vi.fn(), true)
    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    fireEvent.click(screen.getByRole('button', { name: 'Внести результаты' }))
    expect(actions.onAddResult).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'История ПСТО и ТВМТ' }))
    expect(actions.onOpenResultRegistry).toHaveBeenCalledTimes(1)
    expect(actions.onAddResult).not.toHaveBeenCalled()
  })

  it('keeps only one workflow menu open at a time', () => {
    renderPstoActions()

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    expect(screen.getByRole('button', { name: 'Новая заявка' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    expect(screen.queryByRole('button', { name: 'Новая заявка' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Внести результаты' })).toBeInTheDocument()
  })

  it('closes a workflow menu and releases its context with Escape', () => {
    const actions = renderPstoActions()

    fireEvent.click(screen.getByRole('button', { name: 'ТВМТ' }))
    fireEvent.keyDown(window, { key: 'Escape' })

    expect(screen.queryByRole('button', { name: 'Новая заявка ТВМТ' })).not.toBeInTheDocument()
    expect(actions.onWorkflowMenuOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('closes the show menu when a workflow menu opens', () => {
    const onToggleShowMenu = vi.fn()
    render(
      <HeatTreatmentHeaderActions
        onOpenLineProgram={vi.fn()}
        onCreateRequest={vi.fn()}
        createRequestDisabled={false}
        onEditSelectedRequest={vi.fn()}
        editSelectedRequestDisabled={false}
        onOpenRequestRegistry={vi.fn()}
        requestPending={false}
        onAddResult={vi.fn()}
        resultDisabled={false}
        onEditSelectedResults={vi.fn()}
        editSelectedResultsDisabled={false}
        onOpenResultRegistry={vi.fn()}
        onCreateTvmtRequest={vi.fn()}
        createTvmtRequestDisabled={false}
        onAddTvmtResult={vi.fn()}
        addTvmtResultDisabled={false}
        tvmtPending={false}
        isShowMenuOpen
        onToggleShowMenu={onToggleShowMenu}
        onOpenCurrentReport={vi.fn()}
        onOpenWaitingRequestReport={vi.fn()}
        onOpenResultsReport={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))

    expect(onToggleShowMenu).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Внести результаты' })).toBeInTheDocument()
  })

  it('keeps create, selected edit and shared PSTO history as separate commands', () => {
    const actions = renderPstoActions()

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    fireEvent.click(screen.getByRole('button', { name: 'Новая заявка' }))
    expect(actions.onCreateRequest).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    fireEvent.click(screen.getByRole('button', { name: 'Редактировать выбранную' }))
    expect(actions.onEditSelectedRequest).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    fireEvent.click(screen.getByRole('button', { name: 'История ПСТО и ТВМТ' }))
    expect(actions.onOpenRequestRegistry).toHaveBeenCalledTimes(1)
  })

  it('keeps add, selected edit and full result registry as separate commands', () => {
    const actions = renderPstoActions()

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    fireEvent.click(screen.getByRole('button', { name: 'Внести результаты' }))
    expect(actions.onAddResult).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    fireEvent.click(screen.getByRole('button', { name: 'Редактировать выбранные' }))
    expect(actions.onEditSelectedResults).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    fireEvent.click(screen.getByRole('button', { name: 'История ПСТО и ТВМТ' }))
    expect(actions.onOpenResultRegistry).toHaveBeenCalledTimes(1)
  })

  it('opens TVMT requests and results as a separate heat-treatment workflow', () => {
    const actions = renderPstoActions()

    fireEvent.click(screen.getByRole('button', { name: 'ТВМТ' }))
    fireEvent.click(screen.getByRole('button', { name: 'Новая заявка ТВМТ' }))
    expect(actions.onCreateTvmtRequest).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'ТВМТ' }))
    fireEvent.click(screen.getByRole('button', { name: 'Внести результаты ТВМТ' }))
    expect(actions.onAddTvmtResult).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'ТВМТ' }))
    fireEvent.click(screen.getByRole('button', { name: 'История ПСТО и ТВМТ' }))
    expect(actions.onOpenResultRegistry).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'История ПСТО и ТВМТ' })).not.toBeInTheDocument()
  })

  it('uses one PSTO request and result command for every cycle', () => {
    renderPstoActions()

    fireEvent.click(screen.getByRole('button', { name: 'Заявка' }))
    expect(screen.queryByRole('button', { name: 'Повторная заявка' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Результат' }))
    expect(screen.queryByRole('button', { name: 'Результат повторной ПСТО' })).not.toBeInTheDocument()
  })

  it('requests workflow context while a menu is open and releases it after an action', () => {
    const onWorkflowMenuOpenChange = vi.fn()
    const onAddTvmtResult = vi.fn()
    render(
      <HeatTreatmentHeaderActions
        onOpenLineProgram={vi.fn()}
        onCreateRequest={vi.fn()}
        createRequestDisabled={false}
        onEditSelectedRequest={vi.fn()}
        editSelectedRequestDisabled={false}
        onOpenRequestRegistry={vi.fn()}
        requestPending={false}
        onAddResult={vi.fn()}
        resultDisabled={false}
        onEditSelectedResults={vi.fn()}
        editSelectedResultsDisabled={false}
        onOpenResultRegistry={vi.fn()}
        onCreateTvmtRequest={vi.fn()}
        createTvmtRequestDisabled={false}
        onAddTvmtResult={onAddTvmtResult}
        addTvmtResultDisabled={false}
        tvmtPending={false}
        isShowMenuOpen={false}
        onToggleShowMenu={vi.fn()}
        onOpenCurrentReport={vi.fn()}
        onOpenWaitingRequestReport={vi.fn()}
        onOpenResultsReport={vi.fn()}
        onWorkflowMenuOpenChange={onWorkflowMenuOpenChange}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'ТВМТ' }))
    expect(onWorkflowMenuOpenChange).toHaveBeenLastCalledWith(true)

    fireEvent.click(screen.getByRole('button', { name: 'Внести результаты ТВМТ' }))
    expect(onAddTvmtResult).toHaveBeenCalledOnce()
    expect(onWorkflowMenuOpenChange).toHaveBeenLastCalledWith(false)
  })
})
