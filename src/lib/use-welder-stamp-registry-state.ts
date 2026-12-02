import { deepEqual } from '@tanstack/react-router'
import { useMemo, useState, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  loadWelderStampRegistrySnapshot,
  saveWelderStampRecords,
  saveWelderStampSuspensionRecords,
  type WelderStampRegistrySnapshot,
} from '@/server/welder-stamps'
import { useConfirmAction } from '@/lib/confirm-action-context'
import { DISPATCHER_ACCEPTED_WARNINGS_QUERY_KEY } from '@/lib/dispatcher-accepted-warning-query'
import { useSaveCheckSettings } from '@/lib/save-check-settings'
import type { WeldInput } from '@/lib/weld-fields'
import { createEmptyWelderStampFilters, filterWelderStampRecords } from '@/lib/welder-stamp-filters'
import { buildWeldFormStampSelectOptions } from '@/lib/welder-stamp-compatibility'
import {
  createEmptyWelderStampDraft,
  normalizeWelderStampRecordsForRegistry,
  normalizeNaksStamp,
  prepareWelderStampSave,
  removeWelderStampRecord,
  setWelderStampRecordArchived,
} from '@/lib/welder-stamp-registry'
import {
  createEmptyWelderStampSuspensionDraft,
  prepareWelderStampSuspensionSave,
  removeWelderStampSuspensionRecord,
} from '@/lib/welder-stamp-suspensions'
import type { WelderStampFilters, WelderStampRecord, WelderStampSuspensionRecord } from '@/lib/welder-stamp-types'
import {
  DISPATCHER_TASK_SNAPSHOT_QUERY_KEY,
  STATISTICS_SERVER_QUERY_KEY,
  invalidateWeldPageQueries,
} from '@/lib/weld-query-utils'

type WelderStampRegistryStateInput = {
  enabled?: boolean
  setMessage: (message: string | null) => void
}

const WELDER_STAMP_REGISTRY_QUERY_KEY = ['welder-stamp-registry'] as const

export function useWelderStampRegistryState({ enabled = true, setMessage }: WelderStampRegistryStateInput) {
  const queryClient = useQueryClient()
  const confirmAction = useConfirmAction()
  const saveCheckSettings = useSaveCheckSettings()
  const [{ stamps: welderStamps, suspensions: welderStampSuspensions, revision }, setRegistry] =
    useState<WelderStampRegistrySnapshot>({ stamps: [], suspensions: [], revision: '' })
  const [welderStampDraft, setWelderStampDraft] = useState<WelderStampRecord>(() => createEmptyWelderStampDraft())
  const [stampDraftSource, setStampDraftSource] = useState<{ record?: WelderStampRecord; relatedNaks?: WelderStampRecord } | null>(null)
  const editingWelderStampId = stampDraftSource?.record?.id ?? null
  const [welderStampSearch, setWelderStampSearch] = useState('')
  const [welderStampFilters, setWelderStampFilters] = useState<WelderStampFilters>(() => createEmptyWelderStampFilters())
  const [originalSuspension, setOriginalSuspension] = useState<WelderStampSuspensionRecord | null>(null)
  const [welderStampSuspensionDraft, setWelderStampSuspensionDraft] = useState<WelderStampSuspensionRecord>(() =>
    createEmptyWelderStampSuspensionDraft(),
  )
  const registrySavePendingRef = useRef(false)
  const attemptedCreateIds = useRef<{ stamp?: number; suspension?: number }>({})
  const restoredRegistryRef = useRef<{ error: unknown; snapshot: WelderStampRegistrySnapshot } | null>(null)

  const applyRegistrySnapshot = (snapshot: WelderStampRegistrySnapshot) => {
    setRegistry({ ...snapshot, stamps: normalizeWelderStampRecordsForRegistry(snapshot.stamps) })
    queryClient.setQueryData(WELDER_STAMP_REGISTRY_QUERY_KEY, snapshot)
  }

  const restoreCurrentRegistrySnapshot = async (error: unknown) => {
    restoredRegistryRef.current = null
    setMessage((error as Error).message)
    const accept = (snapshot: WelderStampRegistrySnapshot) => {
      applyRegistrySnapshot(snapshot)
      restoredRegistryRef.current = { error, snapshot }
    }
    try {
      accept(await loadWelderStampRegistrySnapshot())
    } catch {
      await queryClient.invalidateQueries({ queryKey: WELDER_STAMP_REGISTRY_QUERY_KEY, refetchType: 'none' })
      try {
        accept(await queryClient.fetchQuery({ queryKey: WELDER_STAMP_REGISTRY_QUERY_KEY,
          queryFn: () => loadWelderStampRegistrySnapshot(), staleTime: 30_000, retry: false }))
      } catch { /* Keep the invalidated registry and the unsaved draft. */ }
    }
  }

  const welderStampRegistryQuery = useQuery({
    queryKey: WELDER_STAMP_REGISTRY_QUERY_KEY,
    queryFn: async () => loadWelderStampRegistrySnapshot(),
    enabled,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })

  const welderStampsMutation = useMutation({
    mutationFn: ({ records, expectedRevision }: { records: WelderStampRecord[]; expectedRevision: string }) =>
      saveWelderStampRecords({ data: { records, expectedRevision: requireLoadedRegistryRevision(expectedRevision) } }),
    onSuccess: async (snapshot) => {
      applyRegistrySnapshot(snapshot)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: DISPATCHER_ACCEPTED_WARNINGS_QUERY_KEY, refetchType: 'none' }),
        queryClient.invalidateQueries({ queryKey: DISPATCHER_TASK_SNAPSHOT_QUERY_KEY }),
        invalidateWeldPageQueries(queryClient),
        queryClient.invalidateQueries({ queryKey: STATISTICS_SERVER_QUERY_KEY }),
      ])
    },
    onError: restoreCurrentRegistrySnapshot,
  })

  const welderStampSuspensionsMutation = useMutation({
    mutationFn: ({ records, expectedRevision }: { records: WelderStampSuspensionRecord[]; expectedRevision: string }) =>
      saveWelderStampSuspensionRecords({ data: { records, expectedRevision: requireLoadedRegistryRevision(expectedRevision) } }),
    onSuccess: async (snapshot) => {
      applyRegistrySnapshot(snapshot)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: DISPATCHER_TASK_SNAPSHOT_QUERY_KEY }),
        invalidateWeldPageQueries(queryClient),
      ])
    },
    onError: restoreCurrentRegistrySnapshot,
  })

  useEffect(() => {
    if (welderStampRegistryQuery.data) {
      applyRegistrySnapshot(welderStampRegistryQuery.data)
    }
  }, [welderStampRegistryQuery.data])

  const weldFormStampSelectOptions = useMemo(
    () =>
      buildWeldFormStampSelectOptions(welderStamps, undefined, welderStampSuspensions, {
        saveCheckSettings,
      }),
    [saveCheckSettings, welderStampSuspensions, welderStamps],
  )
  const getWeldFormStampSelectOptions = useMemo(
    () => (draft: WeldInput) =>
      buildWeldFormStampSelectOptions(welderStamps, draft, welderStampSuspensions, {
        saveCheckSettings,
      }),
    [saveCheckSettings, welderStampSuspensions, welderStamps],
  )
  const filteredWelderStamps = useMemo(
    () => filterWelderStampRecords(welderStamps, welderStampSearch, welderStampFilters),
    [welderStampFilters, welderStampSearch, welderStamps],
  )
  const activeWelderStamps = useMemo(() => filteredWelderStamps.filter((record) => !record.archived), [filteredWelderStamps])
  const archivedWelderStamps = useMemo(() => filteredWelderStamps.filter((record) => record.archived), [filteredWelderStamps])

  function updateWelderStampDraft<K extends keyof WelderStampRecord>(field: K, value: WelderStampRecord[K]) {
    if (field === 'naksStamp') {
      const naksStamp = normalizeNaksStamp(String(value ?? ''))
      if (naksStamp !== welderStampDraft.naksStamp) {
        const relatedNaks = welderStamps.find(record => record.naksStamp === naksStamp)
        setStampDraftSource(current => ({ ...current, relatedNaks }))
      }
      setWelderStampDraft(current => ({ ...current, naksStamp }))
    } else {
      setWelderStampDraft(current => ({ ...current, [field]: value }))
    }
  }

  function resetWelderStampForm() {
    delete attemptedCreateIds.current.stamp
    setWelderStampDraft(createEmptyWelderStampDraft())
    setStampDraftSource(null)
  }

  async function commitRegistryAction(save: () => Promise<unknown>, message: string,
    wasSaved?: (snapshot: WelderStampRegistrySnapshot) => boolean) {
    if (registrySavePendingRef.current) return false
    registrySavePendingRef.current = true
    try {
      await save()
      setMessage(message)
      return true
    } catch (error) {
      // Reconcile only the fresh read started by this failed request.
      const restored = restoredRegistryRef.current
      if (restored && restored.error === error && wasSaved?.(restored.snapshot)) {
        setMessage(`${message} — это подтверждено повторной проверкой.`)
        return true
      }
      return false
    } finally {
      registrySavePendingRef.current = false
    }
  }

  async function saveWelderStampRecord() {
    if (registrySavePendingRef.current) return false
    const originalStamp = stampDraftSource?.record
    if (attemptedCreateIds.current.stamp && welderStamps.some(record => record.id === attemptedCreateIds.current.stamp)) {
      setMessage('После предыдущей попытки в реестре появилась карточка. Проверьте её перед повторным добавлением.')
      return false
    }
    if (originalStamp && !deepEqual(originalStamp, welderStamps.find(record => record.id === originalStamp.id))) {
      setMessage('Карточка клейма изменилась или удалена. Закройте форму и откройте актуальную карточку.')
      return false
    }
    // Creating or renaming a card may synchronize another card with the same NAKS stamp.
    const naksStamp = normalizeNaksStamp(welderStampDraft.naksStamp)
    if (naksStamp && naksStamp !== originalStamp?.naksStamp &&
      !deepEqual(stampDraftSource?.relatedNaks, welderStamps.find(record => record.naksStamp === naksStamp))) {
      setMessage('Данные выбранного клейма НАКС изменились. Закройте форму и проверьте актуальную карточку.')
      return false
    }
    const preparedSave = prepareWelderStampSave(welderStamps, welderStampDraft, editingWelderStampId)
    if (!preparedSave.ok) {
      setMessage(preparedSave.message)
      return false
    }

    const newCard = editingWelderStampId === null ? preparedSave.nextRecords[0] : undefined
    if (newCard) attemptedCreateIds.current.stamp = newCard.id
    const saved = await commitRegistryAction(
      () => welderStampsMutation.mutateAsync({ records: preparedSave.nextRecords, expectedRevision: revision }),
      preparedSave.message,
      newCard ? snapshot => deepEqual(snapshot.stamps.find(record => record.id === newCard.id), newCard) : undefined,
    )
    if (saved) resetWelderStampForm()
    return saved
  }

  function editWelderStampRecord(record: WelderStampRecord) {
    delete attemptedCreateIds.current.stamp
    setWelderStampDraft(record)
    setStampDraftSource({ record })
  }

  async function archiveWelderStampRecord(id: number) {
    const saved = await commitRegistryAction(() => welderStampsMutation.mutateAsync({
      records: setWelderStampRecordArchived(welderStamps, id, true), expectedRevision: revision,
    }), 'Клеймо добавлено в архив')
    if (saved && editingWelderStampId === id) resetWelderStampForm()
  }

  function restoreWelderStampRecord(id: number) {
    return commitRegistryAction(() => welderStampsMutation.mutateAsync({
      records: setWelderStampRecordArchived(welderStamps, id, false), expectedRevision: revision,
    }), 'Клеймо возвращено в общий список')
  }

  function setWelderStampPermitArchived(recordId: number, permitKind: 'naks' | 'dls', permitId: string, archived: boolean) {
    const nextRecords = welderStamps.map((record) => {
      if (record.id !== recordId) return record
      if (permitKind === 'naks') {
        return {
          ...record,
          naksPermits: record.naksPermits.map((permit) => (permit.id === permitId ? { ...permit, archived } : permit)),
        }
      }
      return {
        ...record,
        dlsPermits: record.dlsPermits.map((permit) => (permit.id === permitId ? { ...permit, archived } : permit)),
      }
    })

    return commitRegistryAction(
      () => welderStampsMutation.mutateAsync({ records: nextRecords, expectedRevision: revision }),
      archived ? 'Допуск добавлен в архив' : 'Допуск возвращен из архива',
    )
  }

  async function deleteWelderStampRecord(id: number) {
    const record = welderStamps.find((candidate) => candidate.id === id)
    const stampName = record?.naksStamp || record?.internalStamp || 'Запись клейма'
    const confirmed = await confirmAction({
      title: 'Удалить клеймо',
      itemName: stampName,
      description: 'Удалить можно только карточку, обозначения которой еще не используются в стыках.',
      warning: 'Для использованного клейма выберите архив: так история сварки и допуска останется связанной.',
    })
    if (!confirmed) return
    const saved = await commitRegistryAction(() => welderStampsMutation.mutateAsync({
      records: removeWelderStampRecord(welderStamps, id), expectedRevision: revision,
    }), 'Клеймо удалено')
    if (saved && editingWelderStampId === id) resetWelderStampForm()
  }

  function updateWelderStampSuspensionDraft(field: keyof WelderStampSuspensionRecord, value: string) {
    setWelderStampSuspensionDraft((current) => ({ ...current, [field]: field === 'naksStamp' ? normalizeNaksStamp(value) : value }))
  }

  function resetWelderStampSuspensionForm() {
    delete attemptedCreateIds.current.suspension
    setWelderStampSuspensionDraft(createEmptyWelderStampSuspensionDraft())
    setOriginalSuspension(null)
  }

  async function saveWelderStampSuspensionRecord() {
    if (registrySavePendingRef.current) return false
    if (attemptedCreateIds.current.suspension && welderStampSuspensions.some(record => record.id === attemptedCreateIds.current.suspension)) {
      setMessage('После предыдущей попытки в реестре появилась запись отстранения. Проверьте её перед повторным добавлением.')
      return false
    }
    if (originalSuspension && !deepEqual(originalSuspension, welderStampSuspensions.find(record => record.id === originalSuspension.id))) {
      setMessage('Запись отстранения изменилась или удалена. Закройте форму и откройте актуальную запись.')
      return false
    }
    const preparedSave = prepareWelderStampSuspensionSave(welderStampSuspensions, welderStampSuspensionDraft)
    if (!preparedSave.ok) {
      setMessage(preparedSave.message)
      return false
    }

    const submitted = preparedSave.nextRecords.find(record => record.id === welderStampSuspensionDraft.id) ?? preparedSave.nextRecords[0]
    if (!originalSuspension) attemptedCreateIds.current.suspension = submitted.id
    const saved = await commitRegistryAction(
      () => welderStampSuspensionsMutation.mutateAsync({ records: preparedSave.nextRecords, expectedRevision: revision }),
      preparedSave.message,
      snapshot => deepEqual(snapshot.suspensions.find(record => record.id === submitted.id), submitted),
    )
    if (saved) resetWelderStampSuspensionForm()
    return saved
  }

  function editWelderStampSuspensionRecord(record: WelderStampSuspensionRecord) {
    delete attemptedCreateIds.current.suspension
    setWelderStampSuspensionDraft(record)
    setOriginalSuspension(record.id > 0 ? record : null)
  }

  async function deleteWelderStampSuspensionRecord(id: number) {
    const record = welderStampSuspensions.find((candidate) => candidate.id === id)
    const confirmed = await confirmAction({
      title: 'Удалить запись отстранения',
      itemName: record ? `${record.naksStamp} · ${record.suspendedFrom || '-'}` : 'Запись отстранения',
      description: 'Запись будет удалена из истории отстранений.',
      warning: 'Это действие нельзя отменить.',
    })
    if (!confirmed) return
    await commitRegistryAction(() => welderStampSuspensionsMutation.mutateAsync({
      records: removeWelderStampSuspensionRecord(welderStampSuspensions, id), expectedRevision: revision,
    }), 'Запись отстранения удалена')
  }

  return {
    welderStamps,
    welderStampSuspensions,
    welderStampDraft,
    welderStampSuspensionDraft,
    welderStampSearch,
    welderStampFilters,
    editingWelderStampId,
    filteredWelderStamps,
    activeWelderStamps,
    archivedWelderStamps,
    weldFormStampSelectOptions,
    getWeldFormStampSelectOptions,
    setWelderStampSearch,
    setWelderStampFilters,
    updateWelderStampDraft,
    resetWelderStampForm,
    saveWelderStampRecord,
    editWelderStampRecord,
    archiveWelderStampRecord,
    restoreWelderStampRecord,
    setWelderStampPermitArchived,
    deleteWelderStampRecord,
    updateWelderStampSuspensionDraft,
    resetWelderStampSuspensionForm,
    saveWelderStampSuspensionRecord,
    editWelderStampSuspensionRecord,
    deleteWelderStampSuspensionRecord,
  }
}

function requireLoadedRegistryRevision(value: string) {
  const revision = value.trim()
  if (!revision) {
    throw new Error('Справочник клейм еще загружается. Дождитесь завершения загрузки и повторите действие.')
  }
  return revision
}
