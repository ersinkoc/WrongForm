import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import type { TenantJobAssignment } from './job-placement.js'

export function withAssignedMaintenance<Result>(database: Pick<DatabasePools, 'withPlatform'>,
  { primary, tenantId, reference }: TenantJobAssignment, run: (tx: SqlExecutor, authority: SqlExecutor) => Promise<Result>) {
  return primary.withPlatform('jobs', async authority => {
    const [tenant] = await authority.query(`SELECT id FROM core.tenants
      WHERE id = $1 AND db_target = $2 AND status = 'active' FOR SHARE`, [tenantId, 'dedicated:' + reference])
    if (!tenant) return
    return database.withPlatform('jobs', async tx => {
      const [owner] = await tx.query(`SELECT owner.tenant_id FROM core.dedicated_database_owner owner
        JOIN core.tenants t ON t.id = owner.tenant_id AND t.status = 'active'
        WHERE owner.tenant_id = $1 AND owner.target_ref = $2 FOR SHARE OF owner, t`, [tenantId, reference])
      if (owner) return run(tx, authority)
    })
  })
}
