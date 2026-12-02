import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'
import { applyRemoteOtherSettings, DEFAULT_OTHER_SETTINGS, loadOtherSettings, saveOtherSettingsAndWait } from './other-settings'
import { PROJECT_SETTING_KEYS } from './project-settings-remote'
import { useProjectSettingsSync } from './use-project-settings-sync'

const server = vi.hoisted(() => ({ listAppSettingsSnapshot: vi.fn(), saveAppSetting: vi.fn() }))
vi.mock('@/server/app-settings', () => server)
vi.mock('@/lib/project-settings-remote', async importOriginal => {
  const actual = await importOriginal<typeof import('./project-settings-remote')>()
  return { ...actual, shouldSyncProjectSettingsRemote: () => true,
    persistProjectSettingToRemoteAndWait: (key: string, value: unknown) => new Promise<void>((resolve, reject) => {
      window.dispatchEvent(new CustomEvent(actual.PROJECT_SETTING_REMOTE_PERSIST_EVENT, { detail: { key, value, resolve, reject } }))
    }),
  }
})

it('pins each shared settings submission to the source version and applies values locally only after acceptance', async () => {
  const key = PROJECT_SETTING_KEYS.other
  applyRemoteOtherSettings(DEFAULT_OTHER_SETTINGS)
  const initial = { ...DEFAULT_OTHER_SETTINGS, wdiCalculationMode: 'formula' as const }
  const first = { ...initial, wdiCalculationMode: 'manual' as const }
  const second = { ...initial, wdiCalculationMode: 'table' as const }
  server.listAppSettingsSnapshot.mockResolvedValueOnce({ values: { [key]: initial }, updatedAt: { [key]: 'initial' } })
    .mockResolvedValue({ values: { [key]: first }, updatedAt: { [key]: 'saved' } })
  let accept!: () => void
  server.saveAppSetting.mockImplementationOnce(() => new Promise(resolve => { accept = () => resolve({ updatedAt: 'saved' }) }))
    .mockImplementationOnce(async ({ data }) => {
      if (data.expectedUpdatedAt !== 'saved') throw new Error('Настройки изменились')
      return { updatedAt: 'overwritten' }
    })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
  const { unmount } = renderHook(useProjectSettingsSync, { wrapper })
  try {
    await waitFor(() => expect(loadOtherSettings().wdiCalculationMode).toBe('formula'))
    let firstSave!: Promise<void>, secondSave!: Promise<void>
    act(() => {
      firstSave = saveOtherSettingsAndWait(first)
      secondSave = saveOtherSettingsAndWait(second)
    })
    await waitFor(() => expect(server.saveAppSetting).toHaveBeenCalledOnce())
    expect(server.saveAppSetting.mock.calls[0][0].data.expectedUpdatedAt).toBe('initial')
    expect(loadOtherSettings().wdiCalculationMode).toBe('formula')
    await act(async () => {
      accept()
      await firstSave
      await expect(secondSave).rejects.toThrow('Настройки изменились')
    })
    expect(server.saveAppSetting.mock.calls[1][0].data.expectedUpdatedAt).toBe('initial')
    expect(loadOtherSettings().wdiCalculationMode).toBe('manual')
  } finally { unmount(); client.clear(); warn.mockRestore(); applyRemoteOtherSettings(DEFAULT_OTHER_SETTINGS) }
})
