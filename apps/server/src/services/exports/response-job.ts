import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { privacyErasureRevision, requireCurrentErasureRevision } from '../gdpr/erasure-revision.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import type { FormScope } from '../forms/form-access.js'
import { exportFormatSchema, exportJobPayload, exportQuerySchema, exportRetentionMs } from './export-query.js'
import type { ExportJobPayload } from './export-query.js'
import { requireExportJobAccess } from './job-access.js'
import { renderResponseExport } from './render-output.js'
import { exportTransformerLock } from '../scripts/export-row-transformer.js'

type JobKernel = Pick<WrongformKernel, 'events' | 'registries' | 'isCurrentPlugin' | 'requests'>
interface ExportJobOptions {
  readonly database: DatabasePools
  readonly kernel: JobKernel
  readonly storage: UploadStorageSelection | undefined
  readonly progress: boolean
  readonly now?: () => Date
  readonly report: (stage: 'cleanup') => void
}

const jobRow = v.strictObject({
  formId: v.string(), versionId: v.string(), format: exportFormatSchema, locale: v.string(),
  query: exportQuerySchema.extend({ transform: exportTransformerLock.exactOptional() }),
  latestNumber: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  actor: v.strictObject({ kind: v.enum(['user', 'apiKey']), id: v.string() }),
})

function finalFailure(error: unknown): string | undefined {
  if (!(error instanceof WfError)) return
  const { code } = error
  switch (code) {
    case 'auth.forbidden': case 'tenant.suspended': case 'tenant.not_found': case 'forms.not_found':
    case 'plugin.unavailable': case 'validation.export_files': case 'validation.export_columns': case 'validation.submission_query':
    case 'export.transform_failed':
      return code
  }
}

async function failExport(tx: SqlExecutor, job: ExportJobPayload, code: string, attempt: string | null = null) {
  await tx.query(`
    UPDATE core.exports SET status = 'failed', attempt_id = NULL, failure_code = $3,
      updated_at = clock_timestamp(), completed_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 AND status IN ('queued', 'running') AND ($4::text IS NULL OR attempt_id = $4)
  `, [job.tenantId, job.exportId, code, attempt])
}

export function createResponseExportJob({ database, kernel, storage, progress, now = () => new Date(), report }: ExportJobOptions) {
  const { outbox: transactionalEvents } = kernel.events
  if (!transactionalEvents) throw new WfError('server.infrastructure_unavailable', 'Export completion requires the event outbox')
  const outbox = transactionalEvents

  async function claim(job: ExportJobPayload, attempt: string, startedAt: Date) {
    return database.withTenant(job.tenantId, async tx => {
      const [row] = await tx.query(`
        SELECT form_id AS "formId", form_version_id AS "versionId", format, locale, query,
          latest_number::float8 AS "latestNumber", jsonb_build_object('kind', requested_by_kind, 'id', requested_by) AS actor
        FROM core.exports WHERE tenant_id = $1 AND id = $2 AND status IN ('queued','running') FOR UPDATE
      `, [job.tenantId, job.exportId])
      if (!row) return
      const record = jobRow.parse(row)
      const scope: Omit<FormScope, 'permissions'> = { tenantId: job.tenantId, requestId: job.exportId,
        now: startedAt, actor: record.actor, locale: record.locale }
      try {
        const access = await requireExportJobAccess(database, tx, scope, record.formId)
        await tx.query(`UPDATE core.exports SET status = 'running', attempt_id = $3, processed_count = 0,
          updated_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2`, [job.tenantId, job.exportId, attempt])
        return { record, access, scope, erasureRevision: await privacyErasureRevision(tx, job.tenantId) }
      } catch (error) {
        const code = finalFailure(error)
        if (!code) throw error
        await failExport(tx, job, code)
      }
    })
  }

  async function handle(data: unknown, signal: AbortSignal): Promise<void> {
    const job = exportJobPayload.parse(data)
    const { tenantId, exportId } = job
    const startedAt = now()
    const fileId = newId('fil')
    signal.throwIfAborted()
    const claimed = await claim(job, fileId, startedAt)
    if (!claimed) return
    const { record, access, scope, erasureRevision } = claimed
    const storageKey = `t/${tenantId}/${startedAt.toISOString().slice(0, 7).replace('-', '/')}/${fileId}`
    let published = false
    try {
      if (!storage) throw new WfError('plugin.unavailable', 'Private export storage is unavailable')
      const onPage = async (count: number) => {
        if (!progress || count % 1_000 !== 0) return
        const current = await database.withTenant(tenantId, async tx => tx.query(`
          UPDATE core.exports SET processed_count = $4, updated_at = clock_timestamp()
          WHERE tenant_id = $1 AND id = $2 AND status = 'running' AND attempt_id = $3 RETURNING id
        `, [tenantId, exportId, fileId, count]))
        if (!current.length) throw new WfError('export.stale_attempt', 'A different execution owns this export')
      }
      const { ids, repeat, bom, includeFiles, transform } = record.query
      const output = await kernel.requests.run({ ...scope, permissions: access.permissions }, () => renderResponseExport(database, kernel, storage, {
        ...record, tenantId, workspaceId: access.form.workspaceId, signal, storageKey, onPage,
        ...(ids && { ids }), ...(repeat && { repeat }), ...(bom !== undefined && { bom }), ...(includeFiles !== undefined && { includeFiles }),
        ...(transform && { transform }),
      }))
      signal.throwIfAborted()
      const completedAt = now()
      published = await outbox.transaction({ tenantId, requestId: exportId, actor: { kind: 'system' }, now: completedAt }, async tx => {
        const [current] = await tx.query(`SELECT id FROM core.exports
          WHERE tenant_id = $1 AND id = $2 AND status = 'running' AND attempt_id = $3 FOR UPDATE`, [tenantId, exportId, fileId])
        if (!current) return false
        const latest = await requireExportJobAccess(database, tx, { ...scope, now: completedAt }, record.formId)
        if (latest.form.workspaceId !== access.form.workspaceId) throw new WfError('auth.forbidden', 'The form workspace has changed')
        await requireCurrentErasureRevision(tx, tenantId, erasureRevision)
        signal.throwIfAborted()
        const expiresAt = new Date(completedAt.getTime() + exportRetentionMs)
        await tx.query(`
          INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,created_at,expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'clean','export',$9,$10,$11)
        `, [fileId, tenantId, storage.name, storageKey, `${latest.form.slug}-${completedAt.toISOString().slice(0, 10)}.${output.extension}`, output.mime, output.size,
          output.sha256, exportId, completedAt, expiresAt])
        await tx.query(`
          UPDATE core.exports SET status = 'ready', attempt_id = NULL, file_id = $3, row_count = $4, processed_count = $5,
            updated_at = $6, completed_at = $6 WHERE tenant_id = $1 AND id = $2
        `, [tenantId, exportId, fileId, output.rowCount, output.processedCount, completedAt])
        await tx.emit('export.completed', { fileId, rowCount: output.rowCount }, { subject: { type: 'export', id: exportId } })
        signal.throwIfAborted()
        return true
      })
    } catch (error) {
      if (signal.aborted) throw error
      if (error instanceof WfError && error.code === 'export.stale_attempt') return
      const code = finalFailure(error)
      if (!code) throw error
      await database.withTenant(tenantId, tx => failExport(tx, job, code, fileId))
    } finally {
      if (!published && storage) {
        try {
          const referenced = await database.withTenant(tenantId, async tx => {
            const [current] = await tx.query('SELECT file_id FROM core.exports WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, exportId])
            return current?.file_id === fileId
          })
          if (!referenced) await storage.driver.delete(storageKey)
        } catch { report('cleanup') }
      }
    }
  }

  return {
    handle,
    markExhausted(data: unknown) {
      const job = exportJobPayload.parse(data)
      return database.withTenant(job.tenantId, tx => failExport(tx, job, 'export.write_failed'))
    },
  }
}
