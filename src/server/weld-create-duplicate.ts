import { createHash } from 'node:crypto'
import { normalizeJointChainPart } from '@/lib/joint-chain'
import { isUnofficialJoint } from '@/lib/joint-display'
import { getPstoLineIdentityKey } from '@/lib/psto-line-assignment'
import { PublicRequestError } from '@/lib/public-request-error'
import type { WeldRow } from '@/lib/dispatcher-types'
import type { CreateWeldPayload, DuplicateWeldNotice } from './weld-contracts'

export class DuplicateWeldError extends PublicRequestError {
  constructor(readonly notice: DuplicateWeldNotice) {
    super('На этой линии уже есть официальный стык с таким номером. Чтобы проверить совпадение, откройте журнал в новой вкладке.', 409)
  }
}

/** The create transaction already holds the line membership lock and has read this line for validation. */
export function checkCreateWeldDuplicate(record: CreateWeldPayload, lineRows: readonly WeldRow[], review: CreateWeldPayload['duplicateReview']) {
  const joint = normalizeJointChainPart(record.joint)
  if (!joint || !String(record.line ?? '').trim() || isUnofficialJoint(record)) return

  const ids = lineRows.filter(row => normalizeJointChainPart(row.joint) === joint && !isUnofficialJoint(row)).map(row => row.id)
  if (!ids.length) return
  ids.sort((a, b) => a - b)
  const token = createHash('sha256').update(JSON.stringify([getPstoLineIdentityKey(record), joint, ids])).digest('hex')
  if (typeof review === 'object' && review?.token === token) return
  throw new DuplicateWeldError({ existingId: ids[0], count: ids.length, token })
}
