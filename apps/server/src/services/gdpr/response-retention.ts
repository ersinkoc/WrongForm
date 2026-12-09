import { v } from '@oxog/vld'
import { appendAudit, newId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, PluginJobQueue, SqlExecutor, WorkerJobQueue, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadIdSchema, uploadStagingKey, uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { blocksLegalHoldRemoval } from '../legal-hold/removal.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'

const name = 'core.retention.responses'
const batchSize = 100
const systemActor = { type: 'system', id: null } as const
const cronPayload = v.strictObject({ kind: v.literal('cron') })
const target = v.strictObject({ tenantId: tenantIdSchema, id: submissionIdSchema })
type Target = v.infer<typeof target>
const actionSchema = v.enum(['anonymize', 'delete'])
const policy = v.strictObject({
  formId: formIdSchema, publicationId: v.string(), action: actionSchema,
  afterDays: v.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
})
const runRecord = policy.extend({ cursor: respondentFileIdSchema.nullable() })
const pendingFile = v.strictObject({
  id: respondentFileIdSchema, adapter: v.string(), storageKey: v.string(), stagedUpload: uploadIdSchema.nullable(),
})
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

// Elapsed seconds keep the cutoff independent of the database session timezone.
const effectiveDays = `GREATEST(rule.days,
  CASE WHEN $4::text IS NULL THEN organization.response_retention_min_days ELSE $5::numeric END)`
const minimumDays = v.string().regex(/^[1-9][0-9]*$/u).nullable()
const eligible = `
  FROM core.submissions s
  JOIN core.tenants organization ON organization.id = s.tenant_id
  JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id
    AND f.status = 'published' AND f.deleted_at IS NULL
  JOIN core.form_versions p ON p.tenant_id = f.tenant_id AND p.form_id = f.id AND p.id = f.current_version_id
  CROSS JOIN LATERAL (
    SELECT p.schema #>> '{settings,retention,action}' AS action,
      CASE WHEN jsonb_typeof(p.schema #> '{settings,retention,afterDays}') = 'number'
        THEN (p.schema #>> '{settings,retention,afterDays}')::numeric END AS days
  ) rule
`
const expired = `
  rule.action IN ('anonymize', 'delete')
  AND rule.days BETWEEN 1 AND 9007199254740991 AND rule.days = trunc(rule.days)
  AND (rule.action = 'delete' OR s.anonymized_at IS NULL)
  AND EXTRACT(EPOCH FROM ($1::timestamptz - s.created_at)) >= ${effectiveDays} * 86400
  AND NOT EXISTS (SELECT 1 FROM core.gdpr_erase_targets e WHERE e.tenant_id = s.tenant_id AND e.submission_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM core.submission_retention_runs r WHERE r.tenant_id = s.tenant_id AND r.submission_id = s.id
    AND (r.completed_at IS NULL OR r.action = rule.action))
`
const ownedDocuments = `
  SELECT f.id FROM core.documents d JOIN core.files f
    ON f.tenant_id = d.tenant_id AND f.id = d.file_id AND f.owner_type = 'document' AND f.owner_id = d.id
  WHERE d.tenant_id = $1 AND d.submission_id = $2
`

async function hasDocuments(tx: SqlExecutor) {
  const [row] = await tx.query("SELECT to_regclass('core.documents') IS NOT NULL AS installed")
  return row?.installed === true
}

async function startRun(tx: SqlExecutor, authority: SqlExecutor, { tenantId, id }: Target, cutoff: Date, minimum: string | null) {
  await tx.query('SELECT core.lock_submissions_for_redaction($1, ARRAY[$2::text])', [tenantId, id])
  // Read the active publication in a fresh snapshot after any in-flight publication commits.
  await tx.query(`
    SELECT f.id FROM core.forms f JOIN core.submissions s ON s.tenant_id = f.tenant_id AND s.form_id = f.id
    WHERE s.tenant_id = $1 AND s.id = $2 FOR NO KEY UPDATE OF f
  `, [tenantId, id])
  const [stored] = await tx.query(`
    SELECT f.id AS "formId", p.id AS "publicationId", rule.action, ${effectiveDays}::float8 AS "afterDays" ${eligible}
    WHERE s.tenant_id = $2 AND s.id = $3 AND ${expired}
  `, [cutoff, tenantId, id, tx === authority ? null : tenantId, minimum])
  if (!stored) return false
  const { formId, publicationId, action, afterDays } = policy.parse(stored)
  if (await blocksLegalHoldRemoval(tx, { tenantId, formId, submissionId: id }, systemActor, 'response_retention', authority)) return false
  await tx.query('SELECT core.redact_submissions($1, ARRAY[$2::text])', [tenantId, id])
  if (action === 'delete') {
    await tx.query('UPDATE core.submissions SET deleted_at = COALESCE(deleted_at, statement_timestamp()) WHERE tenant_id = $1 AND id = $2', [tenantId, id])
    if (await hasDocuments(tx)) {
      await tx.query(`UPDATE core.files SET status = 'deleted', name = 'document', sha256 = NULL, scan = NULL, meta = '{}'
        WHERE tenant_id = $1 AND id IN (${ownedDocuments})`, [tenantId, id])
      await tx.query(`UPDATE core.documents SET revoked_at = COALESCE(revoked_at, statement_timestamp()) WHERE tenant_id = $1 AND submission_id = $2`,
        [tenantId, id])
    }
  }
  await tx.query(`
    INSERT INTO core.submission_retention_runs (tenant_id, submission_id, form_id, publication_id, action, after_days)
    VALUES ($1,$2,$3,$4,$5,$6)
  `, [tenantId, id, formId, publicationId, action, afterDays])
  return true
}

type RetentionLock = 'NO KEY UPDATE' | 'SHARE'

async function readTenantPolicy(tx: SqlExecutor, tenantId: string, placement: string, lock: RetentionLock) {
  const [tenant] = await tx.query(`SELECT response_retention_min_days::text AS minimum FROM core.tenants
    WHERE id = $1 AND status = 'active' AND db_target = $2 FOR ${lock}`, [tenantId, placement])
  if (tenant) return minimumDays.parse(tenant.minimum)
}

async function assignedOwner(tx: SqlExecutor, tenantId: string, reference: string) {
  const [owner] = await tx.query(`SELECT owner.tenant_id FROM core.dedicated_database_owner owner
    JOIN core.tenants t ON t.id = owner.tenant_id AND t.status = 'active'
    WHERE owner.tenant_id = $1 AND owner.target_ref = $2 FOR SHARE OF owner, t`, [tenantId, reference])
  return owner !== undefined
}

async function nextFile(tx: SqlExecutor, { tenantId, id }: Target, cursor: string | null, documents: boolean) {
  const [row] = await tx.query(`
    SELECT f.id, f.adapter, f.storage_key AS "storageKey",
      CASE WHEN u.staged_deleted_at IS NULL THEN u.id END AS "stagedUpload"
    FROM core.files f LEFT JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id
    WHERE f.tenant_id = $1 AND f.status = 'deleted' AND f.id > $3 AND (
      (f.owner_type = 'submission' AND f.owner_id = $2) ${documents ? `OR f.id IN (${ownedDocuments})` : ''}
    ) ORDER BY f.id LIMIT 1
  `, [tenantId, id, cursor ?? ''])
  return row && pendingFile.parse(row)
}

async function removeResponse(tx: SqlExecutor, { tenantId, id }: Target, documents: boolean) {
  await tx.query('SELECT id FROM core.submissions WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [tenantId, id])
  const documentFiles = documents ? await tx.query(ownedDocuments, [tenantId, id]) : []
  const files = [tenantId, id, documentFiles.map(row => respondentFileIdSchema.parse(row.id))] as const
  const [unexpected] = await tx.query(`
    SELECT id FROM core.files WHERE tenant_id = $1 AND status <> 'deleted'
      AND ((owner_type = 'submission' AND owner_id = $2) OR id = ANY($3::text[])) LIMIT 1
  `, files)
  if (unexpected) throw new WfError('conflict.retention_files_changed', 'Files were added during response retention')
  if (documents) await tx.query('DELETE FROM core.documents WHERE tenant_id = $1 AND submission_id = $2', [tenantId, id])
  await tx.query(`
    DELETE FROM core.uploads u USING core.files f WHERE f.tenant_id = $1 AND u.tenant_id = $1 AND u.file_id = f.id
      AND ((f.owner_type = 'submission' AND f.owner_id = $2) OR f.id = ANY($3::text[]))
  `, files)
  await tx.query(`
    DELETE FROM core.files WHERE tenant_id = $1 AND ((owner_type = 'submission' AND owner_id = $2) OR id = ANY($3::text[]))
  `, files)
  await tx.query('DELETE FROM core.submission_events WHERE tenant_id = $1 AND submission_id = $2', [tenantId, id])
  await tx.query('DELETE FROM core.submissions WHERE tenant_id = $1 AND id = $2', [tenantId, id])
}

export function createResponseRetentionJob({ database, kernel, storage, report, assignment }: {
  readonly database: Pick<DatabasePools, 'withPlatform'>
  readonly kernel: Pick<WrongformKernel, 'events'>
  readonly storage: UploadStorageSelection | undefined
  readonly report: () => void
  readonly assignment?: TenantJobAssignment
}) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Response retention requires a transactional outbox')

  function currentPlacement<Result>(tenantId: string, lock: RetentionLock,
    run: (tx: SqlExecutor, authority: SqlExecutor, minimum: string | null) => Promise<Result>) {
    if (!assignment) return database.withPlatform('jobs', async tx => {
      const minimum = await readTenantPolicy(tx, tenantId, 'shared', lock)
      if (minimum !== undefined) return run(tx, tx, minimum)
    })
    if (tenantId !== assignment.tenantId) return Promise.resolve(undefined)
    const { reference, primary } = assignment
    return primary.withPlatform('jobs', async authority => {
      const minimum = await readTenantPolicy(authority, tenantId, 'dedicated:' + reference, lock)
      if (minimum === undefined) return
      return database.withPlatform('jobs', async tx => {
        if (await assignedOwner(tx, tenantId, reference)) return run(tx, authority, minimum)
      })
    })
  }

  const apply = async (candidate: Target, cutoff: Date, signal: AbortSignal) => {
    const { tenantId, id } = candidate
    const started = await currentPlacement(tenantId, 'NO KEY UPDATE', async (tx, authority, minimum) => {
      const [pending] = await tx.query(`SELECT action FROM core.submission_retention_runs
        WHERE tenant_id = $1 AND submission_id = $2 AND completed_at IS NULL`, [tenantId, id])
      signal.throwIfAborted()
      return pending !== undefined || startRun(tx, authority, candidate, cutoff, minimum)
    })
    if (!started) return

    for (;;) {
      signal.throwIfAborted()
      const more = await currentPlacement(tenantId, 'SHARE', async (tx, authority) => {
        const [row] = await tx.query(`
          SELECT action, form_id AS "formId", publication_id AS "publicationId", after_days::float8 AS "afterDays", file_cursor AS cursor
          FROM core.submission_retention_runs WHERE tenant_id = $1 AND submission_id = $2 AND completed_at IS NULL FOR UPDATE
        `, [tenantId, id])
        if (!row) return false
        const { action, formId, publicationId, afterDays, cursor } = runRecord.parse(row)
        if (await blocksLegalHoldRemoval(tx, { tenantId, formId, submissionId: id }, systemActor, 'response_retention', authority)) return false
        const documents = action === 'delete' && await hasDocuments(tx)
        const file = await nextFile(tx, candidate, cursor, documents)
        signal.throwIfAborted()
        if (file) {
          const driver = storage && uploadStorageFor(storage, file.adapter)?.driver
          if (!driver) throw new WfError('plugin.unavailable', 'Private attachment storage is unavailable')
          await driver.delete(file.storageKey)
          if (file.stagedUpload) await driver.delete(uploadStagingKey({ storageKey: file.storageKey, id: file.stagedUpload }))
          signal.throwIfAborted()
          if (file.stagedUpload) await tx.query(`
            UPDATE core.uploads SET staged_deleted_at = statement_timestamp() WHERE tenant_id = $1 AND id = $2 AND file_id = $3
          `, [tenantId, file.stagedUpload, file.id])
          await tx.query(`
            UPDATE core.submission_retention_runs SET file_cursor = $4
            WHERE tenant_id = $1 AND submission_id = $2 AND action = $3
          `, [tenantId, id, action, file.id])
          return true
        }

        if (action === 'delete') await removeResponse(tx, candidate, documents)
        else await tx.query(`
          INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor)
          VALUES ($1,$2,$3,'anonymized','{"type":"system","id":null}')
        `, [newId('evt'), tenantId, id])
        await tx.query(`
          UPDATE core.submission_retention_runs SET completed_at = clock_timestamp(), file_cursor = NULL
          WHERE tenant_id = $1 AND submission_id = $2 AND action = $3
        `, [tenantId, id, action])
        const actor = { kind: 'system' } as const
        const events = outbox.bind(tx, { tenantId, requestId: id, actor, now: new Date() })
        const subject = { type: 'submission', id }
        await events.emit(action === 'delete' ? 'submission.deleted' : 'submission.anonymized', { formId }, { subject })
        const data = { formId, publicationId, action, afterDays }
        const event = await events.emit('submission.retention_completed', data, { subject })
        if (tx === authority) await appendAudit(tx, { tenantId, actor: { type: 'system', id: null }, action: event.type, subject, data,
          occurredAt: event.occurredAt, sourceEventId: event.id })
        return false
      })
      if (!more) return
    }
  }

  return async (signal: AbortSignal) => {
    signal.throwIfAborted()
    const [clock] = await database.withPlatform('jobs', tx => tx.query('SELECT statement_timestamp() AS cutoff'))
    const cutoff = v.date().parse(clock?.cutoff)
    let after = ''
    for (;;) {
      signal.throwIfAborted()
      const discover = (tx: SqlExecutor, minimum: string | null) => tx.query(`
        SELECT candidate.id, candidate."tenantId" FROM (
          SELECT s.id, s.tenant_id AS "tenantId" ${eligible}
          WHERE s.id > $2 AND ($4::text IS NULL OR s.tenant_id = $4) AND ${expired}
          UNION ALL
          SELECT r.submission_id, r.tenant_id FROM core.submission_retention_runs r
          WHERE r.submission_id > $2 AND ($4::text IS NULL OR r.tenant_id = $4) AND r.completed_at IS NULL
        ) candidate
        JOIN core.tenants t ON t.id = candidate."tenantId" AND t.status = 'active'
          AND ($4::text IS NOT NULL OR t.db_target = 'shared')
        ORDER BY candidate.id LIMIT $3
      `, [cutoff, after, batchSize, assignment?.tenantId ?? null, minimum])
      const rows = assignment
        ? await currentPlacement(assignment.tenantId, 'SHARE', (tx, _, minimum) => discover(tx, minimum))
        : await database.withPlatform('jobs', tx => discover(tx, null))
      if (!rows) return
      for (const raw of rows) {
        const candidate = target.parse(raw)
        after = candidate.id
        signal.throwIfAborted()
        try {
          await apply(candidate, cutoff, signal)
        } catch {
          signal.throwIfAborted()
          report()
        }
      }
      if (rows.length < batchSize) return
    }
  }
}

export async function startResponseRetentionWorker(queue: Queue, run: ReturnType<typeof createResponseRetentionJob>) {
  await queue.ensureQueue(name)
  await queue.configureCron(name, '0 6 * * *', 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    await run(signal)
  })
}
