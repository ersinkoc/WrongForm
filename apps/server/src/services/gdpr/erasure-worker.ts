import { stableJobId } from '@wrongform/kernel'
import type { EventConsumers, PluginJobQueue, WorkerJobQueue } from '@wrongform/kernel'
import { startArchiveJobWorker } from '../exports/response-worker.js'
import { privacyErasurePayload } from './erasure-job.js'
import type { createPrivacyErasureJob } from './erasure-job.js'

const write = 'core.gdpr.erase'
const failed = 'core.gdpr.eraseFailed'

export function registerPrivacyErasureRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  consumers.registerCore('core.gdpr.erase_requested', 'request-privacy-erasure', async ({ id, tenantId, subject }, { signal, jobQueue = queue }) => {
    if (!tenantId || subject.type !== 'gdpr_request') return
    const data = privacyErasurePayload.parse({ tenantId, requestId: subject.id, eventId: id })
    signal.throwIfAborted()
    await jobQueue.send(write, data, { id: stableJobId('privacy-erasure', tenantId, data.requestId, id), singletonKey: id,
      deadLetter: failed, expireInSeconds: 3_600, retryLimit: 2, retryDelay: 15, heartbeatSeconds: 60 })
  })
}

export function startPrivacyErasureWorker(queue: WorkerJobQueue, job: ReturnType<typeof createPrivacyErasureJob>,
  report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write, failed }, job, report)
}
