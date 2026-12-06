import { v } from '@oxog/vld'
import { responseDocumentIdSchema, submissionIdSchema } from '@wrongform/builder-core/query'
import { readTenantPermissions, resolveInstallationPublicUrl, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { startArchiveJobWorker } from '../exports/response-worker.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { allowedFormWorkspaces, requireFormPermission } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'
import { requireTenantJobIdentity } from '../tenancy/job-identity.js'
import { currentTenantPermissions } from '../tenancy/tenant-management.js'
import { buildAutomaticPrintInput, resolveDocumentDisplayBlocks, selectDocumentPrintContent } from './automatic-print.js'
import { loadDocumentAssets, readDocumentImages, readPublishedDocumentImages } from './print-assets.js'
import { loadDocumentPrintSource } from './print-model.js'
import { publishDocumentOutput } from './publish-output.js'
import { finalizeDocumentBytes, prepareDocumentModel } from './render-hooks.js'
import { createDocumentVerificationCode } from './verification-code.js'

const queueName = 'core.documents.render'
const failedQueue = 'core.documents.fail'
const permissionNames = new Set(['submissions:read', 'documents:read', 'documents:generate'])
const jobPayload = v.strictObject({ tenantId: tenantIdSchema, documentId: responseDocumentIdSchema })
type Job = v.infer<typeof jobPayload>
const requestRow = v.strictObject({
  submissionId: submissionIdSchema, workspaceId: v.string(), revision: submissionRevisionSchema, templateId: v.string(),
  templateVersion: v.number().int().positive(), fileId: v.string(), requestedAt: v.date(), locale: v.string(),
  actor: v.strictObject({ id: v.string(), kind: v.enum(['user', 'apiKey']) }),
})
type RequestRow = v.infer<typeof requestRow>
type JobKernel = Pick<WrongformKernel, 'events' | 'registries' | 'requests' | 'isCurrentPlugin'>

export async function requireDocumentSource(tx: SqlExecutor, scope: FormScope, id: string, generate: boolean) {
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const [stored] = await tx.query(`
    SELECT f.id AS "formId", w.id AS "workspaceId", s.revision::text AS revision,
      fv.schema #>> '{settings,defaultLocale}' AS "formLocale", fv.schema #>> '{print,defaultTemplateId}' AS "defaultTemplateId"
    FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND ($3::text[] IS NULL OR w.id = ANY($3)) FOR SHARE OF f, w
  `, [scope.tenantId, id, workspaces])
  if (!stored) throw new WfError('submissions.not_found', 'The response was not found')
  const source = v.strictObject({ formId: formIdSchema, workspaceId: v.string(), revision: submissionRevisionSchema,
    formLocale: v.string().nullable(), defaultTemplateId: v.string().nullable() }).parse(stored)
  requireFormPermission(scope, 'documents:read', source.workspaceId)
  if (generate) requireFormPermission(scope, 'documents:generate', source.workspaceId)
  return source
}

export async function resolveDocumentProvider(tx: SqlExecutor, kernel: Pick<JobKernel, 'registries' | 'isCurrentPlugin'>, tenantId: string) {
  const renderer = kernel.registries.pdfRenderers.get('pdf-chromium/chromium')
  if (!renderer) return undefined
  const installed = (await effectivePluginInstallations(tx, tenantId)).get(renderer.pluginId)
  return installed && kernel.isCurrentPlugin?.(renderer.pluginId, installed.candidate) ? renderer : undefined
}

async function workerScope(database: DatabasePools, tx: SqlExecutor, { tenantId, documentId }: Job, record: RequestRow): Promise<FormScope> {
  const scope = { tenantId, actor: record.actor, locale: record.locale, requestId: documentId, now: new Date() }
  await requireTenantJobIdentity(database, tx, scope)
  const permissions = record.actor.kind === 'user' ? await readTenantPermissions(tx, record.actor.id, tenantId) : {
    tenant: await currentTenantPermissions(tx, { ...scope, permissions: { tenant: permissionNames, workspaces: new Map() } }), workspaces: new Map(),
  }
  if (!permissions) throw new WfError('auth.forbidden', 'An active tenant membership is required')
  const current = { ...scope, permissions }
  const source = await requireDocumentSource(tx, current, record.submissionId, true)
  if (source.workspaceId !== record.workspaceId || source.revision !== record.revision) throw new WfError('conflict.stale', 'The response has changed')
  return current
}

export function createDocumentRenderJob({ database, kernel, storage, publicUrl }: {
  readonly database: DatabasePools
  readonly kernel: JobKernel & Pick<WrongformKernel, 'hooks'>
  readonly storage: UploadStorageSelection | undefined
  readonly publicUrl: string
}) {
  const outbox = kernel.events.outbox
  const baseUrl = new URL(publicUrl)
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Documents require a transactional outbox')
  const terminal = new Set(['auth.forbidden', 'submissions.not_found', 'tenant.not_found', 'tenant.suspended', 'conflict.stale', 'documents.not_found', 'hook.invalid_result'])
  const fail = ({ tenantId, documentId }: Job) => database.withTenant(tenantId, tx => tx.query(`UPDATE core.document_render_jobs
    SET status = 'failed', completed_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2 AND status = 'queued'`, [tenantId, documentId]))
  return {
    async handle(data: unknown, signal: AbortSignal) {
      const job = jobPayload.parse(data)
      const { tenantId, documentId } = job
      signal.throwIfAborted()
      try {
        const prepared = await database.withTenant(tenantId, async tx => {
          const [row] = await tx.query(`SELECT submission_id AS "submissionId", workspace_id AS "workspaceId", revision,
            template_id AS "templateId", template_version AS "templateVersion", file_id AS "fileId", requested_at AS "requestedAt", locale,
            jsonb_build_object('id', requested_by, 'kind', requested_by_kind) AS actor
            FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2 AND status = 'queued'`, [tenantId, documentId])
          if (!row) return
          const record = requestRow.parse(row)
          const scope = await workerScope(database, tx, job, record)
          const provider = await resolveDocumentProvider(tx, kernel, tenantId)
          if (!provider || !storage) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
          const source = await loadDocumentPrintSource(tx, kernel, { ...record, tenantId })
          const selection = selectDocumentPrintContent(source.model, source.fieldDefinitions)
          const images = await readDocumentImages(tx, tenantId, record.submissionId, selection)
          const verificationOrigin = source.model.schema.print.showQr ? await resolveInstallationPublicUrl(tx, baseUrl) : undefined
          return { record, scope, provider, selection, images, verificationOrigin, ...source }
        })
        if (!prepared || !storage) return
        const { record, scope, model, provider, fieldDefinitions, selection, images, publication, verificationOrigin } = prepared
        const verification = verificationOrigin ? createDocumentVerificationCode() : undefined
        const verificationUrl = verification ? new URL('/v/' + verification, verificationOrigin).href : undefined
        const bytes = await kernel.requests.run(scope, async () => {
          const { submissionId, templateId, templateVersion, fileId } = record
          const updated = await prepareDocumentModel(kernel.hooks, model, { id: templateId, version: templateVersion }, scope)
          signal.throwIfAborted()
          const displayBlocks = resolveDocumentDisplayBlocks(updated, selection, fieldDefinitions)
          const mediaIds = [...displayBlocks.values()].flatMap(block => block.kind === 'image' ? [block.fileId] : [])
          const published = mediaIds.length ? await database.withTenant(tenantId, tx => readPublishedDocumentImages(tx, tenantId, publication, mediaIds)) : []
          const { paths, assets } = await loadDocumentAssets([...published, ...images], storage, signal)
          function pathsFor(records: readonly { readonly fileId: string }[]) {
            return new Map(records.flatMap(({ fileId }) => {
              const path = paths.get(fileId)
              return path ? [[fileId, path] as const] : []
            }))
          }
          const input = buildAutomaticPrintInput(updated, fieldDefinitions, { selection, displayBlocks, assets,
            paths: pathsFor(images), publishedPaths: pathsFor(published) }, verificationUrl)
          const rendered = await provider.render(input, provider.configSchema.parse({}), signal)
          signal.throwIfAborted()
          return finalizeDocumentBytes(kernel.hooks, rendered, { id: documentId, submissionId, templateId, templateVersion, fileId }, scope)
        })
        signal.throwIfAborted()
        await outbox.transaction({ tenantId, requestId: documentId, actor: scope.actor, now: new Date() }, async tx => {
          const [active] = await tx.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2 AND status = $3 FOR UPDATE',
            [tenantId, documentId, 'queued'])
          if (!active) return
          await workerScope(database, tx, job, record)
          await publishDocumentOutput(tx, storage, { ...record, tenantId, documentId, ...(verification && { verifyCode: verification }) }, bytes, signal)
          await tx.query("UPDATE core.document_render_jobs SET status = 'ready', completed_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2",
            [tenantId, documentId])
        })
      } catch (error) {
        if (signal.aborted || !(error instanceof WfError) || !terminal.has(error.code)) throw error
        await fail(job)
      }
    },
    async markExhausted(data: unknown) { await fail(jobPayload.parse(data)) },
  }
}

export function registerDocumentRenderRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return consumers.registerCore('core.document_render_requested', 'request-document', async ({ tenantId, subject }, { signal }) => {
    if (!tenantId || subject.type !== 'document') return
    const data = jobPayload.parse({ tenantId, documentId: subject.id })
    signal.throwIfAborted()
    await queue.send(queueName, data, { id: stableJobId('document-render', tenantId, data.documentId), singletonKey: data.documentId,
      deadLetter: failedQueue, expireInSeconds: 120, retryLimit: 2, retryDelay: 10, heartbeatSeconds: 30 })
  })
}

export function startDocumentRenderWorker(queue: WorkerJobQueue, job: ReturnType<typeof createDocumentRenderJob>, report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write: queueName, failed: failedQueue }, job, report)
}
