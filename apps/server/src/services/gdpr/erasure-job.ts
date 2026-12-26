import { v } from '@oxog/vld'
import { privacyRequestIdSchema } from '@wrongform/builder-core'
import { appendAudit, newId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import { uploadIdSchema, uploadStagingKey, uploadStorageFor } from '../files/upload-records.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { hasPrivacyErasureHold, recordPrivacyErasureHold } from '../legal-hold/erasure.js'
import { lockHoldSubjects } from '../legal-hold/subject-lock.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { requireTenantJobIdentity } from '../tenancy/job-identity.js'
import { currentTenantPermissions, requireActiveTenant } from '../tenancy/tenant-management.js'
import type { ManagementScope } from '../tenancy/tenant-management.js'

export const privacyErasurePayload = v.strictObject({
  tenantId: tenantIdSchema, requestId: privacyRequestIdSchema, eventId: v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u),
})
type Job = v.infer<typeof privacyErasurePayload>
const processing = v.strictObject({ userId: v.string().min(1), applied: v.boolean(), cursor: respondentFileIdSchema.nullable() })
const pendingFile = v.strictObject({
  id: respondentFileIdSchema, adapter: v.string(), storageKey: v.string(), stagedUpload: uploadIdSchema.nullable(),
})
const redactedResponse = v.strictObject({ id: v.string(), formId: v.string() })
const permissions = { tenant: new Set(['gdpr:manage']), workspaces: new Map() }
const accessFailures = new Set(['auth.forbidden', 'tenant.suspended', 'tenant.not_found'])

async function stillShared(tx: SqlExecutor, tenantId: string, write = false): Promise<boolean> {
  const [tenant] = await tx.query(`SELECT db_target FROM core.tenants WHERE id = $1 FOR ${write ? 'NO KEY UPDATE' : 'SHARE'}`, [tenantId])
  return tenant?.db_target === 'shared'
}

async function lockedRequest(tx: SqlExecutor, { tenantId, requestId, eventId }: Job) {
  const [stored] = await tx.query(`
    SELECT prepared_by AS "userId", erase_applied_at IS NOT NULL AS applied, erase_file_cursor AS cursor
    FROM core.gdpr_requests WHERE tenant_id = $1 AND id = $2 AND erase_event_id = $3
      AND kind = 'erase' AND status = 'processing' AND prepared_by_kind = 'user' FOR UPDATE
  `, [tenantId, requestId, eventId])
  return stored && processing.parse(stored)
}

async function fail(tx: SqlExecutor, { tenantId, requestId, eventId }: Job) {
  await tx.query(`
    UPDATE core.gdpr_requests SET status = 'failed', completed_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 AND erase_event_id = $3 AND kind = 'erase' AND status = 'processing'
  `, [tenantId, requestId, eventId])
}

async function stopForHold(tx: SqlExecutor, authority: SqlExecutor, job: Job, userId: string) {
  if (!await hasPrivacyErasureHold(tx, job.tenantId, job.requestId)) return false
  await recordPrivacyErasureHold(authority, job.tenantId, job.requestId, userId)
  await fail(tx, job)
  return true
}

async function recordAnonymized(tx: OutboxTransaction, { tenantId, requestId }: Job, userId: string) {
  let after = ''
  for (;;) {
    const rows = await tx.query(`
      SELECT s.id, s.form_id AS "formId" FROM core.gdpr_erase_targets e JOIN core.submissions s
        ON s.tenant_id = e.tenant_id AND s.id = e.submission_id
      WHERE e.tenant_id = $1 AND e.request_id = $2 AND e.submission_id > $3 ORDER BY e.submission_id LIMIT 200
    `, [tenantId, requestId, after])
    for (const raw of rows) {
      const { id, formId } = redactedResponse.parse(raw)
      await tx.query(`
        INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor)
        VALUES ($1,$2,$3,'anonymized',$4::jsonb)
      `, [newId('evt'), tenantId, id, { type: 'user', id: userId }])
      await tx.emit('submission.anonymized', { formId }, { subject: { type: 'submission', id } })
      after = id
    }
    if (rows.length < 200) return
  }
}

export function createPrivacyErasureJob({ database, kernel, storage, assignment }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'events'>
  readonly storage: UploadStorageSelection | undefined
  readonly assignment?: TenantJobAssignment
}) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Privacy erasure requires a transactional outbox')

  const primary = assignment?.primary ?? database

  async function requireAccess(tx: SqlExecutor, job: Job, userId: string) {
    const scope: ManagementScope = { tenantId: job.tenantId, actor: { kind: 'user', id: userId }, now: new Date(),
      requestId: job.requestId, permissions }
    await requireTenantJobIdentity(primary, tx, scope)
    if (!(await currentTenantPermissions(tx, scope)).has('gdpr:manage')) {
      throw new WfError('auth.forbidden', 'The organization’s privacy permission is required')
    }
  }

  const transaction = <Result>(job: Job, write: boolean,
    run: (tx: OutboxTransaction, authority: SqlExecutor) => Promise<Result>,
    afterTargetCommit?: (authority: SqlExecutor, result: Result) => Promise<void>,
    activeOnly = true) => {
    const { tenantId, requestId } = job
    const origin = { tenantId, requestId, actor: { kind: 'system' } as const, now: new Date() }
    if (!assignment) return outbox.transaction(origin, async tx => {
      if (await stillShared(tx, tenantId, write)) return run(tx, tx)
    })
    if (tenantId !== assignment.tenantId) return Promise.resolve(undefined)
    const lock = write ? 'NO KEY UPDATE' : 'SHARE'
    const statusFilter = activeOnly ? " AND status = 'active'" : ''
    const joinStatus = activeOnly ? " AND t.status = 'active'" : ''
    return primary.withTenant(tenantId, async authority => {
      const [tenant] = await authority.query(`SELECT id FROM core.tenants
        WHERE id = $1 AND db_target = $2${statusFilter} FOR ${lock}`, [tenantId, 'dedicated:' + assignment.reference])
      if (!tenant) return
      const result = await database.withPlatform('jobs', async tx => {
        const [owner] = await tx.query(`SELECT owner.tenant_id FROM core.dedicated_database_owner owner
          JOIN core.tenants t ON t.id = owner.tenant_id${joinStatus}
          WHERE owner.tenant_id = $1 AND owner.target_ref = $2 FOR SHARE OF owner, t`, [tenantId, assignment.reference])
        if (!owner) return
        await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
        return run(outbox.bind(tx, origin), authority)
      })
      if (result !== undefined) await afterTargetCommit?.(authority, result)
      return result
    })
  }

  function failCurrent(job: Job) {
    return transaction(job, false, tx => fail(tx, job), undefined, false)
  }

  return {
    async handle(input: unknown, signal: AbortSignal) {
      const job = privacyErasurePayload.parse(input)
      const { tenantId, requestId, eventId } = job
      try {
        signal.throwIfAborted()
        const applied = await transaction(job, true, async (tx, authority) => {
          await requireActiveTenant(authority, tenantId, true)
          const current = await lockedRequest(tx, job)
          if (!current) return false
          await requireAccess(authority, job, current.userId)
          if (!current.applied) {
            const targets = await tx.query('SELECT submission_id AS id FROM core.gdpr_erase_targets WHERE tenant_id = $1 AND request_id = $2',
              [tenantId, requestId])
            await lockHoldSubjects(tx, tenantId, targets.map(row => String(row.id)))
          }
          if (await stopForHold(tx, authority, job, current.userId)) return false
          if (current.applied) return true
          signal.throwIfAborted()
          const [row] = assignment
            ? await tx.query('SELECT core.apply_assigned_privacy_erasure($1,$2,$3,$4,$5) AS applied',
              [tenantId, requestId, eventId, assignment.reference, current.userId])
            : await tx.query('SELECT core.apply_privacy_erasure($1,$2,$3) AS applied', [tenantId, requestId, eventId])
          if (row?.applied !== true) { await fail(tx, job); return false }
          await recordAnonymized(tx, job, current.userId)
          signal.throwIfAborted()
          return true
        }, async (authority, committed) => {
          if (committed) await authority.query("DELETE FROM core.secrets WHERE tenant_id = $1 AND owner = 'core-gdpr' AND name = $2", [tenantId, requestId])
        })
        if (!applied) return

        for (;;) {
          signal.throwIfAborted()
          const more = await transaction(job, false, async (tx, authority) => {
            await requireActiveTenant(authority, tenantId, false)
            const current = await lockedRequest(tx, job)
            if (!current?.applied) return false
            await requireAccess(authority, job, current.userId)
            if (await stopForHold(tx, authority, job, current.userId)) return false
            const [file] = await tx.query(`
              SELECT f.id, f.adapter, f.storage_key AS "storageKey",
                CASE WHEN u.staged_deleted_at IS NULL THEN u.id END AS "stagedUpload"
              FROM core.files f
              JOIN core.gdpr_erase_targets e ON e.tenant_id = f.tenant_id AND e.submission_id = f.owner_id
              LEFT JOIN core.uploads u ON u.tenant_id = f.tenant_id AND u.file_id = f.id
              WHERE f.tenant_id = $1 AND e.request_id = $2 AND f.owner_type = 'submission' AND f.status = 'deleted'
                AND f.id > $3 ORDER BY f.id LIMIT 1
            `, [tenantId, requestId, current.cursor ?? ''])
            if (!file) {
              await tx.query(`
                UPDATE core.gdpr_requests SET status = 'completed', completed_at = clock_timestamp(), erase_file_cursor = NULL
                WHERE tenant_id = $1 AND id = $2
              `, [tenantId, requestId])
              await tx.query('DELETE FROM core.gdpr_erase_targets WHERE tenant_id = $1 AND request_id = $2', [tenantId, requestId])
              const completion = assignment ? outbox.bind(tx, { tenantId, requestId,
                actor: { kind: 'user', id: current.userId }, now: new Date() }) : tx
              const event = await completion.emit('gdpr.request.completed', { kind: 'erase' }, { subject: { type: 'gdpr_request', id: requestId } })
              if (!assignment) await appendAudit(tx, { tenantId, actor: { type: 'user', id: current.userId }, action: event.type, subject: event.subject,
                data: {}, occurredAt: event.occurredAt, sourceEventId: event.id })
              return false
            }
            const { id, adapter, storageKey, stagedUpload } = pendingFile.parse(file)
            const driver = storage && uploadStorageFor(storage, adapter)?.driver
            if (!driver) throw new Error('Private attachment storage is unavailable')
            signal.throwIfAborted()
            await driver.delete(storageKey)
            if (stagedUpload) {
              signal.throwIfAborted()
              await driver.delete(uploadStagingKey({ storageKey, id: stagedUpload }))
              await tx.query('UPDATE core.uploads SET staged_deleted_at = clock_timestamp() WHERE tenant_id = $1 AND id = $2 AND file_id = $3',
                [tenantId, stagedUpload, id])
            }
            signal.throwIfAborted()
            await tx.query('UPDATE core.gdpr_requests SET erase_file_cursor = $3 WHERE tenant_id = $1 AND id = $2', [tenantId, requestId, id])
            return true
          })
          if (!more) return
        }
      } catch (error) {
        if (signal.aborted || !(error instanceof WfError) || !accessFailures.has(error.code)) throw error
        await failCurrent(job)
      }
    },
    markExhausted(input: unknown) {
      return failCurrent(privacyErasurePayload.parse(input))
    },
  }
}
