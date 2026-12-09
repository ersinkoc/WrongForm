import { v } from '@oxog/vld'
import { can, newId, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { readSubmissionAnalysisInput } from '../ai/submission/analysis.js'
import { analyzeSubmissionText } from '../ai/submission/text.js'
import type { createTenantAi } from '../ai/tenant-ai.js'
import { submissionRevisionSchema, submissionTag } from '../submissions/metadata.js'
import { requireTenantJobPermissions } from '../tenancy/job-identity.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { workflowStepDeferred } from './deferred.js'
import { acceptWorkflowInput } from './dispatch.js'
import { readWorkflowResponse } from './environment.js'
import { currentWorkflowRun, resultAlreadyQueued } from './runtime.js'
import type { InvokeWorkflowStep } from './runtime.js'

const queueName = 'core.workflow.classification'
const id = v.string().min(1).max(128)
const job = v.strictObject({ tenantId: tenantIdSchema, runId: id, tokenId: id, requestId: id })
type Job = v.infer<typeof job>
type Gateway = Pick<ReturnType<typeof createTenantAi>, 'chat'>
type Kernel = Pick<WrongformKernel, 'events' | 'registries' | 'requests' | 'isCurrentPlugin'>
const revision = v.strictObject({ revision: submissionRevisionSchema, contentRevision: submissionRevisionSchema })
const publisher = v.string().regex(/^(?:usr|key)_[0-9A-HJKMNP-TV-Z]{26}$/u)
const jobPermissions = new Set(['submissions:read', 'workflows:manage', 'ai:use'])

export async function planWorkflowClassification({ tx, work, token, response }: InvokeWorkflowStep): Promise<string | null> {
  if (work.kind !== 'step' || !response.schema.settings.ai?.classify) return null
  const requestId = newId('evt')
  const [created] = await tx.query(`
    INSERT INTO core.workflow_classification_requests (id, tenant_id, run_id, token_id, content_revision)
    SELECT $1, $2, $3, $4, s.content_revision FROM core.submissions s
      WHERE s.tenant_id = $2 AND s.id = $5 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    ON CONFLICT (tenant_id, run_id, token_id) DO NOTHING RETURNING id
  `, [requestId, work.tenantId, work.runId, token.id, response.id])
  if (created) await tx.emit('core.workflow.classification_requested', { runId: work.runId, tokenId: token.id },
    { subject: { type: 'workflow_classification_request', id: requestId } })
  throw workflowStepDeferred
}

export function registerWorkflowClassificationRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return consumers.registerCore('core.workflow.classification_requested', 'queue-workflow-classification', async (event, { signal, jobQueue = queue }) => {
    if (!event.tenantId || event.subject.type !== 'workflow_classification_request') return
    const input = job.parse({ ...v.object({ runId: id, tokenId: id }).parse(event.data), tenantId: event.tenantId, requestId: event.subject.id })
    const key = stableJobId('workflow-classification', input.tenantId, input.requestId)
    signal.throwIfAborted()
    await jobQueue.send(queueName, input, { id: key, singletonKey: key, retryLimit: 2, retryDelay: 15,
      heartbeatSeconds: 30, expireInSeconds: 300 })
  })
}

async function binding(tx: SqlExecutor, request: Job) {
  const { tenantId, runId, tokenId, requestId } = request
  const [row] = await tx.query(`
    SELECT r.submission_id AS "submissionId", version.published_by AS publisher
    FROM core.workflow_classification_requests request
    JOIN core.workflow_runs r ON r.tenant_id = request.tenant_id AND r.id = request.run_id
    JOIN core.workflow_versions version ON version.tenant_id = r.tenant_id AND version.workflow_id = r.workflow_id AND version.version = r.workflow_version
    JOIN core.submissions s ON s.tenant_id = r.tenant_id AND s.id = r.submission_id AND s.content_revision = request.content_revision
      AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
    WHERE request.tenant_id = $1 AND request.run_id = $2 AND request.token_id = $3 AND request.id = $4
      AND r.status IN ('running','waiting')
      AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(r.state -> 'tokens') AS entry(token)
        WHERE entry.token ->> 'id' = $3 AND entry.token ->> 'status' = 'active'
          AND version.definition #>> ARRAY['steps', entry.token ->> 'stepId', 'type'] = 'workflow-core-steps/ai-classify'
      )
      AND NOT EXISTS (SELECT 1 FROM core.workflow_run_inputs i WHERE i.tenant_id = r.tenant_id AND i.run_id = r.id
        AND i.input_key IN ('cancel', 'enter:' || $3))
  `, [tenantId, runId, tokenId, requestId])
  return row && v.strictObject({ submissionId: id, publisher }).safeParse(row).data
}

export function createWorkflowClassificationJob(database: Pick<DatabasePools, 'withTenant' | 'withPlatform'>, kernel: Kernel, gateway: Gateway,
  assignment?: TenantJobAssignment) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Workflow classification requires a transactional outbox')
  const primary = assignment?.primary ?? database
  return async (input: unknown, signal: AbortSignal) => {
    const request = job.parse(input)
    const { tenantId, runId, tokenId, requestId } = request
    const scope = { tenantId, runId }
    const now = new Date()
    async function prepare(tx: SqlExecutor, authority: SqlExecutor) {
      const current = await binding(tx, request)
      if (!current) return
      const { submissionId } = current
      const source = await readWorkflowResponse(tx, tenantId, submissionId, false, authority)
      if (!source?.schema.settings.ai?.classify) return
      const actor = { kind: current.publisher.startsWith('usr_') ? 'user' : 'apiKey', id: current.publisher } as const
      const origin = { tenantId, actor, requestId, now, locale: source.schema.settings.defaultLocale }
      const permissions = await requireTenantJobPermissions(primary, authority, origin, jobPermissions)
      if (!can(permissions, 'workflows:manage', { workspaceId: source.workspaceId })) return
      const [row] = await tx.query(`
        SELECT revision::text, content_revision::text AS "contentRevision"
        FROM core.submissions WHERE tenant_id = $1 AND id = $2
      `, [tenantId, submissionId])
      const { revision: currentRevision } = revision.parse(row)
      const context = { ...origin, permissions }
      const prepared = await readSubmissionAnalysisInput(tx, context, kernel, {
        kind: 'classification', submissionId, etag: submissionTag({ id: submissionId, revision: currentRevision }),
      }, authority)
      return { context, prepared, cached: source.classification, labels: source.schema.settings.ai.classify.labels }
    }
    const load = () => withTenantJobPlacement(database, assignment, tenantId, prepare)
    let label: string | undefined
    try {
      signal.throwIfAborted()
      const initial = await load()
      if (initial?.prepared.kind === 'classification') {
        if (initial.cached && initial.labels.some(item => item.key === initial.cached)) label = initial.cached
        else {
          const guarded: Gateway = { async *chat(chatScope, request) {
            signal.throwIfAborted()
            if (!(await load())) throw new WfError('conflict.stale', 'The response is no longer available for classification')
            yield* gateway.chat(chatScope, request)
          } }
          const { schema, values, enabled, locale } = initial.prepared
          const result = await kernel.requests.run(initial.context, () => analyzeSubmissionText(guarded, kernel.registries,
            { tenantId, requestId }, { kind: 'classification', schema, values, enabled, locale, signal }))
          if (result.kind === 'classification') label = result.data.key
        }
      }
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof WfError)) throw error
    }
    signal.throwIfAborted()
    await withTenantJobPlacement(database, assignment, tenantId, async (tx, authority) => {
      const transaction = outbox.bind(tx, { tenantId, actor: { kind: 'system' }, now, requestId })
      const current = await currentWorkflowRun(transaction, scope)
      const token = current?.state.tokens.find(entry => entry.id === tokenId && entry.status === 'active')
      if (!token || current?.definition.steps[token.stepId]?.type !== 'workflow-core-steps/ai-classify'
        || await resultAlreadyQueued(transaction, scope, 'cancel') || await resultAlreadyQueued(transaction, scope, 'enter:' + tokenId)) return
      const source = label && current ? await readWorkflowResponse(tx, tenantId, current.submissionId, true, authority) : undefined
      const latest = source ? await prepare(tx, authority).catch((error: unknown) => {
        if (error instanceof WfError) return undefined
        throw error
      }) : undefined
      const outcome = label && latest?.labels.some(item => item.key === label) ? label : 'failed'
      signal.throwIfAborted()
      await acceptWorkflowInput(transaction, scope, 'enter:' + tokenId, { occurredAt: now.toISOString(),
        input: { kind: 'stepResult', tokenId, result: { complete: { outcome } } } })
    })
  }
}

export async function startWorkflowClassificationWorker(queue: WorkerJobQueue, run: ReturnType<typeof createWorkflowClassificationJob>, report: () => void) {
  await queue.ensureQueue(queueName)
  return queue.work(queueName, async ({ data, signal }) => {
    try { await run(data, signal) } catch {
      if (!signal.aborted) report()
      throw new Error('Workflow classification did not finish')
    }
  })
}
