import { closeSync, openSync, writeSync } from 'node:fs'
import type { CDPSession, Page } from '@playwright/test'
import type { QueryClient } from '@tanstack/react-query'

/** Only aggregates leave the disposable browser. Query data and mutation
 * variables may contain operator input and must not be copied to the report. */
export async function inspectJournalCache(page: Page) {
  return page.evaluate(() => {
    const router = (window as unknown as { __TSR_ROUTER__: { options: { context: { queryClient: QueryClient } } } })
      .__TSR_ROUTER__
    const client = router.options.context.queryClient
    const queries: Record<
      string,
      { entries: number; observed: number; maxGcMs: number | null; hashCharacters: number; dataCharacters: number }
    > = {}
    const approximateCharacters = (value: unknown) => {
      try {
        return JSON.stringify(value)?.length ?? 0
      } catch {
        return 0
      }
    }
    for (const query of client.getQueryCache().getAll()) {
      const name = String(query.queryKey[0])
      const group = (queries[name] ??= { entries: 0, observed: 0, maxGcMs: 0, hashCharacters: 0, dataCharacters: 0 })
      group.entries++
      if (query.getObserversCount()) group.observed++
      group.maxGcMs =
        Number.isFinite(query.gcTime) && group.maxGcMs !== null ? Math.max(group.maxGcMs, query.gcTime) : null
      group.hashCharacters += query.queryHash.length
      group.dataCharacters += approximateCharacters(query.state.data)
    }
    const mutations = client
      .getMutationCache()
      .getAll()
      .map((mutation) => ({
        status: mutation.state.status,
        gcMs: Number.isFinite(mutation.gcTime) ? mutation.gcTime : null,
        dataCharacters: approximateCharacters(mutation.state.data),
        variableCharacters: approximateCharacters(mutation.state.variables),
      }))
    return { queries, mutations }
  })
}

/** Capture only after actions and GC in the synthetic browser. Save the raw
 * snapshot privately and export heap IDs for analysis without exposing values. */
export async function captureJournalHeap(session: CDPSession, file: string) {
  const assets: Record<string, string> = {}
  const parsed = (script: { scriptId: string; url: string }) => {
    const name = script.url.split('/').at(-1)?.split('?')[0]
    if (name && /^[a-zA-Z0-9._-]{1,120}\.m?js$/.test(name)) assets[script.scriptId] = name
  }
  session.on('Debugger.scriptParsed', parsed)
  await session.send('Debugger.enable')
  await session.send('HeapProfiler.enable')
  const fd = openSync(file, 'wx', 0o600)
  const write = ({ chunk }: { chunk: string }) => writeSync(fd, chunk)
  session.on('HeapProfiler.addHeapSnapshotChunk', write)
  try {
    await session.send('HeapProfiler.takeHeapSnapshot', { reportProgress: false })
  } finally {
    session.off('HeapProfiler.addHeapSnapshotChunk', write)
    closeSync(fd)
  }
  const objectGroup = 'scale-journal-heap-identities'
  try {
    // Request handles after the snapshot, then release the whole group. These
    // handles cannot become retainers in the graph being inspected.
    const objects = await session.send('Runtime.evaluate', {
      objectGroup,
      expression: `(()=>{
      const client=self.__TSR_ROUTER__.options.context.queryClient
      const queryCache=client.getQueryCache(),mutationCache=client.getMutationCache()
      const ids={queryClient:client,queryCache,mutationCache}
      mutationCache.getAll().forEach((m,i)=>{ids['mutation:'+i]=m})
      queryCache.getAll().forEach((q,i)=>{ids['query:'+String(q.queryKey[0]).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,80)+':'+i]=q})
      return ids
    })()`,
    })
    if (!objects.result.objectId || objects.exceptionDetails) throw new Error('Cannot locate the browser query caches')
    const { result } = await session.send('Runtime.getProperties', {
      objectId: objects.result.objectId,
      ownProperties: true,
    })
    const properties = result.filter((p) => p.value?.objectId)
    const ids: Record<string, string> = {}
    for (let i = 0; i < properties.length; i += 40) {
      await Promise.all(
        properties.slice(i, i + 40).map(async (p) => {
          const { heapSnapshotObjectId } = await session.send('HeapProfiler.getHeapObjectId', {
            objectId: p.value!.objectId!,
          })
          ids[p.name] = heapSnapshotObjectId
        }),
      )
    }
    return { heapIds: ids, assets }
  } finally {
    await session.send('Runtime.releaseObjectGroup', { objectGroup })
    await session.send('HeapProfiler.disable')
    await session.send('Debugger.disable')
    session.off('Debugger.scriptParsed', parsed)
  }
}

export async function inspectPublishedDispatcher(page: Page) {
  return page.evaluate(() => {
    const router = (window as unknown as { __TSR_ROUTER__: { options: { context: { queryClient: QueryClient } } } })
      .__TSR_ROUTER__
    const data = router.options.context.queryClient.getQueryData<{
      sourceRevision: number
      computedRevision: number
      isFresh: boolean
      repeatedJointTaskCount: number
    }>(['dispatcher-task-snapshot'])
    return data
      ? {
          sourceRevision: data.sourceRevision,
          computedRevision: data.computedRevision,
          isFresh: data.isFresh,
          taskCount: data.repeatedJointTaskCount,
        }
      : null
  })
}
