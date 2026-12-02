import { useQuery } from '@tanstack/react-query'
import { loadSystemDocumentDateContext } from './system-document-storage'
import { getSystemDocumentId, getSystemDocumentLookupReference, type SystemDocumentDateContext,
  type SystemDocumentReference, type SystemDocumentSourcePosition } from './system-document-types'

export function effectiveDocumentReference(reference: SystemDocumentReference) {
  const lookup = getSystemDocumentLookupReference(reference)
  return lookup.sourceKind ? { ...lookup, documentId: undefined } : lookup
}

export function documentContextKey(reference: SystemDocumentReference) {
  const effective = effectiveDocumentReference(reference)
  // IDs survive a rename/date change, whereas the cached rows describe one identity.
  return ['system-document-date-context', JSON.stringify([
    getSystemDocumentId(effective), getSystemDocumentId({ ...effective, documentId: undefined }),
  ])] as const
}

/** Saved rows and the compact context reader can return different projections and orders. */
export function sameDocumentMembers(before: SystemDocumentDateContext, after: SystemDocumentDateContext) {
  if (before === after) return true
  if (before.rows.length !== after.rows.length || before.sourcePositions.length !== after.sourcePositions.length) return false
  const versions = new Map(before.rows.map(row => [row.id, row.rowVersion]))
  for (const row of after.rows) {
    if (!row.rowVersion || versions.get(row.id) !== row.rowVersion) return false
    versions.delete(row.id)
  }
  if (before.sourcePositions === after.sourcePositions) return true
  const positionKey = (p: SystemDocumentSourcePosition) =>
    JSON.stringify([p.kind, p.weldJointId, p.relationId, p.sequence, p.methodCode])
  const positions = new Set(before.sourcePositions.map(positionKey))
  return after.sourcePositions.every(position => positions.delete(positionKey(position)))
}

export function useSystemDocumentContext(reference: SystemDocumentReference) {
  return useQuery({
    queryKey: documentContextKey(reference),
    queryFn: () => loadSystemDocumentDateContext(effectiveDocumentReference(reference)),
    staleTime: Infinity, gcTime: 0, retry: false,
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  })
}
