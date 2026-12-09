import { databaseTargetRefSchema, withDedicatedDatabaseTarget, WfError } from '@wrongform/kernel'
import type { DatabaseDriver, DatabasePools, WrongformConfig } from '@wrongform/kernel'
import type { SubscribeRealtime } from './gateway.js'

export interface TenantDraftSource {
  readonly reference: string
  readonly subscribe: SubscribeRealtime
}

export function resolveTenantDraftSource(primary: DatabasePools, targets: WrongformConfig['databaseTargets'],
  driver: DatabaseDriver, subscribe: (url: string) => SubscribeRealtime) {
  return async (tenantId: string): Promise<TenantDraftSource | null> => {
    const [tenant] = await primary.withPlatform('tenancy', sql => sql.query(
      "SELECT db_target FROM core.tenants WHERE id = $1 AND status = 'active'", [tenantId]))
    if (tenant?.db_target === 'shared') return null
    const prefix = 'dedicated:'
    const reference = typeof tenant?.db_target === 'string' && tenant.db_target.startsWith(prefix)
      ? databaseTargetRefSchema.safeParse(tenant.db_target.slice(prefix.length)) : undefined
    const connection = reference?.success && targets && Object.hasOwn(targets, reference.data) ? targets[reference.data] : undefined
    if (!reference?.success || !connection) {
      throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
    }
    return {
      reference: reference.data,
      async subscribe(receive, reconnect) {
        await withDedicatedDatabaseTarget(primary, reference.data, targets, driver, async (_, database) => {
          await database.withPlatform('tenancy', async sql => {
            const [owner] = await sql.query(`SELECT t.id FROM core.dedicated_database_owner o
              JOIN core.tenants t ON t.id = o.tenant_id AND t.status = 'active'
              WHERE o.tenant_id = $1 AND o.target_ref = $2`, [tenantId, reference.data])
            if (!owner) throw new WfError('db.tenant_target_unavailable', 'The organization’s database is temporarily unavailable')
          })
        })
        return subscribe(connection.platformUrl)(receive, reconnect)
      },
    }
  }
}
