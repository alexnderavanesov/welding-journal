import { eq, sql } from 'drizzle-orm'
import type { requireDb } from '@/db'
import { dispatcherTaskIndexState as state } from '@/db/schema'
import { parseDispatcherTaskIndexPayload } from '@/lib/dispatcher-task-index-payload'
import type { JointChainContinuation } from '@/lib/dispatcher-types'
import { DISPATCHER_INDEX_STATE_ID } from './dispatcher-task-index-constants'

type Db = Pick<ReturnType<typeof requireDb>, 'select'>
type Projection = {
  version: number
  continuations?: JointChainContinuation[]
  links?: Map<number, JointChainContinuation>
}
let previous: { token: string; projection: Projection; expires: number } | undefined

/** Read the tuple visible in THIS snapshot. An UPDATE (even one preserving both
 * application revisions/timestamps) produces a new xmin/ctid pair. Relation
 * storage and server start distinguish rewrites and server replacements. */
export async function readDispatcherPublication(db: Db, selectedRows?: readonly { id: number }[]) {
  const previousRead = previous && previous.expires > Date.now() ? previous : undefined
  const hint = previousRead && (!selectedRows || previousRead.projection.links || previousRead.projection.continuations) ? previousRead : undefined
  const token = sql<string>`concat_ws('/', current_database(), pg_postmaster_start_time() at time zone 'UTC',
    tableoid, pg_relation_filenode(tableoid), xmin, ctid)`
  const [row] = await db.select({
    token, sourceRevision: state.sourceRevision, computedRevision: state.computedRevision,
    computedAt: state.computedAt, updatedAt: state.updatedAt, fullRebuild: state.fullRebuild, dirtyScopes: state.dirtyScopes,
    payload: hint ? sql<string | null>`case when ${token} = ${hint.token} then null else ${state.repeatedTasks} end` : state.repeatedTasks,
  }).from(state).where(eq(state.id, DISPATCHER_INDEX_STATE_ID)).limit(1)
  if (!row) return undefined

  let projection: Projection
  if (row.payload === null) {
    // Use the hint captured BEFORE executing SQL, independently of parallel readers.
    projection = hint!.projection
  } else {
    const { version, chainContinuations } = parseDispatcherTaskIndexPayload(row.payload)
    projection = { version }
    // Keep at most one bounded projection. Large snapshots still return every
    // requested link and can reuse their version on the next filter request.
    const retainLinks = !chainContinuations.length || row.payload.length <= 8 * 1024 * 1024 && chainContinuations.length <= 40_000
    if (retainLinks) {
      projection.continuations = chainContinuations
    } else if (selectedRows) {
      const ids = new Set(selectedRows.map(row => Number(row.id)))
      projection.continuations = chainContinuations.filter(link => link && ids.has(link.sourceRowId))
    }
    previous = { token: row.token, projection: retainLinks ? projection : { version }, expires: Date.now() + 60_000 }
  }
  const chainContinuations: JointChainContinuation[] = []
  if (selectedRows && projection.continuations) {
    projection.links = new Map()
    for (const link of projection.continuations) if (link) projection.links.set(link.sourceRowId, link)
    delete projection.continuations
  }
  if (selectedRows && projection.links) {
    for (const { id } of selectedRows) {
      const link = projection.links.get(Number(id))
      if (link) chainContinuations.push(structuredClone(link))
    }
  }
  // Do not expose the raw payload or the shared map to callers.
  return { version: projection.version, chainContinuations, sourceRevision: row.sourceRevision,
    computedRevision: row.computedRevision, computedAt: row.computedAt, updatedAt: row.updatedAt,
    fullRebuild: row.fullRebuild, dirtyScopes: row.dirtyScopes }
}
