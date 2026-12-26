import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'

export interface TenantJobAssignment {
  readonly primary: DatabasePools
  readonly tenantId: string
  readonly reference: string
}

export function withTenantJobPlacement<Result>(database: Pick<DatabasePools, 'withTenant'>, assignment: TenantJobAssignment | undefined,
  tenantId: string, run: (tx: SqlExecutor, authority: SqlExecutor) => Promise<Result>, allowSuspended = false): Promise<Result | undefined> {
  if (!assignment) return database.withTenant(tenantId, async tx => {
    const [tenant] = await tx.query("SELECT id FROM core.tenants WHERE id = $1 AND db_target = 'shared' FOR SHARE", [tenantId])
    if (tenant) return run(tx, tx)
  })
  if (tenantId !== assignment.tenantId) return Promise.resolve(undefined)
  return assignment.primary.withTenant(tenantId, async authority => {
    const statusFilter = allowSuspended ? '' : " AND status = 'active'"
    const [tenant] = await authority.query(`SELECT id FROM core.tenants
      WHERE id = $1 AND db_target = $2${statusFilter} FOR SHARE`, [tenantId, 'dedicated:' + assignment.reference])
    if (tenant) return database.withTenant(tenantId, tx => run(tx, authority))
  })
}
