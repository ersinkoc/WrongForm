import { v } from '@oxog/vld'
import type { WorkflowNotifications } from '@wrongform/schema'
import type { WrongformConfig } from '../config/schema.js'
import { WfError } from '../errors.js'
import { newId } from '../ids.js'
import type { DatabaseDriver, DatabasePools, SqlExecutor } from './pools.js'
import { dedicatedPrefix, openDedicatedDatabaseTarget, requireDedicatedDatabaseOwner, requireDedicatedDatabaseOwnerTable } from './routing.js'
import { tenantIdSchema } from './tenant.js'

export interface TenantContentReader {
  read<Value>(tenantId: string, authority: SqlExecutor, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
  close(): Promise<void>
}

type WorkflowNoticeWrite = Pick<WorkflowNotifications['items'][number], 'kind' | 'target'> & {
  readonly source: string
  readonly occurredAt: string
}

export type SubmissionMentionWriter = (notice: Omit<WorkflowNoticeWrite, 'kind' | 'target'> & {
  readonly target: Extract<WorkflowNotifications['items'][number], { kind: 'note_mentioned' }>['target']
}, userIds: readonly string[]) => Promise<void>

export interface TenantContentRouter extends TenantContentReader {
  write<Value>(tenantId: string, authority: SqlExecutor, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
  referenceFileKey(tenantId: string, authority: SqlExecutor, version: number): Promise<void>
  writeAssignedWorkflowNotice(tenantId: string, authority: SqlExecutor, notice: WorkflowNoticeWrite, userIds: readonly string[]): Promise<void>
  writeAssignedWorkflowDigest<Value>(tenantId: string, authority: SqlExecutor, userId: string,
    run: (sql: SqlExecutor) => Promise<Value>): Promise<Value | undefined>
  writeBuilderThread<Value>(tenantId: string, authority: SqlExecutor, userId: string, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
  writeSubmissionNote<Value>(tenantId: string, authority: SqlExecutor, userId: string,
    run: (sql: SqlExecutor, writeMentions?: SubmissionMentionWriter) => Promise<Value>): Promise<Value>
}

function unavailable(cause?: unknown): WfError {
  return new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable', undefined, cause)
}

export function createTenantContentReader(primary: DatabasePools, targets: WrongformConfig['databaseTargets'],
  driver: DatabaseDriver): TenantContentRouter {
  const opened = new Map<string, Promise<DatabasePools>>()
  let closed: Promise<void> | undefined

  function pool(reference: string): Promise<DatabasePools> {
    if (closed) throw unavailable()
    const existing = opened.get(reference)
    if (existing) return existing
    const pending = openDedicatedDatabaseTarget(primary, reference, targets, driver).then(async ({ installation, database }) => {
      try { await installation.close() } catch (error) {
        await database.close()
        throw error
      }
      return database
    }).catch((error: unknown) => {
      opened.delete(reference)
      throw error
    })
    opened.set(reference, pending)
    return pending
  }

  async function access<Value>(operation: 'read' | 'write', tenantId: string, authority: SqlExecutor,
    run: (sql: SqlExecutor) => Promise<Value>): Promise<Value> {
    if (closed) throw unavailable()
    if (!tenantIdSchema.safeParse(tenantId).success) throw new WfError('validation.tenant_id', 'Invalid tenant ID')
    const lock = operation === 'write' ? ' FOR SHARE' : ''
    const [tenant] = await authority.query(`SELECT db_target FROM core.tenants WHERE id = $1 AND status = 'active'${lock}`, [tenantId])
    if (!tenant) throw new WfError('tenant.not_found', 'The tenant was not found')
    if (tenant.db_target === 'shared') return run(authority)
    if (typeof tenant.db_target !== 'string' || !tenant.db_target.startsWith(dedicatedPrefix)) throw unavailable()
    const reference = tenant.db_target.slice(dedicatedPrefix.length)
    let running = false
    try {
      const dedicated = await pool(reference)
      await dedicated.withPlatform('tenancy', async sql => {
        await requireDedicatedDatabaseOwnerTable(sql)
        await requireDedicatedDatabaseOwner(sql, tenantId, reference)
      })
      return await dedicated.withTenant(tenantId, async sql => {
        const [target] = await sql.query(`SELECT status FROM core.tenants WHERE id = $1${lock}`, [tenantId])
        if (target?.status !== 'active') throw unavailable()
        running = true
        return run(sql)
      }, operation === 'read' ? { snapshot: true } : undefined)
    } catch (error) {
      if (running || error instanceof WfError && error.code === 'db.tenant_target_unavailable') throw error
      throw unavailable(error)
    }
  }

  async function activeMemberPlacement(tenantId: string, authority: SqlExecutor, userId: string): Promise<unknown> {
    if (closed) throw unavailable()
    const [tenant] = await authority.query(`SELECT t.db_target FROM core.tenants t
      JOIN core.tenant_member_directory member ON member.tenant_id = t.id
      WHERE t.id = $1 AND t.status = 'active' AND member.user_id = $2 AND member.status = 'active' AND member.user_active
      FOR SHARE OF t`, [tenantIdSchema.parse(tenantId), userId])
    if (!tenant) throw new WfError('auth.forbidden', 'An active organization membership is required')
    return tenant.db_target
  }

  async function withRecipientTarget<Value>(tenantId: string, placement: unknown, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value> {
    if (typeof placement !== 'string' || !placement.startsWith(dedicatedPrefix)) throw unavailable()
    const reference = placement.slice(dedicatedPrefix.length)
    let running = false
    try {
      const dedicated = await pool(reference)
      return await dedicated.withPlatform('tenancy', async sql => {
        await requireDedicatedDatabaseOwnerTable(sql)
        await requireDedicatedDatabaseOwner(sql, tenantId, reference, { lock: true })
        const [active] = await sql.query("SELECT id FROM core.tenants WHERE id = $1 AND status = 'active' FOR SHARE", [tenantId])
        if (!active) throw unavailable()
        running = true
        return run(sql)
      })
    } catch (error) {
      if (running || error instanceof WfError && error.code === 'db.tenant_target_unavailable') throw error
      throw unavailable(error)
    }
  }

  async function inboxRecipients(authority: SqlExecutor, tenantId: string, userIds: readonly string[]) {
    const rows = await authority.query(`SELECT user_id FROM core.tenant_member_directory
      WHERE tenant_id = $1 AND user_id = ANY($2::text[]) AND status = 'active' AND user_active AND workflow_in_app`, [tenantId, userIds])
    return rows.map(row => v.string().parse(row.user_id))
  }

  async function insertInboxNotices(sql: SqlExecutor, tenantId: string, notice: WorkflowNoticeWrite, ids: readonly string[]) {
    await sql.query(`INSERT INTO core.tenant_user_references (tenant_id, user_id)
      SELECT $1, user_id FROM unnest($2::text[]) AS recipient(user_id) ON CONFLICT DO NOTHING`, [tenantId, ids])
    await sql.query("SELECT set_config('app.assigned_workflow_notices', $1, true)", [tenantId])
    await sql.query(`INSERT INTO core.notifications (id, tenant_id, user_id, kind, source_event_id, data, created_at)
      SELECT recipient.id, $1, recipient.user_id, $2, $3, $4::jsonb, $5::timestamptz
      FROM unnest($6::text[], $7::text[]) AS recipient(id, user_id)
      ON CONFLICT (tenant_id, user_id, source_event_id) DO NOTHING`,
    [tenantId, notice.kind, notice.source, notice.target, notice.occurredAt, ids.map(() => newId('ntf')), ids])
  }

  async function publishInboxRefresh(authority: SqlExecutor, tenantId: string, ids: readonly string[]) {
    await authority.query(`SELECT pg_catalog.pg_notify('wf_notifications', $1 || ':' || recipient.user_id)
      FROM unnest($2::text[]) AS recipient(user_id)`, [tenantId, ids])
  }

  return {
    read: (tenantId, authority, run) => access('read', tenantId, authority, run),
    write: (tenantId, authority, run) => access('write', tenantId, authority, run),
    async writeBuilderThread(tenantId, authority, userId, run) {
      const placement = await activeMemberPlacement(tenantId, authority, userId)
      if (placement === 'shared') return run(authority)
      return withRecipientTarget(tenantId, placement, async sql => {
        await sql.query(`INSERT INTO core.tenant_user_references (tenant_id, user_id)
          VALUES ($1, $2) ON CONFLICT DO NOTHING`, [tenantId, userId])
        await sql.query("SELECT set_config('app.assigned_builder_owner', $1, true)", [tenantId + ':' + userId])
        return run(sql)
      })
    },
    async writeAssignedWorkflowNotice(tenantId, authority, notice, userIds) {
      if (userIds.length === 0) return
      if (closed) throw unavailable()
      const [tenant] = await authority.query(`SELECT db_target FROM core.tenants
        WHERE id = $1 AND status = 'active' FOR SHARE`, [tenantIdSchema.parse(tenantId)])
      const placement = tenant?.db_target
      if (typeof placement !== 'string' || !placement.startsWith(dedicatedPrefix)) throw unavailable()
      const ids = await inboxRecipients(authority, tenantId, userIds)
      if (ids.length === 0) return
      await withRecipientTarget(tenantId, placement, sql => insertInboxNotices(sql, tenantId, notice, ids))
      await publishInboxRefresh(authority, tenantId, ids)
    },
    async writeAssignedWorkflowDigest(tenantId, authority, userId, run) {
      if (closed) throw unavailable()
      const [tenant] = await authority.query(`SELECT t.db_target FROM core.tenants t
        JOIN core.tenant_member_directory member ON member.tenant_id = t.id
        WHERE t.id = $1 AND t.status = 'active' AND member.user_id = $2 AND member.status = 'active' AND member.user_active
          AND member.workflow_email AND member.workflow_daily_digest
        FOR SHARE OF t`, [tenantIdSchema.parse(tenantId), userId])
      if (!tenant) return
      return withRecipientTarget(tenantId, tenant.db_target, async sql => {
        await sql.query(`INSERT INTO core.tenant_user_references (tenant_id, user_id)
          VALUES ($1, $2) ON CONFLICT DO NOTHING`, [tenantId, userId])
        await sql.query("SELECT set_config('app.assigned_workflow_digest_owner', $1, true)", [tenantId + ':' + userId])
        return run(sql)
      })
    },
    async writeSubmissionNote(tenantId, authority, userId, run) {
      const placement = await activeMemberPlacement(tenantId, authority, userId)
      if (placement === 'shared') return run(authority)
      return withRecipientTarget(tenantId, placement, sql => run(sql, async (notice, users) => {
        const ids = await inboxRecipients(authority, tenantId, users)
        if (ids.length === 0) return
        await insertInboxNotices(sql, tenantId, { ...notice, kind: 'note_mentioned' }, ids)
        await publishInboxRefresh(authority, tenantId, ids)
      }))
    },
    async referenceFileKey(tenantId, authority, version) {
      if (closed) throw unavailable()
      const [key] = await authority.query(`SELECT t.db_target FROM core.tenants t
        JOIN core.encryption_keys k ON k.tenant_id = t.id
        WHERE t.id = $1 AND t.status = 'active' AND k.version = $2 AND k.retired_at IS NULL
        FOR SHARE OF t, k`, [tenantIdSchema.parse(tenantId), version])
      if (!key) throw new WfError('encryption.key_unavailable', 'Private attachment encryption is unavailable')
      if (typeof key.db_target !== 'string' || !key.db_target.startsWith(dedicatedPrefix)) throw unavailable()
      const reference = key.db_target.slice(dedicatedPrefix.length)
      try {
        const dedicated = await pool(reference)
        await dedicated.withPlatform('tenancy', async sql => {
          await requireDedicatedDatabaseOwnerTable(sql)
          await requireDedicatedDatabaseOwner(sql, tenantId, reference)
          const [tenant] = await sql.query('SELECT id FROM core.tenants WHERE id = $1 AND status = \'active\' FOR SHARE', [tenantId])
          if (!tenant) throw unavailable()
          await sql.query(`INSERT INTO core.file_key_references (tenant_id, version)
            VALUES ($1, $2) ON CONFLICT DO NOTHING`, [tenantId, version])
        })
      } catch (error) {
        if (error instanceof WfError && error.code === 'db.tenant_target_unavailable') throw error
        throw unavailable(error)
      }
    },
    close() {
      return closed ??= (async () => {
        const results = await Promise.allSettled([...opened.values()].map(pending => pending.then(database => database.close(), () => undefined)))
        const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
        if (failures.length) throw new AggregateError(failures, 'Dedicated database pool shutdown failed')
      })()
    },
  }
}
