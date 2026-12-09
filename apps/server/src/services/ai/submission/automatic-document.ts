import { v } from '@oxog/vld'
import { fileRefSchema, migrateSchema, newId, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema } from '@wrongform/builder-core/query'
import { resolveDocumentProvider } from '../../documents/render-jobs.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { readSubmissionEditScope } from '../../submissions/edit-scope.js'
import { createSubmissionValueValidation } from '../../submissions/submission-validation.js'
import { submissionMetadataRow, submissionRevisionSchema, writeSubmissionChanges } from '../../submissions/metadata.js'
import { pinnedSubmissionPlugins } from '../../submissions/submission-engine.js'
import { withTenantJobPlacement } from '../../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../../tenancy/job-placement.js'
import type { createTenantAi } from '../tenant-ai.js'
import { prepareDocumentSuggestion } from './apply-document-suggestion.js'
import { completedAnalysisAttempt, startAutomaticAnalysisWorker } from './automatic-worker.js'
import { extractSubmissionDocument } from './extract.js'
import { prepareSubmissionDocumentPages, readSubmissionDocumentSource } from './source.js'

const queueName = 'core.ai.extractSubmissionDocument'
const fileIdSchema = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)
const eventIdSchema = v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u)
const sourceId = v.strictObject({ submissionId: submissionIdSchema })
const subject = v.strictObject({
  tenantId: tenantIdSchema, submissionId: submissionIdSchema, eventId: eventIdSchema.nullable(),
})
const jobPayload = subject.extend({
  eventId: eventIdSchema, name: v.string().min(1).max(128), fileId: fileIdSchema, revision: submissionRevisionSchema, contentRevision: submissionRevisionSchema.exactOptional(),
})
type Subject = v.infer<typeof subject>
type Job = v.infer<typeof jobPayload>
type Gateway = Pick<ReturnType<typeof createTenantAi>, 'chat'>
type Kernel = Pick<WrongformKernel, 'events' | 'hooks' | 'registries' | 'requests' | 'isCurrentPlugin'>
type Source = Awaited<ReturnType<typeof readSubmissionDocumentSource>>
const stored = v.strictObject({
  formId: v.string(), versionId: v.string(), workspaceId: v.string(), revision: submissionRevisionSchema, contentRevision: submissionRevisionSchema,
  eventId: eventIdSchema, schema: v.unknown(), values: v.record(v.unknown()), pluginLock: v.record(v.string()),
  metadata: submissionMetadataRow,
})

async function currentPublication(tx: SqlExecutor, { tenantId, submissionId, eventId }: Subject, lock = false) {
  const [raw] = await tx.query(`
    SELECT s.form_id AS "formId", s.form_version_id AS "versionId", f.workspace_id AS "workspaceId",
      s.revision::text AS revision, s.content_revision::text AS "contentRevision", fv.schema, s."values", fv.plugin_lock AS "pluginLock", e.id AS "eventId",
      jsonb_build_object('id', s.id, 'status', s.status, 'assigneeId', s.assignee_id, 'tags', s.tags) AS metadata
    FROM core.submissions s
    JOIN core.tenants t ON t.id = s.tenant_id AND t.status = 'active'
    JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL AND f.status <> 'archived'
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    JOIN core.outbox e ON e.tenant_id = s.tenant_id AND e.type = 'submission.created'
      AND e.payload->'subject'->>'id' = s.id AND e.payload #>> '{data,versionId}' = s.form_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND ($3::text IS NULL OR e.id = $3)
    ORDER BY e.occurred_at, e.id LIMIT 1
    ${lock ? 'FOR SHARE OF t, f, w FOR NO KEY UPDATE OF s' : ''}
  `, [tenantId, submissionId, eventId])
  if (!raw) return
  const row = stored.parse(raw)
  const schema = migrateSchema(row.schema)
  if (schema.success) return { ...row, schema: schema.data, tenantId, submissionId }
}

function insightId(job: Job) {
  return stableJobId('submission-document-insight', job.tenantId, job.eventId, job.name, job.fileId)
}

async function schedule(tx: SqlExecutor, queue: Pick<PluginJobQueue, 'send'>, signal: AbortSignal, input: Subject, acceptedFile?: string) {
  const current = await currentPublication(tx, input)
  if (!current) return
  const plans = current.schema.settings.ai?.extract ?? []
  for (const plan of plans) {
    if (!plan.autoRun) continue
    const selected = current.values[plan.sourceFileKey]
    const attachments: readonly unknown[] = Array.isArray(selected) ? selected : [selected]
    for (const attachment of attachments) {
      const file = fileRefSchema.safeParse(attachment).data
      if (!file || (acceptedFile && file.fileId !== acceptedFile)) continue
      const parsed = jobPayload.safeParse({ ...input, eventId: current.eventId, revision: current.revision, contentRevision: current.contentRevision, name: plan.name, fileId: file.fileId })
      if (!parsed.success) continue
      const job = parsed.data
      try {
        await readSubmissionDocumentSource(tx, current, plan.sourceFileKey, job.fileId)
      } catch (error) {
        if (error instanceof WfError && error.code === 'documents.not_found') continue
        throw error
      }
      signal.throwIfAborted()
      const id = insightId(job)
      await queue.send(queueName, job, { id, singletonKey: id, retryLimit: 2, retryDelay: 30, heartbeatSeconds: 60, expireInSeconds: 2400 })
    }
  }
}

export function registerSubmissionDocumentAnalysisRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return {
    submitted: consumers.registerCore('submission.created', 'queue-submission-document-analysis', async ({ id, tenantId, subject: target }, { transaction, signal, jobQueue = queue }) => {
      if (!tenantId || target.type !== 'submission') return
      await schedule(transaction, jobQueue, signal, subject.parse({ tenantId, submissionId: target.id, eventId: id }))
    }),
    accepted: consumers.registerCore('file.accepted', 'queue-clean-submission-document-analysis', async ({ tenantId, subject: target }, { transaction, signal, jobQueue = queue }) => {
      if (!tenantId || target.type !== 'file') return
      const fileId = fileIdSchema.parse(target.id)
      const [raw] = await transaction.query(`
        SELECT owner_id AS "submissionId" FROM core.files
        WHERE tenant_id = $1 AND id = $2 AND owner_type = 'submission' AND status = 'clean'
      `, [tenantId, fileId])
      if (raw) await schedule(transaction, jobQueue, signal, { tenantId, ...sourceId.parse(raw), eventId: null }, fileId)
    }),
  }
}

function changed() {
  return new WfError('conflict.stale', 'The response attachment changed during analysis')
}

function sameSource(before: Source, after: Source) {
  return before.sha256 === after.sha256 && before.size === after.size && before.mime === after.mime &&
    before.adapter === after.adapter && before.storageKey === after.storageKey
}

const skipped = new Set([
  'conflict.stale', 'documents.not_found', 'plugin.unavailable', 'quota.ai_tokens', 'validation.ai_configuration',
  'validation.ai_request', 'validation.ai_privacy_unavailable', 'validation.ai_pii_blocked',
  'validation.ai_model_local_required', 'ai.provider_unavailable',
])

export function createSubmissionDocumentAnalysisJob({ database, kernel, gateway, storage, assignment }: {
  readonly database: Pick<DatabasePools, 'withTenant'>
  readonly kernel: Kernel
  readonly gateway: Gateway
  readonly storage: UploadStorageSelection | undefined
  readonly assignment?: TenantJobAssignment
}) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Automatic document analysis requires a transactional outbox')
  const validate = createSubmissionValueValidation(kernel, database)
  return async (input: unknown, signal: AbortSignal) => {
    const job = jobPayload.parse(input)
    if (!storage) return
    const { tenantId, submissionId, name, fileId } = job
    const id = insightId(job)
    const requestId = newId('req')
    signal.throwIfAborted()
    const load = async (tx: SqlExecutor, authority: SqlExecutor, lock = false) => {
      const current = await currentPublication(tx, job, lock)
      if (!current) return
      if (tx !== authority) {
        const [workspace] = await authority.query(`SELECT id FROM core.workspaces
          WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, current.workspaceId])
        if (!workspace) return
      }
      if (job.contentRevision ? current.contentRevision !== job.contentRevision : current.revision !== job.revision) return
      const [completed] = await tx.query('SELECT id FROM core.submission_insights WHERE tenant_id = $1 AND id = $2', [tenantId, id])
      if (completed) return
      const plans = current.schema.settings.ai?.extract?.filter(plan => plan.name === name)
      const plan = plans?.length === 1 ? plans[0] : undefined
      if (!plan?.autoRun) return
      const enabled = await pinnedSubmissionPlugins(authority, { link: { tenantId }, form: { pluginLock: current.pluginLock } }, kernel)
      const source = await readSubmissionDocumentSource(tx, current, plan.sourceFileKey, fileId, lock)
      return { schema: current.schema, enabled, source, sourceFileKey: plan.sourceFileKey, contentRevision: current.contentRevision,
        autoApply: plan.autoApply, formId: current.formId, metadata: current.metadata }
    }
    try {
      const ready = await withTenantJobPlacement(database, assignment, tenantId, async (tx, authority) => {
        const initial = await load(tx, authority)
        if (!initial) return
        const rasterizer = initial.source.mime === 'application/pdf' ? await resolveDocumentProvider(authority, kernel, tenantId) : undefined
        return { ...initial, rasterize: rasterizer?.rasterize }
      })
      if (!ready) return
      const initialSource = ready.source
      async function requireSource() {
        signal.throwIfAborted()
        const current = await withTenantJobPlacement(database, assignment, tenantId, (tx, authority) => load(tx, authority))
        if (!current || !sameSource(initialSource, current.source)) throw changed()
      }
      const guarded: Gateway = {
        async *chat(scope, request) {
          await requireSource()
          yield* gateway.chat(scope, request)
        },
      }
      const rasterize = ready.rasterize
      const pages = await prepareSubmissionDocumentPages(storage, ready.source, rasterize && (async (...args) => {
        await requireSource()
        return rasterize(...args)
      }), signal)
      const locale = ready.schema.settings.defaultLocale
      const origin = { tenantId, requestId, locale, now: new Date(), actor: { kind: 'system' } as const,
        permissions: { tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() } }
      const result = await kernel.requests.run(origin, () => extractSubmissionDocument(guarded, kernel.registries,
        { tenantId, requestId }, { name, locale, pages, signal, schema: ready.schema, enabled: ready.enabled, sourceFileKey: ready.sourceFileKey }))
      const application = ready.autoApply ? await kernel.requests.run(origin, async () => {
        await requireSource()
        const scope = await withTenantJobPlacement(database, assignment, tenantId, (tx, authority) =>
          readSubmissionEditScope(tx, tenantId, ready.formId, submissionId, kernel, { authority }))
        if (scope) return prepareDocumentSuggestion(validate, scope, result.data.values, origin.actor, signal)
      }) : undefined
      signal.throwIfAborted()
      await withTenantJobPlacement(database, assignment, tenantId, async (tx, authority) => {
        const current = await load(tx, authority, true)
        if (!current || !sameSource(initialSource, current.source)) return
        const receipt = await completedAnalysisAttempt(authority, tenantId, requestId, 'submission.extract')
        signal.throwIfAborted()
        let contentRevision = current.contentRevision
        let appliedAt: Date | null = null
        if (application && current.autoApply) {
          const latest = await readSubmissionEditScope(tx, tenantId, current.formId, submissionId, kernel, { authority })
          if (latest.stamp === application.stamp) {
            signal.throwIfAborted()
            await writeSubmissionChanges(outbox.bind(tx, origin), { tenantId, actor: { kind: 'system', id: null } },
              current.formId, current.metadata, [], application.edit)
            const [saved] = await tx.query('SELECT content_revision::text AS revision FROM core.submissions WHERE tenant_id = $1 AND id = $2',
              [tenantId, submissionId])
            contentRevision = submissionRevisionSchema.parse(saved?.revision)
            appliedAt = new Date()
          }
        }
        await tx.query(`
          INSERT INTO core.submission_insights (
            id,tenant_id,submission_id,kind,data,model,job_id,response_revision,source_file_id,source_sha256,content_revision,applied_at,applied_by
          ) VALUES ($1,$2,$3,'extract',$4,$5,$6,$7,$8,$9,$10,$11,$12)
        `, [id, tenantId, submissionId, result.data, receipt.model, receipt.id, job.revision, fileId, current.source.sha256,
          contentRevision, appliedAt, appliedAt ? 'system' : null])
      })
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof WfError && skipped.has(error.code))) throw error
    }
  }
}

export function startSubmissionDocumentAnalysisWorker(queue: WorkerJobQueue, run: ReturnType<typeof createSubmissionDocumentAnalysisJob>,
  report: () => void) {
  return startAutomaticAnalysisWorker(queue, queueName, run, report)
}
