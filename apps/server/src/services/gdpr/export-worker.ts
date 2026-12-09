import { stableJobId } from '@wrongform/kernel'
import type { EventConsumers, PluginJobQueue, WorkerJobQueue } from '@wrongform/kernel'
import { startArchiveJobWorker } from '../exports/response-worker.js'
import { privacyExportPayload } from './export-job.js'
import type { createPrivacyExportJob } from './export-job.js'

const write = 'core.gdpr.export'
const failed = 'core.gdpr.fail'

export function registerPrivacyExportRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  consumers.registerCore('core.gdpr.export_requested', 'request-privacy-export', async ({ tenantId, subject }, { signal, jobQueue = queue }) => {
    if (!tenantId || subject.type !== 'gdpr_request') return
    const data = privacyExportPayload.parse({ tenantId, requestId: subject.id })
    signal.throwIfAborted()
    await jobQueue.send(write, data, { id: stableJobId('privacy-export', tenantId, data.requestId), singletonKey: data.requestId,
      deadLetter: failed, expireInSeconds: 3_600, retryLimit: 2, retryDelay: 15, heartbeatSeconds: 60 })
  })
}

export function startPrivacyExportWorker(queue: WorkerJobQueue, job: ReturnType<typeof createPrivacyExportJob>,
  report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write, failed }, job, report)
}
