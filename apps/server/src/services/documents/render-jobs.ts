import { readFile } from 'node:fs/promises'
import { v } from '@oxog/vld'
import { responseDocumentIdSchema, submissionIdSchema } from '@wrongform/builder-core/query'
import { eventEnvelopeSchema, Outbox, resolveInstallationPublicUrl, stableJobId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, EventOrigin, OutboxTransaction, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { startArchiveJobWorker } from '../exports/response-worker.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { allowedFormWorkspaces, requireFormPermission, requireFormWorkspace } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { submissionRevisionSchema } from '../submissions/metadata.js'
import { requireTenantJobPermissions } from '../tenancy/job-identity.js'
import { buildAutomaticPrintInput, resolveDocumentDisplayBlocks, selectDocumentPrintContent } from './automatic-print.js'
import { buildDesignedPrintInput } from './designed-print.js'
import { readDocumentTemplate } from './document-template.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { renderOverlayDocument } from './overlay-print.js'
import { readPdfSourceRecord } from './overlay-source.js'
import { archiveAutomaticPdf } from './pdfa.js'
import { loadDocumentAssets, loadDocumentHeaderLogo, readDocumentImages, readDocumentLogo, readPublishedDocumentImages } from './print-assets.js'
import { loadDocumentPrintSource } from './print-model.js'
import { publishDocumentOutput } from './publish-output.js'
import { requireReceiptDocumentSource } from './receipt-source.js'
import { finalizeDocumentBytes, prepareDocumentModel } from './render-hooks.js'
import { requireCurrentDocumentSigner, resolveDocumentSigner, signDocumentBytes } from './signing.js'
import { reserveDocumentVerificationCode } from './verification-code.js'
import { assertWorkflowDocumentActive, resumeWorkflowDocument, workflowDocumentBindingSchema } from './workflow-binding.js'

const queueName = 'core.documents.render'
const failedQueue = 'core.documents.fail'
const documentRendererPlugin = 'pdf-chromium'
const documentRenderer = `${documentRendererPlugin}/chromium`
const permissionNames = new Set(['submissions:read', 'documents:read', 'documents:generate'])
const workflowBinding = `CASE WHEN workflow_run_id IS NOT NULL THEN jsonb_build_object(
  'runId', workflow_run_id, 'tokenId', workflow_token_id, 'stepId', workflow_step_id) END AS workflow`

const jobPayload = v.strictObject({ tenantId: tenantIdSchema, documentId: responseDocumentIdSchema })
type Job = v.infer<typeof jobPayload>
const requestRow = v.strictObject({
  submissionId: submissionIdSchema, workspaceId: v.string(), revision: submissionRevisionSchema, templateId: v.string(),
  templateVersion: v.number().int().positive(), fileId: v.string(), requestedAt: v.date(), locale: v.string(), pdfa: v.boolean(),
  receiptPublic: v.boolean(), receiptEmailEventId: v.string().nullable(), workflow: workflowDocumentBindingSchema.nullable(),
  actor: v.strictObject({ id: v.string(), kind: v.enum(['user', 'apiKey', 'respondent']) }),
})
type RequestRow = v.infer<typeof requestRow>
type JobKernel = Pick<WrongformKernel, 'events' | 'registries' | 'requests' | 'isCurrentPlugin'>

export async function requireDocumentSource(tx: SqlExecutor, scope: FormScope, id: string, generate: boolean, authority = tx) {
  const workspaces = allowedFormWorkspaces(scope, 'submissions:read')
  const [stored] = await tx.query(`
    SELECT f.id AS "formId", w.id AS "workspaceId", s.revision::text AS revision,
      fv.schema #>> '{settings,defaultLocale}' AS "formLocale", fv.schema #>> '{print,defaultTemplateId}' AS "defaultTemplateId",
      fv.schema #> '{print,pdfa}' AS "templatePdfa", t.settings->'pdfa' AS "tenantPdfa"
    FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    JOIN core.tenants t ON t.id = s.tenant_id
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
      AND ($3::text[] IS NULL OR w.id = ANY($3)) ${tx === authority || generate ? 'FOR SHARE OF f, w' : ''}
  `, [scope.tenantId, id, workspaces])
  if (!stored) throw new WfError('submissions.not_found', 'The response was not found')
  const [policy] = tx === authority ? [] : await authority.query(`SELECT settings->'pdfa' AS "tenantPdfa"
    FROM core.tenants WHERE id = $1`, [scope.tenantId])
  const source = v.strictObject({ formId: formIdSchema, workspaceId: v.string(), revision: submissionRevisionSchema,
    formLocale: v.string().nullable(), defaultTemplateId: v.string().nullable(),
    templatePdfa: v.boolean().nullable().catch(null), tenantPdfa: v.boolean().catch(false) }).parse({ ...stored, ...policy })
  if (tx === authority) requireFormPermission(scope, 'documents:read', source.workspaceId)
  else await requireFormWorkspace(authority, scope, 'documents:read', source.workspaceId, generate)
  if (generate) requireFormPermission(scope, 'documents:generate', source.workspaceId)
  return source
}

type DocumentProviderKernel = Pick<JobKernel, 'registries' | 'isCurrentPlugin'>

async function hasCurrentDocumentPlugin(tx: SqlExecutor, kernel: DocumentProviderKernel, tenantId: string) {
  const installed = (await effectivePluginInstallations(tx, tenantId)).get(documentRendererPlugin)
  return installed !== undefined && kernel.isCurrentPlugin?.(documentRendererPlugin, installed.candidate) === true
}

export async function resolveDocumentProvider(tx: SqlExecutor, kernel: DocumentProviderKernel, tenantId: string) {
  const renderer = kernel.registries.pdfRenderers.get(documentRenderer)
  return renderer && await hasCurrentDocumentPlugin(tx, kernel, tenantId) ? renderer : undefined
}

export async function canQueuePdfWork(tx: SqlExecutor, kernel: DocumentProviderKernel, tenantId: string,
  pdfWorkerRendering: boolean, capability: 'render' | 'rasterize' = 'render') {
  if (!pdfWorkerRendering && !kernel.registries.pdfRenderers.get(documentRenderer)?.[capability]) return false
  return hasCurrentDocumentPlugin(tx, kernel, tenantId)
}

function requireRequestedRevision(record: RequestRow, source: { readonly workspaceId: string; readonly revision: string }) {
  if (source.workspaceId !== record.workspaceId || source.revision !== record.revision) throw new WfError('conflict.stale', 'The response has changed')
}

export async function requireDocumentJobScope(database: Pick<DatabasePools, 'withPlatform'>, tx: SqlExecutor, scope: Omit<FormScope, 'permissions'>) {
  const permissions = await requireTenantJobPermissions(database, tx, scope, permissionNames)
  return { ...scope, permissions }
}

async function workerScope(primary: DatabasePools, tx: SqlExecutor, authority: SqlExecutor,
  { tenantId, documentId }: Job, record: RequestRow, lockWorkflow = false) {
  const { kind, id } = record.actor
  if (record.workflow) await assertWorkflowDocumentActive(tx, tenantId, record.submissionId, record.workflow, lockWorkflow)
  const origin = { tenantId, locale: record.locale, requestId: documentId, now: new Date() }
  if (kind === 'respondent') {
    if (authority !== tx) {
      const [workspace] = await authority.query(`SELECT id FROM core.workspaces
        WHERE tenant_id = $1 AND id = $2 AND archived_at IS NULL FOR SHARE`, [tenantId, record.workspaceId])
      if (!workspace) throw new WfError('submissions.not_found', 'The response was not found')
    }
    const source = await requireReceiptDocumentSource(tx, tenantId, id, record.submissionId, origin.now, {
      publicDownload: record.receiptPublic, ...(record.receiptEmailEventId !== null && { emailEventId: record.receiptEmailEventId }),
    }, authority)
    requireRequestedRevision(record, source)
    return { ...origin, actor: { kind, id }, permissions: { tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() } }
  }
  const current = await requireDocumentJobScope(primary, authority, { ...origin, actor: { kind, id } })
  const source = await requireDocumentSource(tx, current, record.submissionId, true, authority)
  requireRequestedRevision(record, source)
  return current
}

export function createDocumentRenderJob({ database, kernel, storage, publicUrl, assignment }: {
  readonly database: DatabasePools
  readonly kernel: JobKernel & Pick<WrongformKernel, 'hooks'> & { readonly configurations: Pick<WrongformKernel['configurations'], 'forTenant'> }
  readonly storage: UploadStorageSelection | undefined
  readonly publicUrl: string
  readonly assignment?: TenantJobAssignment
}) {
  const primary = assignment?.primary ?? database
  const primaryOutbox = kernel.events.outbox
  const baseUrl = new URL(publicUrl)
  if (!primaryOutbox) throw new WfError('event.outbox_unavailable', 'Documents require a transactional outbox')
  const outbox = assignment ? new Outbox(database, kernel.events.catalog) : primaryOutbox
  function transaction<Result>(origin: EventOrigin & { readonly tenantId: string },
    run: (tx: OutboxTransaction, authority: SqlExecutor) => Promise<Result>): Promise<Result | undefined> {
    return withTenantJobPlacement(database, assignment, origin.tenantId, (sql, authority) => {
      const tx = outbox.bind(sql, origin)
      return run(tx, authority === sql ? tx : authority)
    })
  }
  const terminal = new Set(['auth.forbidden', 'submissions.not_found', 'tenant.not_found', 'tenant.suspended', 'conflict.stale', 'documents.not_found', 'hook.invalid_result', 'validation.document_template', 'validation.print_condition', 'conflict.workflow_document_closed', 'quota.storage'])
  const ending = v.strictObject({ submissionId: submissionIdSchema, eventId: v.string().nullable(), workflow: workflowDocumentBindingSchema.nullable() })
  const sendReceiptRequest = async (tx: SqlExecutor, { tenantId, documentId }: Job, submissionId: string, eventId: string | null) => {
    if (!eventId) return
    const [stored] = await tx.query(`SELECT payload FROM core.outbox WHERE tenant_id = $1 AND id = $2
      AND type = 'submission.created' AND payload#>>'{subject,id}' = $3`, [tenantId, eventId, submissionId])
    if (!stored) return
    const cause = eventEnvelopeSchema.parse(stored.payload)
    const origin = { tenantId, actor: { kind: 'system' } as const, now: new Date(), requestId: documentId }
    await outbox.bind(tx, origin, cause).emit('core.notify_receipt_pdf_requested', { documentId }, { subject: { type: 'submission', id: submissionId } })
  }
  const fail = (job: Job, failureCode: 'signing_identity_unavailable' | null = null) =>
    transaction({ tenantId: job.tenantId, requestId: job.documentId, actor: { kind: 'system' }, now: new Date() }, async tx => {
      const [updated] = await tx.query(`UPDATE core.document_render_jobs SET status = 'failed', completed_at = clock_timestamp(), failure_code = $3
        WHERE tenant_id = $1 AND id = $2 AND status = 'queued'
        RETURNING submission_id AS "submissionId", receipt_email_event_id AS "eventId", ${workflowBinding}`,
      [job.tenantId, job.documentId, failureCode])
      if (!updated) return
      const request = ending.parse(updated)
      await sendReceiptRequest(tx, job, request.submissionId, request.eventId)
      await resumeWorkflowDocument(tx, request.workflow)
    })
  return {
    async handle(data: unknown, signal: AbortSignal) {
      const job = jobPayload.parse(data)
      const { tenantId, documentId } = job
      signal.throwIfAborted()
      try {
        const prepared = await transaction({ tenantId, requestId: documentId, actor: { kind: 'system' }, now: new Date() }, async (tx, authority) => {
          const [row] = await tx.query(`SELECT submission_id AS "submissionId", workspace_id AS "workspaceId", revision,
            template_id AS "templateId", template_version AS "templateVersion", file_id AS "fileId", requested_at AS "requestedAt", locale, pdfa,
            receipt_public AS "receiptPublic", receipt_email_event_id AS "receiptEmailEventId", ${workflowBinding},
            jsonb_build_object('id', requested_by, 'kind', requested_by_kind) AS actor
            FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2 AND status = 'queued'`, [tenantId, documentId])
          if (!row) return
          const record = requestRow.parse(row)
          const scope = await workerScope(primary, tx, authority, job, record)
          if (!storage) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
          const source = await loadDocumentPrintSource(tx, kernel, { ...record, tenantId }, authority)
          const selection = selectDocumentPrintContent(source.model, source.fieldDefinitions)
          const images = await readDocumentImages(tx, tenantId, record.submissionId, selection)
          const template = await readDocumentTemplate(tx, kernel, tenantId, source.publication.formId, record.templateId, record.templateVersion, authority)
          const signer = template.sign ? await resolveDocumentSigner(authority, kernel, tenantId, template.sign) : undefined
          const overlayFile = template.kind === 'overlay' ? await readPdfSourceRecord(tx, tenantId, source.publication.formId, template.plan.baseFileId) : undefined
          const provider = template.kind === 'overlay' ? undefined : await resolveDocumentProvider(authority, kernel, tenantId)
          if (!overlayFile && !provider) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
          const plannedVerification = template.kind === 'auto' ? source.model.schema.print.showQr : template.plan.verification
          const verificationOrigin = plannedVerification ? await resolveInstallationPublicUrl(authority, baseUrl) : undefined
          const enabled = template.kind === 'designed' ? [...(await effectivePluginInstallations(authority, tenantId))]
            .flatMap(([id, installed]) => kernel.isCurrentPlugin?.(id, installed.candidate) ? [id] : []) : []
          const brandHeader = template.kind === 'designed' ? template.plan.tenantLogo
            : template.kind === 'auto' && source.model.schema.print.header === undefined
          const logo = brandHeader ? await readDocumentLogo(tx, tenantId, source.publication.formId) : undefined
          const verification = await reserveDocumentVerificationCode(authority, tenantId, documentId)
          return { record, scope, provider, signer, selection, images, verification, verificationOrigin, template, overlayFile, enabled, logo, source }
        })
        if (!prepared || !storage) return
        const { record, scope, provider, signer, selection, images, verification, verificationOrigin, template, overlayFile, enabled, logo, source } = prepared
        const { model, fieldDefinitions, publication } = source
        const verificationUrl = verificationOrigin ? new URL('/v/' + verification, verificationOrigin).href : undefined
        const renderedDocument = await kernel.requests.run(scope, async () => {
          const { submissionId, templateId, templateVersion, fileId } = record
          const updated = await prepareDocumentModel(kernel.hooks, model, { id: templateId, version: templateVersion, kind: template.kind }, scope)
          signal.throwIfAborted()
          const output = { id: documentId, submissionId, templateId, templateVersion, fileId }
          async function finalize(result: Uint8Array, archival = false) {
            const finalized = await finalizeDocumentBytes(kernel.hooks, result, output, scope, archival)
            if (!template.sign || !signer) return { bytes: finalized }
            const bytes = await signDocumentBytes(kernel.configurations, tenantId, finalized, template.sign, signer, signal)
            return { bytes, signatureRecordedAt: new Date().toISOString() }
          }
          if (template.kind === 'overlay') {
            if (!overlayFile) throw new WfError('documents.not_found', 'The PDF source was not found')
            const result = await renderOverlayDocument(template, updated, source, selection, overlayFile, images, storage, signal,
              verificationUrl ? { verificationUrl } : undefined)
            return finalize(result)
          }
          if (!provider) throw new WfError('plugin.unavailable', 'PDF generation is unavailable')
          const displayBlocks = template.kind === 'auto' ? resolveDocumentDisplayBlocks(updated, selection, fieldDefinitions) : undefined
          const mediaIds = template.kind === 'designed' ? template.plan.publishedFileIds
            : [...(displayBlocks?.values() ?? [])].flatMap(block => block.kind === 'image' ? [block.fileId] : [])
          const published = mediaIds.length ? await database.withTenant(tenantId, tx => readPublishedDocumentImages(tx, tenantId, publication, mediaIds)) : []
          const loaded = await loadDocumentAssets([...(template.kind === 'designed' && logo ? [logo] : []), ...published, ...images], storage, signal)
          function pathsFor(records: readonly { readonly fileId: string }[]) {
            return new Map(records.flatMap(({ fileId }) => {
              const path = loaded.paths.get(fileId)
              return path ? [[fileId, path] as const] : []
            }))
          }
          const logoUrl = template.kind === 'auto' ? await loadDocumentHeaderLogo(logo, storage, signal) : undefined
          const printable = logoUrl ? { ...updated, tenant: { ...updated.tenant, logoUrl } } : updated
          const input = template.kind === 'designed'
            ? await buildDesignedPrintInput(template, updated, source, selection, kernel.registries, enabled,
              { loaded, published, submission: images, ...(logo && { logo }) }, signal, verificationUrl)
            : buildAutomaticPrintInput(printable, fieldDefinitions, { selection, ...(displayBlocks && { displayBlocks }), assets: loaded.assets,
              paths: pathsFor(images), publishedPaths: pathsFor(published) }, verificationUrl)
          const rendered = await provider.render(input, provider.configSchema.parse({}), signal)
          signal.throwIfAborted()
          const archival = template.kind === 'auto' && record.pdfa
          const archive = archival ? await archiveAutomaticPdf(rendered, await readFile(new URL('./assets/sRGB.icc', import.meta.url)), {
            createdAt: new Date(model.submission.createdAt), signal,
          }) : rendered
          return finalize(archive, archival)
        })
        signal.throwIfAborted()
        await transaction({ tenantId, requestId: documentId, actor: scope.actor, now: new Date() }, async (tx, authority) => {
          const [active] = await tx.query('SELECT id FROM core.document_render_jobs WHERE tenant_id = $1 AND id = $2 AND status = $3 FOR UPDATE',
            [tenantId, documentId, 'queued'])
          if (!active) return
          await workerScope(primary, tx, authority, job, record, true)
          if (signer && template.sign) await requireCurrentDocumentSigner(authority, kernel, tenantId, template.sign, signer)
          if (overlayFile) {
            const current = await readPdfSourceRecord(tx, tenantId, publication.formId, overlayFile.fileId, true)
            if (current.status !== 'clean' || current.sha256 !== overlayFile.sha256) {
              throw new WfError('conflict.stale', 'The PDF source has changed')
            }
          }
          const { bytes, signatureRecordedAt } = renderedDocument
          await publishDocumentOutput(tx, storage, { ...record, tenantId, documentId, verifyCode: verification,
            ...(signatureRecordedAt && { signatureRecordedAt }) }, bytes, signal, authority)
          await tx.query("UPDATE core.document_render_jobs SET status = 'ready', completed_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2",
            [tenantId, documentId])
          await sendReceiptRequest(tx, job, record.submissionId, record.receiptEmailEventId)
          await resumeWorkflowDocument(tx, record.workflow)
        })
      } catch (error) {
        if (signal.aborted || !(error instanceof WfError)) throw error
        if (error.code === 'document.signing_identity_unavailable') {
          await fail(job, 'signing_identity_unavailable')
          return
        }
        if (!terminal.has(error.code)) throw error
        await fail(job)
      }
    },
    async markExhausted(data: unknown) { await fail(jobPayload.parse(data)) },
  }
}

export function registerDocumentRenderRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return consumers.registerCore('core.document_render_requested', 'request-document', async ({ tenantId, subject }, { signal, jobQueue = queue }) => {
    if (!tenantId || subject.type !== 'document') return
    const data = jobPayload.parse({ tenantId, documentId: subject.id })
    signal.throwIfAborted()
    await jobQueue.send(queueName, data, { id: stableJobId('document-render', tenantId, data.documentId), singletonKey: data.documentId,
      deadLetter: failedQueue, expireInSeconds: 120, retryLimit: 2, retryDelay: 10, heartbeatSeconds: 30 })
  })
}

export function startDocumentRenderWorker(queue: WorkerJobQueue, job: ReturnType<typeof createDocumentRenderJob>, report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write: queueName, failed: failedQueue }, job, report)
}
