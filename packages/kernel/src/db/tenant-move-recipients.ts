import type { SqlExecutor } from './pools.js'
import { prepareTenantMoveReference } from './tenant-move-references.js'
import { copyTenantTable, tenantMoveSerializationSettings } from './tenant-move-rows.js'

export async function copyRecipientState(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  await prepareTenantMoveReference(target, tenantId)
  const references = await copyTenantTable(source, target, tenantId, { name: 'tenant_user_references', keys: ['user_id'],
    selection: `SELECT ROW(ref.tenant_id, ref.user_id, NULL::text)::core.tenant_user_references::text AS payload
      FROM core.tenant_user_references AS ref WHERE ref.tenant_id = $1 ORDER BY ref.user_id` })
  await target.query("SET LOCAL app.tenant_move_recipients = 'on'")
  const threads = await copyTenantTable(source, target, tenantId, { name: 'ai_threads', keys: ['id'] })
  const notifications = await copyTenantTable(source, target, tenantId, { name: 'notifications', keys: ['id'] })
  const digests = await copyTenantTable(source, target, tenantId, { name: 'workflow_email_digests', keys: ['id'] })
  await target.query('SET LOCAL app.tenant_move_recipients = DEFAULT')
  const items = await copyTenantTable(source, target, tenantId, { name: 'workflow_email_digest_items', keys: ['source_event_id'] })
  return { tenant_user_references: references, ai_threads: threads, notifications, workflow_email_digests: digests, workflow_email_digest_items: items }
}
