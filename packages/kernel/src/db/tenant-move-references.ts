import type { SqlExecutor } from './pools.js'
import { tenantMoveTargetConflict } from './tenant-move-rows.js'

const stagingKey = 'wrongform-dedicated-staging'
const stagingName = 'Dedicated staging'

export async function prepareTenantMoveReference(target: SqlExecutor, tenantId: string): Promise<void> {
  await target.query('LOCK TABLE core.plans, core.tenants IN SHARE ROW EXCLUSIVE MODE')
  const [scope] = await target.query('SELECT EXISTS (SELECT FROM core.tenants WHERE id <> $1) AS foreign', [tenantId])
  if (scope?.foreign !== false) throw tenantMoveTargetConflict('core.tenants')

  await target.query(`INSERT INTO core.plans (id, name, limits) VALUES ($1, $2, '{}') ON CONFLICT DO NOTHING`, [stagingKey, stagingName])
  const [plan] = await target.query(`SELECT name = $2 AND limits = '{}'::jsonb AS matches FROM core.plans WHERE id = $1`, [stagingKey, stagingName])
  if (plan?.matches !== true) throw tenantMoveTargetConflict('core.plans')

  await target.query(`INSERT INTO core.tenants (id, slug, name, status, plan_id)
    VALUES ($1, $2, $3, 'suspended', $2) ON CONFLICT DO NOTHING`, [tenantId, stagingKey, stagingName])
  const [tenant] = await target.query(`SELECT slug = $2 AND name = $3 AND status = 'suspended' AND plan_id = $2
      AND db_target = 'shared' AND settings = '{}'::jsonb AND security_policy = '{}'::jsonb
      AND response_retention_min_days IS NULL AS matches FROM core.tenants WHERE id = $1`, [tenantId, stagingKey, stagingName])
  if (tenant?.matches !== true) throw tenantMoveTargetConflict('core.tenants')
}
