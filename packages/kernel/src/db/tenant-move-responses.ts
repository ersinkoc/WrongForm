import type { SqlExecutor } from './pools.js'
import { copyTenantTable, tenantMoveSerializationSettings, verifyTenantMoveIndex } from './tenant-move-rows.js'

const tables = [
  ['respondent_sessions', ['id']], ['respondent_drafts', ['session_id']], ['respondent_verifications', ['session_id', 'channel']],
  ['form_submission_counters', ['form_id']], ['submissions', ['id']], ['submission_events', ['id']], ['submission_insights', ['id']],
  ['submission_monthly_usage', ['period']],
  ['payment_intents', ['id']],
  ['payment_provider_events', ['tenant_id', 'provider', 'delivery_id']],
  ['payment_refunds', ['id']],
] as const
const indexes = [
  ['submissions', 'submission_keys', 'id, form_id, number, created_at, edit_token_hash, tracking_token_hash'],
  ['submission_events', 'submission_event_keys', 'id, created_at'],
] as const

export async function copyResponseContent(source: SqlExecutor, target: SqlExecutor, tenantId: string): Promise<Record<string, number>> {
  await source.query(tenantMoveSerializationSettings)
  await target.query(tenantMoveSerializationSettings)
  for (const [, index] of indexes) await target.query(`LOCK TABLE core.${index} IN SHARE ROW EXCLUSIVE MODE`)
  const counts: [string, number][] = []
  for (const [name, keys] of tables) counts.push([name, await copyTenantTable(source, target, tenantId, { name, keys })])
  for (const [table, index, columns] of indexes) await verifyTenantMoveIndex(target, tenantId, table, index, columns)
  return Object.fromEntries(counts)
}
