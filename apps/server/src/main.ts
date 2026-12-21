import { once } from 'node:events'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { startEventWorker, startRateLimitCleanup } from '@wrongform/kernel'
import type { EventWorkerOptions, RateLimiter, WrongformKernel } from '@wrongform/kernel'
import { startHttpListener } from './http/listener.js'
import type { HttpListenerOptions } from './http/listener.js'

type Stop = () => Promise<void>

interface WorkerOptions {
  readonly events: EventWorkerOptions
  readonly reportJobFailure: Parameters<WrongformKernel['jobs']['startWorker']>[0]
  readonly startDraftHistory?: () => Promise<Stop>
  readonly startResponseRetention?: () => Promise<Stop>
  readonly startRespondentRetention?: () => Promise<Stop>
  readonly startUploadStagingCleanup?: () => Promise<Stop>
  readonly startOrphanUploadCleanup?: () => Promise<Stop>
  readonly startExpiredExportCleanup?: () => Promise<Stop>
  readonly startDashboardReports?: () => Promise<Stop>
  readonly startExportSchedules?: () => Promise<Stop>
  readonly startWorkflowClassification?: () => Promise<Stop>
  readonly startNightlyAudit?: () => Promise<Stop>
  readonly startAnalyticsRollup?: () => Promise<Stop>
  readonly startAnalyticsPartitions?: () => Promise<Stop>
  readonly startAnalyticsRetention?: () => Promise<Stop>
  readonly startPartitionMaintenance?: () => Promise<Stop>
  readonly startResponseKeyMaintenance?: () => Promise<Stop>
  readonly startWorkflowDigest?: () => Promise<Stop>
  readonly startWorkflowWork?: () => Promise<Stop>
  readonly startResponseExport?: () => Promise<Stop>
  readonly startDocumentRender?: () => Promise<Stop>
  readonly startDocumentPreview?: () => Promise<Stop>
  readonly startDigitize?: () => Promise<Stop>
  readonly startGoogleSheetsDelivery?: () => Promise<Stop>
  readonly startSubmissionTextAnalysis?: () => Promise<Stop>
  readonly startSubmissionDocumentAnalysis?: () => Promise<Stop>
  readonly startDocumentBatch?: () => Promise<Stop>
  readonly startPrivacyExport?: () => Promise<Stop>
  readonly startPrivacyErasure?: () => Promise<Stop>
  readonly startWebhookDelivery?: () => Promise<Stop>
  readonly rateLimitCleanup?: {
    readonly limiter: Pick<RateLimiter, 'prune'>
    readonly reportFailure: () => void
  }
}

interface ApiListeners {
  readonly http: HttpListenerOptions
  readonly tlsPermission?: Omit<HttpListenerOptions, 'realtime'>
  readonly metrics?: Omit<HttpListenerOptions, 'realtime'>
}

export type ServerOptions = {
  readonly kernel: Pick<WrongformKernel, 'stop'> & { readonly jobs: Pick<WrongformKernel['jobs'], 'startWorker'> }
  readonly closeInfrastructure: Stop
} & (
  | ({ readonly mode: 'api' } & ApiListeners)
  | { readonly mode: 'worker'; readonly worker: WorkerOptions; readonly workerReadinessSocket?: string }
  | ({ readonly mode: 'all'; readonly worker: WorkerOptions } & ApiListeners)
)

export interface RunningServer {
  readonly address: AddressInfo | null
  readonly tlsPermissionAddress?: AddressInfo
  beginDrain?(): void
  stop(): Promise<void>
}

async function listenWorkerReadiness(name: string): Promise<Stop> {
  const listener = createServer(connection => connection.destroy())
  const listening = once(listener, 'listening')
  listener.listen('\0' + name)
  await listening
  return () => new Promise((resolve, reject) => {
    listener.close(error => error ? reject(error) : resolve())
  })
}

export async function startServer(options: ServerOptions, signal?: AbortSignal): Promise<RunningServer> {
  const cleanup: Stop[] = [() => options.closeInfrastructure(), () => options.kernel.stop()]
  let closing: Promise<void> | undefined
  const stop = () => closing ??= (async () => {
    const failures: unknown[] = []
    for (const close of cleanup.reverse()) {
      try { await close() } catch (error) { failures.push(error) }
    }
    if (failures.length) throw new AggregateError(failures, 'Server shutdown failed')
  })()

  try {
    signal?.throwIfAborted()
    if (options.mode !== 'api') {
      await options.kernel.jobs.startWorker(options.worker.reportJobFailure)
      signal?.throwIfAborted()
      const startWorkflowClassification = options.worker.startWorkflowClassification
      if (startWorkflowClassification) cleanup.push(await startWorkflowClassification())
      const startNightlyAudit = options.worker.startNightlyAudit
      if (startNightlyAudit) cleanup.push(await startNightlyAudit())
      const startAnalyticsRollup = options.worker.startAnalyticsRollup
      if (startAnalyticsRollup) cleanup.push(await startAnalyticsRollup())
      const startAnalyticsPartitions = options.worker.startAnalyticsPartitions
      if (startAnalyticsPartitions) cleanup.push(await startAnalyticsPartitions())
      const startAnalyticsRetention = options.worker.startAnalyticsRetention
      if (startAnalyticsRetention) cleanup.push(await startAnalyticsRetention())
      const startPartitionMaintenance = options.worker.startPartitionMaintenance
      if (startPartitionMaintenance) cleanup.push(await startPartitionMaintenance())
      const startResponseKeyMaintenance = options.worker.startResponseKeyMaintenance
      if (startResponseKeyMaintenance) cleanup.push(await startResponseKeyMaintenance())
      const startWorkflowDigest = options.worker.startWorkflowDigest
      if (startWorkflowDigest) cleanup.push(await startWorkflowDigest())
      const startWorkflowWork = options.worker.startWorkflowWork
      if (startWorkflowWork) cleanup.push(await startWorkflowWork())
      const startResponseExport = options.worker.startResponseExport
      if (startResponseExport) cleanup.push(await startResponseExport())
      const startDocumentRender = options.worker.startDocumentRender
      if (startDocumentRender) cleanup.push(await startDocumentRender())
      const startDocumentPreview = options.worker.startDocumentPreview
      if (startDocumentPreview) cleanup.push(await startDocumentPreview())
      const startDigitize = options.worker.startDigitize
      if (startDigitize) cleanup.push(await startDigitize())
      const startSubmissionTextAnalysis = options.worker.startSubmissionTextAnalysis
      if (startSubmissionTextAnalysis) cleanup.push(await startSubmissionTextAnalysis())
      const startSubmissionDocumentAnalysis = options.worker.startSubmissionDocumentAnalysis
      if (startSubmissionDocumentAnalysis) cleanup.push(await startSubmissionDocumentAnalysis())
      const startDocumentBatch = options.worker.startDocumentBatch
      if (startDocumentBatch) cleanup.push(await startDocumentBatch())
      const startPrivacyExport = options.worker.startPrivacyExport
      if (startPrivacyExport) cleanup.push(await startPrivacyExport())
      const startPrivacyErasure = options.worker.startPrivacyErasure
      if (startPrivacyErasure) cleanup.push(await startPrivacyErasure())
      signal?.throwIfAborted()
      const startExportSchedules = options.worker.startExportSchedules
      if (startExportSchedules) cleanup.push(await startExportSchedules())
      if (options.worker.startDashboardReports) cleanup.push(await options.worker.startDashboardReports())
      signal?.throwIfAborted()
      const startExpiredExportCleanup = options.worker.startExpiredExportCleanup
      if (startExpiredExportCleanup) cleanup.push(await startExpiredExportCleanup())
      signal?.throwIfAborted()
      if (options.worker.startGoogleSheetsDelivery) cleanup.push(await options.worker.startGoogleSheetsDelivery())
      cleanup.push(await startEventWorker(options.worker.events))
      signal?.throwIfAborted()
      const policy = options.worker.rateLimitCleanup
      if (policy) cleanup.push(startRateLimitCleanup(policy.limiter, policy.reportFailure))
      const startResponseRetention = options.worker.startResponseRetention
      if (startResponseRetention) cleanup.push(await startResponseRetention())
      const startDraftHistory = options.worker.startDraftHistory
      if (startDraftHistory) cleanup.push(await startDraftHistory())
      signal?.throwIfAborted()
      const startRespondentRetention = options.worker.startRespondentRetention
      if (startRespondentRetention) cleanup.push(await startRespondentRetention())
      signal?.throwIfAborted()
      const startUploadStagingCleanup = options.worker.startUploadStagingCleanup
      if (startUploadStagingCleanup) cleanup.push(await startUploadStagingCleanup())
      signal?.throwIfAborted()
      const startOrphanUploadCleanup = options.worker.startOrphanUploadCleanup
      if (startOrphanUploadCleanup) cleanup.push(await startOrphanUploadCleanup())
      signal?.throwIfAborted()
      const startWebhookDelivery = options.worker.startWebhookDelivery
      if (startWebhookDelivery) cleanup.push(await startWebhookDelivery())
      signal?.throwIfAborted()
    }
    if (options.mode === 'worker') {
      if (options.workerReadinessSocket) cleanup.push(await listenWorkerReadiness(options.workerReadinessSocket))
      signal?.throwIfAborted()
      return { address: null, stop }
    }
    const tlsPermission = options.tlsPermission && await startHttpListener(options.tlsPermission)
    if (tlsPermission) cleanup.push(tlsPermission.stop)
    signal?.throwIfAborted()
    const metrics = options.metrics && await startHttpListener(options.metrics)
    if (metrics) cleanup.push(metrics.stop)
    signal?.throwIfAborted()
    const listener = await startHttpListener(options.http)
    cleanup.push(listener.stop)
    signal?.throwIfAborted()
    return {
      address: listener.address, stop, ...(tlsPermission && { tlsPermissionAddress: tlsPermission.address }),
      beginDrain() {
        listener.beginDrain()
        tlsPermission?.beginDrain()
        metrics?.beginDrain()
      },
    }
  } catch (error) {
    try { await stop() } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Server startup and cleanup failed', { cause: cleanupError })
    }
    throw error
  }
}

export async function runServerProcess(start: (signal: AbortSignal) => Promise<RunningServer>,
  onReady?: (server: RunningServer) => void): Promise<void> {
  const controller = new AbortController()
  const { signal } = controller
  const shutdown = () => controller.abort()
  let server: RunningServer | undefined
  let draining = false
  const beginDrain = () => {
    draining = true
    server?.beginDrain?.()
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
  process.on('SIGUSR2', beginDrain)
  try {
    server = await start(signal)
    try {
      if (draining) server.beginDrain?.()
      if (!signal.aborted) onReady?.(server)
      if (!signal.aborted) await once(signal, 'abort')
    } finally {
      await server.stop()
    }
  } catch (error) {
    if (!signal.aborted || error !== signal.reason) throw error
  } finally {
    process.off('SIGINT', shutdown)
    process.off('SIGTERM', shutdown)
    process.off('SIGUSR2', beginDrain)
  }
}

export function runServer(options: ServerOptions): Promise<void> {
  return runServerProcess(signal => startServer(options, signal))
}
