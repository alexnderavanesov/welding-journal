import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WeldReportGrid } from './weld-report-grid'
import type { AgGridWeldReport } from '@/lib/weld-report-grid-profile'

vi.mock('ag-grid-react', async importOriginal => ({
  ...await importOriginal<typeof import('ag-grid-react')>(),
  AgGridReact: () => null,
}))
vi.mock('@/server/work-closures-api', () => ({ readWorkClosureSummary: async () => [] }))

afterEach(() => { cleanup(); history.replaceState(null, '', '/') })

function visit(href: string) {
  act(() => {
    history.replaceState(null, '', href)
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
}

function mount(report: AgGridWeldReport) {
  const summary = vi.fn(() => null)
  render(<QueryClientProvider client={new QueryClient()}>
    <WeldReportGrid report={report} rows={[]} columnFilters={{}} onColumnFiltersChange={vi.fn()} renderSummary={summary}
      journalServer={{ identity: report, columnFilters: {}, sort: null, load: vi.fn(), rowsChanged: vi.fn() }} />
  </QueryClientProvider>)
  summary.mockClear()
  return summary
}

it.each([['heatTreatment', '/psto', 'program'], ['lnk', '/lnk', 'requests']] as const)(
  '%s ignores workflow panel changes and renders when the personal view changes', (report, path, panel) => {
    visit(path)
    const summary = mount(report)
    visit(path + '?panel=' + panel)
    expect(summary).not.toHaveBeenCalled()
    visit(path + '?panel=' + panel + '&view=personal')
    expect(summary).toHaveBeenCalled()
  },
)

it('opens the journal closure summary and follows its dimension', async () => {
  visit('/journal')
  mount('weldingJournal')
  visit('/journal?panel=work-closures')
  expect(await screen.findByRole('dialog', { name: 'Сводка по видам работ' })).toBeVisible()
  visit('/journal?panel=work-closures&dimension=rateCode')
  expect(await screen.findByRole('dialog', { name: 'Сводка по кодам работ' })).toBeVisible()
})
