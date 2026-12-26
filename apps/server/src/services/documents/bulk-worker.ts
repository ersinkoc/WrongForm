import { v } from '@oxog/vld'
import { responseDocumentIdSchema } from '@wrongform/builder-core/query'
import { stableJobId, WfError } from '@wrongform/kernel'
import type { DatabasePools, EventConsumers, ExportFile, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { verifyAttachment } from '../exports/attachments.js'
import { resolveExportFormat } from '../exports/render-output.js'
import { startArchiveJobWorker } from '../exports/response-worker.js'
import { stageExport } from '../exports/staging.js'
import { storeCanonicalFile } from '../files/canonical-file.js'
import { uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { documentBatchJobPayload, documentBatchMemberPage, readDocumentBatch, readDocumentBatchFiles, requireDocumentBatchCurrent } from './bulk-records.js'
import type { DocumentBatchJob, DocumentBatchRecord } from './bulk-records.js'
import { mergePdfDocuments } from './bulk-pdf.js'
import { loadDocumentBatchForm } from './bulk-request.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { requireStorageCapacity } from '../tenancy/tenant-usage.js'
import { maxDocumentPdfBytes } from './pdf-bytes.js'
import { requireDocumentJobScope } from './render-jobs.js'
import type { createDocumentRenderJob } from './render-jobs.js'

const queueName = 'core.document-batch.write'
const failedQueue = 'core.document-batch.fail'
const lostSource = () => new WfError('conflict.stale', 'A response or document changed during generation')
const archiveFileMissing = () => new WfError('document.storage_incomplete', 'The document batch could not be stored')
const batchUnavailable = () => new WfError('plugin.unavailable', 'Private document storage is unavailable')
const memberRow = v.strictObject({ id: responseDocumentIdSchema, position: v.number().int().positive(), status: v.enum(['queued', 'ready', 'failed']) })

async function requireBatchAccess(database: Pick<DatabasePools, 'withPlatform'>, tx: SqlExecutor, authority: SqlExecutor,
  tenantId: string, record: DocumentBatchRecord) {
  const { actor, id: requestId, formId, workspaceId } = record
  const origin = { tenantId, actor, requestId, locale: 'en', now: new Date() }
  const scope = await requireDocumentJobScope(database, authority, origin)
  const form = await loadDocumentBatchForm(tx, scope, formId, true, authority)
  if (form.workspaceId !== workspaceId) throw lostSource()
  return form
}

export function createDocumentBatchJob({ database, kernel, storage, render, assignment }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>
  readonly storage: UploadStorageSelection | undefined
  readonly render: Pick<ReturnType<typeof createDocumentRenderJob>, 'handle'>
  readonly assignment?: TenantJobAssignment
}) {
  const primary = assignment?.primary ?? database
  const transaction = <Result>(tenantId: string, run: (tx: SqlExecutor, authority: SqlExecutor) => Promise<Result>, allowSuspended = false) =>
    withTenantJobPlacement(database, assignment, tenantId, run, allowSuspended)
  const fail = ({ tenantId, batchId }: DocumentBatchJob) => transaction(tenantId, async tx => {
    await tx.query(`UPDATE core.document_bulk_jobs SET status = 'failed', completed_at = clock_timestamp()
      WHERE tenant_id = $1 AND id = $2 AND status = 'queued'`, [tenantId, batchId])
  }, true)
  const terminal = new Set(['auth.forbidden', 'forms.not_found', 'workspace.not_found', 'tenant.not_found', 'tenant.suspended', 'conflict.stale', 'validation.document_bulk', 'quota.storage'])

  async function renderMembers({ tenantId, batchId }: DocumentBatchJob, total: number, signal: AbortSignal) {
    let rendered = 0
    while (rendered < total) {
      signal.throwIfAborted()
      const members = await database.withTenant(tenantId, tx => tx.query(`
        SELECT id, status, bulk_position AS position FROM core.document_render_jobs WHERE tenant_id = $1 AND bulk_id = $2
          AND bulk_position > $3 ORDER BY bulk_position LIMIT ${documentBatchMemberPage}`, [tenantId, batchId, rendered]))
      if (members.length === 0) throw lostSource()
      for (const raw of members) {
        signal.throwIfAborted()
        const member = memberRow.parse(raw)
        if (member.position !== rendered + 1 || member.status === 'failed') throw lostSource()
        if (member.status === 'queued') await render.handle({ tenantId, documentId: member.id }, signal)
        rendered++
      }
    }
  }

  async function* readFiles(tenantId: string, record: DocumentBatchRecord, selected: UploadStorageSelection, signal: AbortSignal): AsyncGenerator<ExportFile> {
    let read = 0
    while (read < record.total) {
      signal.throwIfAborted()
      const sources = await database.withTenant(tenantId, tx => readDocumentBatchFiles(tx, tenantId, record, read))
      if (sources.length === 0) throw lostSource()
      for (const file of sources) {
        signal.throwIfAborted()
        if (file.position !== read + 1 || file.size > maxDocumentPdfBytes) throw lostSource()
        const driver = uploadStorageFor(selected, file.adapter)?.driver
        if (!driver) throw batchUnavailable()
        const body = await driver.get(file.storageKey)
        yield { filename: file.name, body: verifyAttachment(body, file, signal) }
        read++
      }
    }
  }

  return {
    async handle(data: unknown, signal: AbortSignal) {
      const job = documentBatchJobPayload.parse(data)
      const { tenantId, batchId } = job
      signal.throwIfAborted()
      try {
        const prepared = await transaction(tenantId, async (tx, authority) => {
          const record = await readDocumentBatch(tx, job)
          if (record?.status !== 'queued') return
          await requireBatchAccess(primary, tx, authority, tenantId, record)
          const zip = record.merge ? undefined : resolveExportFormat(kernel, await effectivePluginInstallations(authority, tenantId), 'zip')
          return { record, zip }
        })
        if (!prepared) return
        if (!storage) throw batchUnavailable()
        const { record, zip } = prepared
        await renderMembers(job, record.total, signal)

        await stageExport(signal, async out => {
          const files = readFiles(tenantId, record, storage, signal)
          if (zip) {
            await zip.write({ columns: [], rows: (async function* () { yield* [] })(), files, options: { filesOnly: true } }, out)
            return
          }
          async function* pdfs() {
            for await (const file of files) yield new Uint8Array(await new Response(file.body).arrayBuffer())
          }
          const writer = out.getWriter()
          try {
            for await (const bytes of mergePdfDocuments(pdfs(), signal)) await writer.write(bytes)
            await writer.close()
          } finally { writer.releaseLock() }
        }, async ({ body, size }) => {
          const mime = zip ? 'application/zip' : 'application/pdf'
          const extension = zip ? 'zip' : 'pdf'
          const month = record.requestedAt.toISOString().slice(0, 7).replace('-', '/')
          const storageKey = `t/${tenantId}/${month}/${record.fileId}`
          let attempted = false
          try {
            await transaction(tenantId, async (tx, authority) => {
              if ((await readDocumentBatch(tx, job, true))?.status !== 'queued') return
              attempted = true
              const sha256 = await storeCanonicalFile(storage.driver, { storageKey, size, mime }, body)
              if ((await storage.driver.head(storageKey))?.size !== size) throw archiveFileMissing()
              signal.throwIfAborted()
              // Verify the live sources after uploading, so the transfer holds no locks on the form or responses.
              const form = await requireBatchAccess(primary, tx, authority, tenantId, record)
              await requireDocumentBatchCurrent(tx, tenantId, record)
              signal.throwIfAborted()
              await requireStorageCapacity(tx, authority, tenantId, size)
              await tx.query(`INSERT INTO core.files (id, tenant_id, adapter, storage_key, name, mime, size, sha256, status, owner_type, owner_id)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'clean','document_bulk',$9)`,
              [record.fileId, tenantId, storage.name, storageKey, form.slug + '-documents.' + extension, mime, size, sha256, batchId])
              await tx.query(`UPDATE core.document_bulk_jobs SET status = 'ready', completed_at = clock_timestamp()
                WHERE tenant_id = $1 AND id = $2`, [tenantId, batchId])
            })
          } catch (error) {
            if (attempted) await transaction(tenantId, async tx => {
              if ((await readDocumentBatch(tx, job, true))?.status !== 'ready') await storage.driver.delete(storageKey)
            }, true).catch(() => undefined)
            throw error
          }
        })
      } catch (error) {
        if (signal.aborted || !(error instanceof WfError) || !terminal.has(error.code)) throw error
        await fail(job)
      }
    },
    markExhausted(data: unknown) { return fail(documentBatchJobPayload.parse(data)) },
  }
}

export function registerDocumentBatchRequests(consumers: EventConsumers, queue: Pick<PluginJobQueue, 'send'>) {
  return consumers.registerCore('core.document_bulk_requested', 'request-document-batch', async ({ tenantId, subject }, { signal, jobQueue = queue }) => {
    if (!tenantId || subject.type !== 'document_batch') return
    const data = documentBatchJobPayload.parse({ tenantId, batchId: subject.id })
    signal.throwIfAborted()
    await jobQueue.send(queueName, data, { id: stableJobId('document-batch', tenantId, data.batchId), singletonKey: data.batchId,
      deadLetter: failedQueue, expireInSeconds: 7_200, retryLimit: 2, retryDelay: 15, heartbeatSeconds: 60 })
  })
}

export function startDocumentBatchWorker(queue: WorkerJobQueue, job: ReturnType<typeof createDocumentBatchJob>, report: (stage: 'write' | 'fail') => void) {
  return startArchiveJobWorker(queue, { write: queueName, failed: failedQueue }, job, report)
}
