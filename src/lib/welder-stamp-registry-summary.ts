import { getTodayIsoDate } from '@/lib/date-format'
import { getWelderStampNaksPermits } from '@/lib/welder-stamp-permits'
import { normalizeNaksStamp, validateWelderStampRecord } from '@/lib/welder-stamp-registry'
import { getSuspendedStampsOnDate } from '@/lib/welder-stamp-suspensions'
import type { WelderStampRecord, WelderStampSuspensionRecord } from '@/lib/welder-stamp-types'

export type WelderStampRegistryStatus =
  | 'all'
  | 'active'
  | 'soon'
  | 'expired'
  | 'archived'
  | 'suspended'
  | 'incomplete'

type WelderStampRegistryContext = {
  suspensions: readonly WelderStampSuspensionRecord[]
  today?: string
}

function getPermitStatus(record: WelderStampRecord, today: string) {
  const validToDates = getWelderStampNaksPermits(record)
    .map((permit) => permit.validTo)
    .filter(Boolean)
    .sort()
  const nearest = validToDates[0]
  if (!nearest) return 'active' as const
  if (nearest < today) return 'expired' as const

  const daysLeft = Math.ceil(
    (new Date(`${nearest}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86_400_000,
  )
  return daysLeft <= 30 ? 'soon' as const : 'active' as const
}

export function groupWelderStampRecordsByStatus(records: WelderStampRecord[], context: WelderStampRegistryContext) {
  const today = context.today ?? getTodayIsoDate()
  const suspendedStamps = getSuspendedStampsOnDate(context.suspensions, today)
  const groups: Record<WelderStampRegistryStatus, WelderStampRecord[]> = {
    all: records, active: [], soon: [], expired: [], archived: [], suspended: [], incomplete: [],
  }
  for (const record of records) {
    if (record.archived) {
      groups.archived.push(record)
      continue
    }
    const incomplete = Boolean(validateWelderStampRecord(record))
    const suspended = suspendedStamps.has(normalizeNaksStamp(String(record.naksStamp ?? '')))
    if (incomplete) groups.incomplete.push(record)
    if (suspended) groups.suspended.push(record)
    if (!incomplete && !suspended) groups[getPermitStatus(record, today)].push(record)
  }
  return groups
}
