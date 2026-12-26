import { v } from '@oxog/vld'
import { privacyRequestIdSchema } from '@wrongform/builder-core'
import { newId, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, InstallationKeySource, SecretStore, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { withTenantJobPlacement } from '../tenancy/job-placement.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'
import { requireTenantJobIdentity } from '../tenancy/job-identity.js'
import { currentTenantPermissions } from '../tenancy/tenant-management.js'
import type { ManagementScope } from '../tenancy/tenant-management.js'
import { requireStorageCapacity } from '../tenancy/tenant-usage.js'
import { privacyErasureRevision, requireCurrentErasureRevision } from './erasure-revision.js'
import { requireProtectedArchiveAccess } from './protected-archive-access.js'
import { stagePrivacyArchive, storePrivacyArchive } from './render-archive.js'

export const privacyExportPayload = v.strictObject({ tenantId: tenantIdSchema, requestId: privacyRequestIdSchema })
type Job = v.infer<typeof privacyExportPayload>
const preparedActor = v.strictObject({ kind: v.enum(['user', 'apiKey']), id: v.string() })
const permissions = { tenant: new Set(['gdpr:manage', 'submissions:read_sensitive']), workspaces: new Map() }
const expiryMs = 7 * 86_400_000
const terminal = new Set(['auth.forbidden', 'tenant.suspended', 'tenant.not_found', 'gdpr.request.not_found', 'gdpr.subject_unavailable',
  'gdpr.invalid_publication', 'validation.gdpr_kind', 'plugin.unavailable', 'quota.storage'])

async function fail(tx: SqlExecutor, job: Job, attempt: string | null) {
  await tx.query(`UPDATE core.gdpr_requests SET status = 'failed', attempt_id = NULL, completed_at = clock_timestamp()
    WHERE tenant_id = $1 AND id = $2 AND status = 'processing' AND ($3::text IS NULL OR attempt_id = $3)`,
  [job.tenantId, job.requestId, attempt])
}

export function createPrivacyExportJob({ database, kernel, masterKey, secrets, storage, assignment }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'events' | 'registries' | 'isCurrentPlugin'>
  readonly masterKey: InstallationKeySource
  readonly secrets: Pick<SecretStore, 'getWithin'>
  readonly storage: UploadStorageSelection | undefined
  readonly assignment?: TenantJobAssignment
}) {
  const outbox = kernel.events.outbox
  if (!outbox) throw new WfError('event.outbox_unavailable', 'Privacy export completion requires a transactional outbox')

  const primary = assignment?.primary ?? database

  async function requireAccess(tx: SqlExecutor, scope: ManagementScope) {
    await requireTenantJobIdentity(primary, tx, scope)
    if (!(await currentTenantPermissions(tx, scope)).has('gdpr:manage')) {
      throw new WfError('auth.forbidden', 'The organization’s privacy permission is required')
    }
  }

  function claim(job: Job, attempt: string, now: Date) {
    return withTenantJobPlacement(database, assignment, job.tenantId, async (tx, authority) => {
      const [row] = await tx.query(`SELECT prepared_by_kind AS kind, prepared_by AS id FROM core.gdpr_requests
        WHERE tenant_id = $1 AND id = $2 AND kind = 'export' AND status = 'processing' FOR UPDATE`, [job.tenantId, job.requestId])
      if (!row) return
      const scope: ManagementScope = { tenantId: job.tenantId, actor: preparedActor.parse(row), now, requestId: job.requestId, permissions }
      try { await requireAccess(authority, scope) } catch (error) {
        if (!(error instanceof WfError) || !terminal.has(error.code)) throw error
        await fail(tx, job, null)
        return
      }
      await tx.query('UPDATE core.gdpr_requests SET attempt_id = $3 WHERE tenant_id = $1 AND id = $2', [job.tenantId, job.requestId, attempt])
      return { scope, erasureRevision: await privacyErasureRevision(tx, job.tenantId) }
    })
  }

  return {
    async handle(input: unknown, signal: AbortSignal) {
      const job = privacyExportPayload.parse(input)
      const { tenantId, requestId } = job
      const started = new Date()
      const fileId = newId('fil')
      signal.throwIfAborted()
      const claimed = await claim(job, fileId, started)
      if (!claimed) return
      const { scope, erasureRevision } = claimed
      try {
        if (!storage) throw new WfError('plugin.unavailable', 'Private archive storage is unavailable')
        const storageKey = `t/${tenantId}/${started.toISOString().slice(0, 7).replace('-', '/')}/${fileId}`
        await stagePrivacyArchive({ database, kernel, masterKey, secrets, storage, tenantId, requestId, scope, signal,
          ...(assignment && { primary }) }, async archive => {
          const system = { tenantId, requestId, actor: { kind: 'system' } as const, now: new Date() }
          await withTenantJobPlacement(database, assignment, tenantId, async (tx, authority) => {
            const [current] = await tx.query(`SELECT id FROM core.gdpr_requests
              WHERE tenant_id = $1 AND id = $2 AND kind = 'export' AND status = 'processing' AND attempt_id = $3 FOR UPDATE`,
            [tenantId, requestId, fileId])
            if (!current) return
            await requireAccess(authority, scope)
            await requireProtectedArchiveAccess(authority, scope, archive.protectedWorkspaces)
            await requireCurrentErasureRevision(tx, tenantId, erasureRevision)
            signal.throwIfAborted()
            await requireStorageCapacity(tx, authority, tenantId, archive.size)
            const result = await storePrivacyArchive(storage, storageKey, archive, signal)
            try {
              const completedAt = new Date()
              const expiresAt = new Date(completedAt.getTime() + expiryMs)
              await tx.query(`INSERT INTO core.files (id,tenant_id,adapter,storage_key,name,mime,size,sha256,status,owner_type,owner_id,created_at,expires_at)
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'clean','gdpr',$9,$10,$11)`,
              [fileId, tenantId, storage.name, storageKey, `privacy-${requestId}.zip`, result.mime, result.size, result.sha256, requestId, completedAt, expiresAt])
              await tx.query(`UPDATE core.gdpr_requests SET status = 'completed', result_file_id = $3, attempt_id = NULL, completed_at = $4, protected_workspaces = $5::text[]
                WHERE tenant_id = $1 AND id = $2`, [tenantId, requestId, fileId, completedAt, archive.protectedWorkspaces])
              await outbox.bind(tx, system).emit('gdpr.request.completed', { kind: 'export' }, { subject: { type: 'gdpr_request', id: requestId } })
              signal.throwIfAborted()
            } catch (error) {
              await storage.driver.delete(storageKey).catch(() => {})
              throw error
            }
          })
        })
      } catch (error) {
        if (signal.aborted || !(error instanceof WfError) || !terminal.has(error.code)) throw error
        await withTenantJobPlacement(database, assignment, tenantId, tx => fail(tx, job, fileId), true)
      }
    },
    markExhausted(input: unknown) {
      const job = privacyExportPayload.parse(input)
      return withTenantJobPlacement(database, assignment, job.tenantId, tx => fail(tx, job, null), true)
    },
  }
}
