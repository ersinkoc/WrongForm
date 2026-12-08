import type { WrongformConfig } from '../config/schema.js'
import { WfError } from '../errors.js'
import type { DatabaseDriver, DatabasePools, SqlExecutor } from './pools.js'
import { dedicatedPrefix, openDedicatedDatabaseTarget, requireDedicatedDatabaseOwner, requireDedicatedDatabaseOwnerTable } from './routing.js'
import { tenantIdSchema } from './tenant.js'

export interface TenantContentReader {
  read<Value>(tenantId: string, authority: SqlExecutor, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
  close(): Promise<void>
}

export interface TenantContentRouter extends TenantContentReader {
  write<Value>(tenantId: string, authority: SqlExecutor, run: (sql: SqlExecutor) => Promise<Value>): Promise<Value>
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

  return {
    read: (tenantId, authority, run) => access('read', tenantId, authority, run),
    write: (tenantId, authority, run) => access('write', tenantId, authority, run),
    close() {
      return closed ??= (async () => {
        const results = await Promise.allSettled([...opened.values()].map(pending => pending.then(database => database.close(), () => undefined)))
        const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
        if (failures.length) throw new AggregateError(failures, 'Dedicated database pool shutdown failed')
      })()
    },
  }
}
