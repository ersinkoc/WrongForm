import { v } from '@oxog/vld'
import { migrateSchema, newId, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema } from '@wrongform/builder-core/query'
import { submissionRevisionSchema } from '../../submissions/metadata.js'
import { pinnedSubmissionPlugins } from '../../submissions/submission-engine.js'
import type { createTenantAi } from '../tenant-ai.js'
import { analyzeSubmissionText } from './text.js'

const queueName = 'core.ai.analyzeSubmissionText'
const jobPayload = v.strictObject({
  tenantId: tenantIdSchema, submissionId: submissionIdSchema,
  eventId: v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u),
  revision: submissionRevisionSchema, kind: v.enum(['summary', 'classification']),
})
type Job = v.infer<typeof jobPayload>
type Gateway = Pick<ReturnType<typeof createTenantAi>, 'chat'>
type Kernel = Pick<WrongformKernel, 'registries' | 'requests' | 'isCurrentPlugin'>
const revision = v.strictObject({ revision: submissionRevisionSchema, schema: v.unknown() })
const response = v.strictObject({
  schema: v.unknown(), values: v.record(v.unknown()), pluginLock: v.record(v.string()),
})
const attempt = v.strictObject({ id: v.string(), model: v.string() })

const liveSubmission = `
  FROM core.submissions s
  JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
  JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id
    AND f.deleted_at IS NULL AND f.status <> 'archived'
  JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
  JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
  JOIN core.outbox e ON e.tenant_id = s.tenant_id AND e.id = $3 AND e.type = 'submission.created'
    AND e.payload #>> '{subject,type}' = 'submission' AND e.payload #>> '{subject,id}' = s.id
    AND e.payload #>> '{data,versionId}' = s.form_version_id
  WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
`

export function registerSubmissionTextAnalysisRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return consumers.registerCore('submission.created', 'queue-submission-text-analysis', async ({ id: eventId, tenantId, subject }, { transaction, signal }) => {
    if (!tenantId || subject.type !== 'submission') return
    const submissionId = submissionIdSchema.parse(subject.id)
    const [raw] = await transaction.query(`SELECT s.revision::text AS revision, fv.schema ${liveSubmission}`, [tenantId, submissionId, eventId])
    if (!raw) return
    const saved = revision.parse(raw)
    const publication = migrateSchema(saved.schema)
    if (!publication.success) return
    const settings = publication.data.settings.ai
    const common = { tenantId, submissionId, eventId, revision: saved.revision }
    const jobs: Job[] = []
    if (settings?.summarize?.autoRun) jobs.push(jobPayload.parse({ ...common, kind: 'summary' }))
    if (settings?.classify?.autoRun) jobs.push(jobPayload.parse({ ...common, kind: 'classification' }))
    for (const job of jobs) {
      signal.throwIfAborted()
      const id = stableJobId('submission-text-analysis', tenantId, eventId, job.kind)
      await queue.send(queueName, job, { id, singletonKey: id, retryLimit: 2, retryDelay: 15,
        heartbeatSeconds: 30, expireInSeconds: 300 })
    }
  })
}

async function currentResponse(tx: SqlExecutor, job: Job, insightId: string, lock = false) {
  const { tenantId, submissionId, eventId, revision, kind } = job
  const [raw] = await tx.query(`
    SELECT fv.schema, s."values", fv.plugin_lock AS "pluginLock" ${liveSubmission}
      AND s.revision = $4::bigint
      AND NOT EXISTS (SELECT 1 FROM core.submission_insights i WHERE i.tenant_id = $1 AND i.id = $5)
    ${lock ? 'FOR SHARE OF t, f, w, s' : ''}
  `, [tenantId, submissionId, eventId, revision, insightId])
  if (!raw) return
  const { schema: source, values, pluginLock } = response.parse(raw)
  const publication = migrateSchema(source)
  if (!publication.success) return
  const schema = publication.data
  const settings = schema.settings.ai
  if (!(kind === 'summary' ? settings?.summarize?.autoRun : settings?.classify?.autoRun)) return
  return { schema, values, pluginLock }
}

const skipped = new Set([
  'conflict.stale', 'plugin.unavailable', 'quota.ai_tokens', 'validation.ai_configuration',
  'validation.ai_request', 'validation.ai_privacy_unavailable', 'validation.ai_pii_blocked',
  'validation.ai_model_local_required', 'ai.provider_unavailable',
])

export function createSubmissionTextAnalysisJob({ database, kernel, gateway }: {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly kernel: Kernel
  readonly gateway: Gateway
}) {
  return async (input: unknown, signal: AbortSignal) => {
    const job = jobPayload.parse(input)
    const { tenantId, submissionId, eventId, kind } = job
    const insightId = stableJobId('submission-insight', tenantId, eventId, kind)
    const requestId = newId('req')
    signal.throwIfAborted()
    const load = () => database.withTenant(tenantId, async tx => {
      const current = await currentResponse(tx, job, insightId)
      if (!current) return
      const enabled = await pinnedSubmissionPlugins(tx, { link: { tenantId }, form: { pluginLock: current.pluginLock } }, kernel)
      return { ...current, enabled }
    })
    try {
      const initial = await load()
      if (!initial) return
      const { schema, values, enabled } = initial
      const locale = schema.settings.defaultLocale
      const origin = { tenantId, requestId, locale, now: new Date(), actor: { kind: 'system' } as const,
        permissions: { tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() } }
      const guarded: Gateway = {
        async *chat(scope, request) {
          if (!await load()) throw new WfError('conflict.stale', 'The response is no longer available for analysis')
          yield* gateway.chat(scope, request)
        },
      }
      const result = await kernel.requests.run(origin, () => analyzeSubmissionText(guarded, kernel.registries,
        { tenantId, requestId }, { kind, schema, values, enabled, locale, signal }))
      signal.throwIfAborted()
      await database.withTenant(tenantId, async tx => {
        const current = await currentResponse(tx, job, insightId, true)
        if (!current) return
        await pinnedSubmissionPlugins(tx, { link: { tenantId }, form: { pluginLock: current.pluginLock } }, kernel)
        const feature = kind === 'summary' ? 'submission.summarize' : 'submission.classify'
        const [raw] = await tx.query(`
          SELECT id, model FROM core.ai_jobs WHERE tenant_id = $1 AND request_id = $2 AND feature = $3 AND status = 'completed'
          ORDER BY completed_at DESC, id DESC LIMIT 1
        `, [tenantId, requestId, feature])
        const receipt = attempt.parse(raw)
        signal.throwIfAborted()
        await tx.query(`
          INSERT INTO core.submission_insights (id, tenant_id, submission_id, kind, data, model, job_id, response_revision)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING
        `, [insightId, tenantId, submissionId, kind, result.data, receipt.model, receipt.id, job.revision])
      })
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof WfError && skipped.has(error.code))) throw error
    }
  }
}

export async function startSubmissionTextAnalysisWorker(queue: WorkerJobQueue, run: ReturnType<typeof createSubmissionTextAnalysisJob>,
  report: () => void) {
  await queue.ensureQueue(queueName)
  const shutdown = new AbortController()
  const stop = await queue.work(queueName, async ({ data, signal }) => {
    const active = AbortSignal.any([signal, shutdown.signal])
    try { await run(data, active) } catch {
      if (!active.aborted) report()
      throw new Error('Queued text analysis did not finish')
    }
  })
  return () => {
    shutdown.abort()
    return stop()
  }
}
