import type { SqlExecutor } from './pools.js'
import { copyTenantTable, tenantMoveSerializationSettings, tenantMoveTargetConflict } from './tenant-move-rows.js'

const tables = [
  ['respondent_sessions', ['id']], ['respondent_drafts', ['session_id']], ['respondent_verifications', ['session_id', 'channel']],
  ['form_submission_counters', ['form_id']], ['submissions', ['id']], ['submission_events', ['id']], ['submission_insights', ['id']],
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
  for (const [table, index, columns] of indexes) {
    const [check] = await target.query(`
      WITH expected AS (SELECT ${columns} FROM core.${table} WHERE tenant_id = $1),
           actual AS (SELECT ${columns} FROM core.${index} WHERE tenant_id = $1)
      SELECT (
        EXISTS (SELECT FROM core.${index} WHERE tenant_id IS DISTINCT FROM $1)
        OR EXISTS (SELECT FROM expected FULL JOIN actual ON expected.id = actual.id WHERE expected IS DISTINCT FROM actual)
      ) AS mismatch`, [tenantId])
    if (check?.mismatch !== false) throw tenantMoveTargetConflict(`core.${index}`)
  }
  return Object.fromEntries(counts)
}
