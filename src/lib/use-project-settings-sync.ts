import { applyRemoteCustomDocumentNames } from '@/lib/custom-document-settings'
import { useEffect, useRef } from 'react'
import { applyRemoteAssignmentWarningSettings } from '@/lib/assignment-warning-settings'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { listAppSettingsSnapshot, saveAppSetting, type AppSettingValue } from '@/server/app-settings'
import { applyRemoteControlProcessSettings } from '@/lib/control-process-settings'
import { applyRemoteDataListSettings } from '@/lib/data-list-settings'
import { applyRemoteDispatcherBackgroundSettings } from '@/lib/dispatcher-background-settings'
import {
  applyRemoteDispatcherReminderSettings,
  applyRemoteDispatcherSettings,
} from '@/lib/dispatcher-settings'
import { applyRemoteOtherSettings } from '@/lib/other-settings'
import { createKeyedTaskQueue } from '@/lib/keyed-task-queue'
import {
  PROJECT_SETTING_KEYS,
  PROJECT_SETTING_REMOTE_PERSIST_EVENT,
  projectSettingAffectsDerivedCalculations,
  projectSettingAffectsDispatcherIndex,
  type ProjectSettingRemotePersistDetail,
  type ProjectSettingKey,
  shouldSyncProjectSettingsRemote,
} from '@/lib/project-settings-remote'
import { applyRemoteRequestConclusionSettings } from '@/lib/request-conclusion-settings'
import { applyRemoteSaveCheckSettings } from '@/lib/save-check-settings'
import { applyRemoteSystemIndexSettings } from '@/lib/system-index-settings'
import {
  DISPATCHER_BACKGROUND_STATUS_QUERY_KEY,
  DISPATCHER_TASK_SNAPSHOT_QUERY_KEY,
  STATISTICS_SERVER_QUERY_KEY,
  WELD_JOINTS_QUERY_KEY,
  invalidateWeldPageQueries,
  WELD_REPORT_CONTEXT_QUERY_KEY,
} from '@/lib/weld-query-utils'

type ProjectSettingSyncEntry = {
  key: ProjectSettingKey
  applyRemote: (value: unknown) => void
}

const PROJECT_SETTING_SYNC_ENTRIES: ProjectSettingSyncEntry[] = [
  { key: PROJECT_SETTING_KEYS.customDocumentNames, applyRemote: applyRemoteCustomDocumentNames },
  { key: PROJECT_SETTING_KEYS.assignmentWarnings, applyRemote: applyRemoteAssignmentWarningSettings },
  {
    key: PROJECT_SETTING_KEYS.controlProcesses,
    applyRemote: applyRemoteControlProcessSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.other,
    applyRemote: applyRemoteOtherSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.saveCheck,
    applyRemote: applyRemoteSaveCheckSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.dispatcher,
    applyRemote: applyRemoteDispatcherSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.dispatcherBackground,
    applyRemote: applyRemoteDispatcherBackgroundSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.dispatcherReminders,
    applyRemote: applyRemoteDispatcherReminderSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.dataList,
    applyRemote: applyRemoteDataListSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.requestConclusion,
    applyRemote: applyRemoteRequestConclusionSettings,
  },
  {
    key: PROJECT_SETTING_KEYS.systemIndex,
    applyRemote: applyRemoteSystemIndexSettings,
  },
]

export function useProjectSettingsSync() {
  const queryClient = useQueryClient()
  const revisionsRef = useRef<Record<string, string>>({})
  const saveQueueRef = useRef(createKeyedTaskQueue<ProjectSettingKey>())
  const settingsQuery = useQuery({
    queryKey: ['app-settings'],
    queryFn: async () => listAppSettingsSnapshot(),
    enabled: shouldSyncProjectSettingsRemote(),
    staleTime: 30_000,
    retry: 1,
  })

  useEffect(() => {
    const snapshot = settingsQuery.data
    if (!snapshot) return
    const settings = snapshot.values
    revisionsRef.current = { ...snapshot.updatedAt }

    for (const entry of PROJECT_SETTING_SYNC_ENTRIES) {
      if (Object.prototype.hasOwnProperty.call(settings, entry.key)) {
        entry.applyRemote(settings[entry.key])
      }
    }
  }, [settingsQuery.data])

  useEffect(() => {
    if (!shouldSyncProjectSettingsRemote()) return undefined

    const persistRemoteSetting = (event: Event) => {
      const { key, value, resolve, reject } = (event as CustomEvent<ProjectSettingRemotePersistDetail>).detail ?? {}
      if (!key) return
      // Each queued payload belongs to the revision visible when its editor submitted it.
      const expectedUpdatedAt = revisionsRef.current[key] ?? null
      void saveQueueRef.current.enqueue(key, async () => {
        try {
          const saved = await saveAppSetting({
            data: {
              key,
              value: value as AppSettingValue,
              expectedUpdatedAt,
            },
          })
          const affectsDerivedCalculations = projectSettingAffectsDerivedCalculations(key)
          const affectsDispatcherIndex = projectSettingAffectsDispatcherIndex(key)
          const affectsDispatcherBackground = key === PROJECT_SETTING_KEYS.dispatcherBackground
          const invalidations: Promise<unknown>[] = []
          if (key === PROJECT_SETTING_KEYS.controlProcesses) {
            invalidations.push(queryClient.invalidateQueries({ queryKey: ['line-program'] }))
          }
          if (affectsDerivedCalculations) {
            invalidations.push(
              queryClient.invalidateQueries({ queryKey: STATISTICS_SERVER_QUERY_KEY }),
              queryClient.invalidateQueries({ queryKey: WELD_JOINTS_QUERY_KEY }),
              queryClient.invalidateQueries({ queryKey: WELD_REPORT_CONTEXT_QUERY_KEY }),
            )
          }
          if (affectsDispatcherIndex || affectsDispatcherBackground) {
            invalidations.push(
              queryClient.invalidateQueries({ queryKey: DISPATCHER_TASK_SNAPSHOT_QUERY_KEY }),
            )
          }
          if (affectsDispatcherBackground) {
            invalidations.push(
              queryClient.invalidateQueries({ queryKey: DISPATCHER_BACKGROUND_STATUS_QUERY_KEY }),
            )
          }
          if (affectsDerivedCalculations || affectsDispatcherIndex || affectsDispatcherBackground) {
            invalidations.push(invalidateWeldPageQueries(queryClient))
          }
          await Promise.all(invalidations)
          if (saved.updatedAt) revisionsRef.current[key] = saved.updatedAt
          resolve?.()
        } catch (error) {
          console.warn('Не удалось сохранить настройку проекта в БД', key, error)
          await queryClient.invalidateQueries({ queryKey: ['app-settings'] })
          reject?.(error)
        }
      })
    }

    window.addEventListener(PROJECT_SETTING_REMOTE_PERSIST_EVENT, persistRemoteSetting)
    return () => window.removeEventListener(PROJECT_SETTING_REMOTE_PERSIST_EVENT, persistRemoteSetting)
  }, [queryClient])
}
