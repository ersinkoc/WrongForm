import { v } from '@oxog/vld'
import { migrateSchema, newId, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema, submissionTagsSchema } from '@wrongform/builder-core/query'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { submissionMetadataRow, submissionRevisionSchema, writeSubmissionChanges } from '../../submissions/metadata.js'
import { pinnedSubmissionPlugins } from '../../submissions/submission-engine.js'
import { withTenantJobPlacement } from '../../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../../tenancy/job-placement.js'
import type { createTenantAi } from '../tenant-ai.js'
import { completedAnalysisAttempt, startAutomaticAnalysisWorker } from './automatic-worker.js'
import { analyzeSubmissionText } from './text.js'
import { readSummaryDocumentText, sameSummaryDocumentSources, summaryDocumentSources } from './summary-documents.js'

const queueName = 'core.ai.analyzeSubmissionText'
const jobPayload = v.strictObject({
  tenantId: tenantIdSchema, submissionId: submissionIdSchema,
  eventId: v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u),
  revision: submissionRevisionSchema, contentRevision: submissionRevisionSchema.exactOptional(), kind: v.enum(['summary', 'classification']),
})
type Job = v.infer<typeof jobPayload>
type Gateway = Pick<ReturnType<typeof createTenantAi>, 'chat'>
type Kernel = Pick<WrongformKernel, 'events' | 'registries' | 'requests' | 'isCurrentPlugin'>
const revision = v.strictObject({ revision: submissionRevisionSchema, contentRevision: submissionRevisionSchema, schema: v.unknown() })
const response = v.strictObject({
  schema: v.unknown(), values: v.record(v.unknown()), pluginLock: v.record(v.string()),
  contentRevision: submissionRevisionSchema, revision: submissionRevisionSchema, formId: v.string(),
  workspaceId: v.string(), versionId: v.string(), metadata: submissionMetadataRow,
})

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
  return consumers.registerCore('submission.created', 'queue-submission-text-analysis', async ({ id: eventId, tenantId, subject }, { transaction, signal, jobQueue = queue }) => {
    if (!tenantId || subject.type !== 'submission') return
    const submissionId = submissionIdSchema.parse(subject.id)
    const [raw] = await transaction.query(`SELECT s.revision::text AS revision, s.content_revision::text AS "contentRevision", fv.schema ${liveSubmission}`, [tenantId, submissionId, eventId])
    if (!raw) return
    const saved = revision.parse(raw)
    const publication = migrateSchema(saved.schema)
    if (!publication.success) return
    const settings = publication.data.settings.ai
    const common = { tenantId, submissionId, eventId, revision: saved.revision, contentRevision: saved.contentRevision }
    const jobs: Job[] = []
    if (settings?.summarize?.autoRun) jobs.push(jobPayload.parse({ ...common, kind: 'summary' }))
    if (settings?.classify?.autoRun) jobs.push(jobPayload.parse({ ...common, kind: 'classification' }))
    for (const job of jobs) {
      signal.throwIfAborted()
      const id = stableJobId('submission-text-analysis', tenantId, eventId, job.kind)
      await jobQueue.send(queueName, job, { id, singletonKey: id, retryLimit: 2, retryDelay: 15,
        heartbeatSeconds: 30, expireInSeconds: 300 })
    }
  })
}

async function currentResponse(tx: SqlExecutor, authority: SqlExecutor, job: Job, insightId: string, lock = false) {
  const { tenantId, submissionId, eventId, revision, contentRevision, kind } = job
  const [raw] = await tx.query(`
    SELECT fv.schema, s."values", fv.plugin_lock AS "pluginLock", s.form_id AS "formId", s.content_revision::text AS "contentRevision",
      f.workspace_id AS "workspaceId", s.form_version_id AS "versionId", s.revision::text AS revision,
      jsonb_build_object('id', s.id, 'status', s.status, 'assigneeId', s.assignee_id, 'tags', s.tags) AS metadata
    ${liveSubmission}
      AND (s.content_revision = $6::bigint OR ($6::bigint IS NULL AND s.revision = $4::bigint))
      AND NOT EXISTS (SELECT 1 FROM core.submission_insights i WHERE i.tenant_id = $1 AND i.id = $5)
    ${lock ? 'FOR SHARE OF t, f, w FOR NO KEY UPDATE OF s' : ''}
  `, [tenantId, submissionId, eventId, revision, insightId, contentRevision ?? null])
  if (!raw) return
  const { schema: source, ...current } = response.parse(raw)
  if (tx !== authority) {
    const [workspace] = await authority.query(`SELECT id FROM core.workspaces
      WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, current.workspaceId])
    if (!workspace) return
  }
  const publication = migrateSchema(source)
  if (!publication.success) return
  const schema = publication.data
  const settings = schema.settings.ai
  if (!(kind === 'summary' ? settings?.summarize?.autoRun : settings?.classify?.autoRun)) return
  return { schema, ...current }
}

const skipped = new Set([
  'conflict.stale', 'plugin.unavailable', 'quota.ai_tokens', 'validation.ai_configuration',
  'validation.ai_request', 'validation.ai_privacy_unavailable', 'validation.ai_pii_blocked',
  'validation.ai_model_local_required', 'ai.provider_unavailable',
])

export function createSubmissionTextAnalysisJob({ database, kernel, gateway, storage, assignment }: {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly kernel: Kernel
  readonly gateway: Gateway
  readonly storage?: UploadStorageSelection
  readonly assignment?: TenantJobAssignment
}) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Automatic submission analysis requires a transactional outbox')
  return async (input: unknown, signal: AbortSignal) => {
    const job = jobPayload.parse(input)
    const { tenantId, submissionId, eventId, kind } = job
    const insightId = stableJobId('submission-insight', tenantId, eventId, kind)
    const requestId = newId('req')
    signal.throwIfAborted()
    const load = () => withTenantJobPlacement(database, assignment, tenantId, async (tx, authority) => {
      const current = await currentResponse(tx, authority, job, insightId)
      if (!current) return
      const enabled = await pinnedSubmissionPlugins(authority, { link: { tenantId }, form: { pluginLock: current.pluginLock } }, kernel)
      const documents = kind === 'summary'
        ? await summaryDocumentSources(tx, { ...current, tenantId, submissionId }, current.schema, current.values, kernel.registries, enabled)
        : []
      return { ...current, enabled, documents }
    })
    try {
      const initial = await load()
      if (!initial) return
      const { schema, values, enabled, documents } = initial
      const documentText = await readSummaryDocumentText(storage, documents, signal)
      const locale = schema.settings.defaultLocale
      const origin = { tenantId, requestId, locale, now: new Date(), actor: { kind: 'system' } as const,
        permissions: { tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() } }
      const guarded: Gateway = {
        async *chat(scope, request) {
          const current = await load()
          if (!current || !sameSummaryDocumentSources(documents, current.documents)) {
            throw new WfError('conflict.stale', 'The response is no longer available for analysis')
          }
          yield* gateway.chat(scope, request)
        },
      }
      const result = await kernel.requests.run(origin, () => analyzeSubmissionText(guarded, kernel.registries,
        { tenantId, requestId }, { kind, schema, values, enabled, locale, documentText, signal }))
      signal.throwIfAborted()
      await withTenantJobPlacement(database, assignment, tenantId, async (tx, authority) => {
        const current = await currentResponse(tx, authority, job, insightId, true)
        if (!current) return
        const stillEnabled = await pinnedSubmissionPlugins(authority, { link: { tenantId }, form: { pluginLock: current.pluginLock } }, kernel)
        if (kind === 'summary') {
          const attached = await summaryDocumentSources(tx, { ...current, tenantId, submissionId },
            current.schema, current.values, kernel.registries, stillEnabled, true)
          if (!sameSummaryDocumentSources(documents, attached)) return
        }
        const feature = kind === 'summary' ? 'submission.summarize' : 'submission.classify'
        const receipt = await completedAnalysisAttempt(authority, tenantId, requestId, feature)
        signal.throwIfAborted()
        const { metadata } = current
        const tag = result.kind === 'classification' && current.schema.settings.ai?.classify?.applyAsTag ? result.data.key : undefined
        const addTag = tag && !metadata.tags.includes(tag) && submissionTagsSchema.safeParse([...metadata.tags, tag]).success
        const appliedAt = addTag ? new Date() : null
        const [inserted] = await tx.query(`
          INSERT INTO core.submission_insights (
            id, tenant_id, submission_id, kind, data, model, job_id, response_revision, content_revision, applied_at, applied_by
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (id) DO NOTHING RETURNING id
        `, [insightId, tenantId, submissionId, kind, result.data, receipt.model, receipt.id, job.revision, current.contentRevision,
          appliedAt, addTag ? 'system' : null])
        if (inserted && tag && addTag) {
          const transaction = outbox.bind(tx, origin)
          await writeSubmissionChanges(transaction, { tenantId, actor: { kind: 'system', id: null } }, current.formId, metadata,
            [{ type: 'tagged', data: { added: [tag], removed: [] } }])
        }
      })
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof WfError && skipped.has(error.code))) throw error
    }
  }
}

export function startSubmissionTextAnalysisWorker(queue: WorkerJobQueue, run: ReturnType<typeof createSubmissionTextAnalysisJob>,
  report: () => void) {
  return startAutomaticAnalysisWorker(queue, queueName, run, report)
}
