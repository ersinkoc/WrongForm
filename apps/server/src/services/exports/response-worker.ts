import { stableJobId } from '@wrongform/kernel'
import type { EventConsumers, PluginJobQueue, WorkerJobQueue } from '@wrongform/kernel'
import { exportJobPayload } from './export-query.js'
import type { createResponseExportJob } from './response-job.js'

const writeQueue = 'core.exports.write'
const failedQueue = 'core.exports.fail'
type Queue = Pick<PluginJobQueue, 'send'> & WorkerJobQueue

export function registerResponseExportRequests(consumers: EventConsumers, queue: Pick<Queue, 'send'>) {
  consumers.registerCore('core.export_requested', 'request-export', async ({ tenantId, subject }, { signal, jobQueue = queue }) => {
    if (!tenantId || subject.type !== 'export') return
    const data = exportJobPayload.parse({ tenantId, exportId: subject.id })
    signal.throwIfAborted()
    await jobQueue.send(writeQueue, data, {
      id: stableJobId('response-export', data.tenantId, data.exportId), singletonKey: data.exportId, deadLetter: failedQueue,
      expireInSeconds: 3_600, retryLimit: 2, retryDelay: 15, heartbeatSeconds: 60,
    })
  })
}

export function startResponseExportWorker(queue: WorkerJobQueue, job: ReturnType<typeof createResponseExportJob>,
  report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write: writeQueue, failed: failedQueue }, job, report)
}

export async function startArchiveJobWorker(queue: WorkerJobQueue, names: { readonly write: string; readonly failed: string },
  job: { readonly handle: (data: unknown, signal: AbortSignal) => Promise<void>; readonly markExhausted: (data: unknown) => Promise<void> },
  report: (stage: 'write' | 'fail') => void) {
  await queue.ensureQueue(names.failed)
  await queue.ensureQueue(names.write)
  const shutdown = new AbortController()
  const stopFailed = await queue.work(names.failed, async ({ data, signal }) => {
    try {
      signal.throwIfAborted()
      await job.markExhausted(data)
    } catch {
      report('fail')
      throw new Error('Queued job failure update did not finish')
    }
  })
  try {
    const stopWrite = await queue.work(names.write, async ({ data, signal }) => {
      const active = AbortSignal.any([signal, shutdown.signal])
      try { await job.handle(data, active) } catch {
        if (!active.aborted) report('write')
        throw new Error('Queued job execution did not finish')
      }
    })
    return async () => {
      shutdown.abort()
      try { await stopWrite() } finally { await stopFailed() }
    }
  } catch (error) {
    await stopFailed()
    throw error
  }
}
