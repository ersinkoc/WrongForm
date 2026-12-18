import { setTimeout as wait } from 'node:timers/promises'
import { v } from '@oxog/vld'
import { digitizeJobAccepted, digitizeJobId, digitizeJobStatus, WfError } from '@wrongform/kernel'
import type { RateLimitRule, RequestContext, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { jsonBodyRoute, jsonResponse } from '../../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../../http/route.js'
import type { HttpSecurityOptions } from '../../../http/security.js'
import { canQueuePdfWork } from '../../documents/render-jobs.js'
import { privateFileHeaders } from '../../files/private-file-links.js'
import { withFormReadScope, withFormScope } from '../../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../../tenancy/creation-requests.js'
import { digitizeJobInput, enqueueDigitizeJob, readDigitizeJob } from './jobs.js'
import { requireDigitizeWorkspace } from './sources.js'

const collection = '/api/v1/ai/digitize'
const jobPath = `${collection}/{id}` as const
const jobIdParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: digitizeJobId }
const allowedStreamErrors = new Set(['auth.unauthenticated', 'auth.forbidden', 'tenant.suspended', 'tenant.not_found',
  'workspace.not_found', 'ai.not_found', 'documents.not_found', 'conflict.digitize_source_not_clean'])

type Authenticate = NonNullable<HttpSecurityOptions['authenticate']>
type Progress = Omit<Awaited<ReturnType<typeof readDigitizeJob>>, 'result'>

function digitizeRate(namespace: RateLimitRule['namespace'], limit: number) {
  return (_event: unknown, { tenantId, actor }: RequestContext) => tenantId && actor
    ? { namespace, limit, windowMs: 300_000, subject: tenantId + ':' + actor.id } : null
}

function streamProgress(request: Request, first: Progress, refresh: () => Promise<Progress>) {
  const close = new AbortController()
  const signal = AbortSignal.any([request.signal, close.signal, AbortSignal.timeout(25_000)])
  const encoder = new TextEncoder()
  let previous = 0
  let lastFrameAt = performance.now()

  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        signal.throwIfAborted()
        let current = first
        if (previous !== 0) {
          do {
            await wait(1_000, undefined, { signal })
            current = await refresh()
            signal.throwIfAborted()
            if (current.revision === previous && performance.now() - lastFrameAt >= 8_000) {
              lastFrameAt = performance.now()
              controller.enqueue(encoder.encode(': keep-alive\n\n'))
              return
            }
          } while (current.revision === previous)
        }
        previous = current.revision
        lastFrameAt = performance.now()
        controller.enqueue(encoder.encode(`event: progress\nid: ${current.revision}\ndata: ${JSON.stringify(current)}\n\n`))
        if (current.status === 'ready' || current.status === 'failed') controller.close()
      } catch (error) {
        if (close.signal.aborted) return
        if (!signal.aborted) {
          const code = error instanceof WfError && allowedStreamErrors.has(error.code) ? error.code : 'ai.digitize_progress_failed'
          controller.enqueue(encoder.encode(`event: error\ndata: ${JSON.stringify({ code })}\n\n`))
        }
        controller.close()
      }
    },
    cancel: () => close.abort(),
  }), { headers: { ...privateFileHeaders, 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Accel-Buffering': 'no' } })
}

export function createDigitizeJobRoutes({ kernel, authenticate, storageAvailable, content, pdfWorkerRendering = false }: {
  readonly kernel: Pick<WrongformKernel, 'requests' | 'events' | 'registries' | 'isCurrentPlugin'>
  readonly authenticate: Authenticate
  readonly storageAvailable: boolean
  readonly pdfWorkerRendering?: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'> | undefined
}): readonly HttpRoute[] {
  const readScope = withFormReadScope(kernel, content)
  const writeScope = withFormScope(kernel, content)
  return [jsonBodyRoute({
    path: collection, method: 'post', operationId: 'startDigitizeJob', summary: 'Queue an unapplied form proposal from a private document or scanned pages',
    authentication: 'required', parameters: [idempotencyKey], rateLimit: digitizeRate('digitize-job', 30),
    body: digitizeJobInput, maxBodyBytes: 4_096,
    responses: { 202: { description: 'Queued digitization', schema: digitizeJobAccepted, headers: { Location: v.string() } } },
  }, async ({ request }, input) => {
    const { workspaceId, locale, mode } = input
    const source = 'fileId' in input ? input.fileId : 'docxId' in input ? ['docx', input.docxId] : input.imageIds
    const accepted = await writeScope(async (tx, scope, authority) => {
      await requireDigitizeWorkspace(tx, scope, workspaceId, authority)
      return replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'ai.digitize.job' },
        request.headers.get('idempotency-key'), [workspaceId, source, locale, mode], digitizeJobAccepted, async () => {
          if (!storageAvailable) throw new WfError('plugin.unavailable', 'Private storage is required for digitization')
          if ('fileId' in input && !await canQueuePdfWork(authority, kernel, scope.tenantId, pdfWorkerRendering, 'rasterize')) {
            throw new WfError('plugin.unavailable', 'A private PDF renderer is required for PDF digitization')
          }
          return enqueueDigitizeJob(tx, scope, input, authority)
        })
    })
    return jsonResponse(accepted, 202, { ...privateFileHeaders, Location: `${collection}/${accepted.id}` })
  }), {
    path: jobPath, method: 'get', operationId: 'getDigitizeJob', summary: 'Read an authorized digitization job and its proposal',
    authentication: 'required', parameters: [jobIdParameter],
    responses: { 200: { description: 'Private digitization job', schema: digitizeJobStatus } },
    async handler({ params }) {
      const id = digitizeJobId.parse(params.id)
      const result = await readScope((tx, scope, authority) => readDigitizeJob(tx, scope, id, true, authority))
      return jsonResponse(digitizeJobStatus.parse(result), 200, privateFileHeaders)
    },
  }, {
    path: `${jobPath}/events`, method: 'get', operationId: 'streamDigitizeJob', summary: 'Watch digitization page progress',
    authentication: 'required', parameters: [jobIdParameter], rateLimit: digitizeRate('digitize-events', 60),
    responses: { 200: { description: 'Digitization progress event stream', contentType: 'text/event-stream', schema: v.string() } },
    async handler(event) {
      const id = digitizeJobId.parse(event.params.id)
      const context = kernel.requests.require()
      const progress = () => readScope(async (tx, scope, authority) => {
        const { status, revision, processedPages, totalPages, failureCode } = await readDigitizeJob(tx, scope, id, false, authority)
        return { id, status, revision, processedPages, totalPages, failureCode }
      })
      const first = await progress()
      return streamProgress(event.request, first, async () => {
        const identity = await authenticate(event)
        const actor = context.actor
        if (!identity || !actor || identity.id !== actor.id || identity.tenantId !== context.tenantId ||
          (identity.kind === 'session' ? actor.kind !== 'user' : identity.kind !== 'apiKey' || actor.kind !== 'apiKey')) {
          throw new WfError('auth.unauthenticated', 'An active tenant identity is required')
        }
        return kernel.requests.run(context, progress)
      })
    },
  }]
}
