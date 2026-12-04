import { useCallback, useEffect, useState, type SetStateAction } from 'react'
import { createDefaultLnkRequestDraft, type LnkRequestDraftState } from '@/lib/report-draft-state'
import {
  defaultRequestNamingState,
  type RequestNamingState,
} from '@/lib/request-naming-state'

export type LnkRequestComposerMode = 'create' | 'extend'

export function useLnkRequestModalState() {
  const [lnkRequestDraft, setLnkRequestDraft] = useState<LnkRequestDraftState>(() => createDefaultLnkRequestDraft())
  const [lnkRequestNaming, setLnkRequestNaming] = useState<RequestNamingState>(defaultRequestNamingState)
  const [isLnkRequestModalOpen, setIsLnkRequestModalOpen] = useState(false)
  const [isLnkRequestManagerOpen, setIsLnkRequestManagerOpen] = useState(false)
  const [managedLnkRequestName, setManagedLnkRequestName] = useState('')
  const [managedLnkRequestDate, setManagedLnkRequestDate] = useState('')
  const [search, setSearch] = useState({ input: '', query: '' })
  // Opening or restoring a form already knows its filter. Only typing needs a delay.
  const setLnkRequestSearch = useCallback((next: SetStateAction<string>) => {
    setSearch(current => {
      const value = typeof next === 'function' ? next(current.input) : next
      return current.input === value && current.query === value ? current : { input: value, query: value }
    })
  }, [])
  const typeLnkRequestSearch = useCallback((input: string) => {
    setSearch(current => current.input === input ? current : { ...current, input })
  }, [])
  useEffect(() => {
    if (search.input === search.query) return
    const timer = window.setTimeout(() => {
      setSearch(current => current === search ? { ...search, query: search.input } : current)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])
  const [lnkRequestComposerMode, setLnkRequestComposerMode] = useState<LnkRequestComposerMode>('create')
  const [lnkRequestTargetKey, setLnkRequestTargetKey] = useState('')

  return {
    lnkRequestDraft,
    lnkRequestNaming,
    isLnkRequestModalOpen,
    isLnkRequestManagerOpen,
    managedLnkRequestName,
    managedLnkRequestDate,
    lnkRequestSearch: search.input,
    lnkRequestQuery: search.query,
    typeLnkRequestSearch,
    lnkRequestComposerMode,
    lnkRequestTargetKey,
    setLnkRequestDraft,
    setLnkRequestNaming,
    setIsLnkRequestModalOpen,
    setIsLnkRequestManagerOpen,
    setManagedLnkRequestName,
    setManagedLnkRequestDate,
    setLnkRequestSearch,
    setLnkRequestComposerMode,
    setLnkRequestTargetKey,
  }
}
