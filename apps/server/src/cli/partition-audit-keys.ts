import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const auditIds = v.array(v.strictObject({ id: v.string() }))

export async function backfillAuditEventKeys(tx: SqlExecutor, limit: number, after?: string) {
  await tx.query("SET LOCAL lock_timeout = '500ms'")
  const rows = auditIds.parse(await tx.query(`
    SELECT id FROM core.audit_log WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2
  `, [after ?? null, limit]))
  if (rows.length === 0) return { inspected: 0, inserted: 0, next: null }
  const ids = rows.map(row => row.id)
  const inserted = await tx.query(`
    INSERT INTO core.audit_log_event_keys (id, tenant_id, seq, occurred_at, source_event_id)
    SELECT id, tenant_id, seq, occurred_at, source_event_id FROM core.audit_log WHERE id = ANY($1::text[]) ORDER BY id
    ON CONFLICT DO NOTHING RETURNING id
  `, [ids])
  const [matching] = await tx.query(`
    SELECT count(*)::int AS count FROM core.audit_log a JOIN core.audit_log_event_keys k
      ON k.id = a.id AND k.seq = a.seq AND k.occurred_at = a.occurred_at
      AND k.tenant_id IS NOT DISTINCT FROM a.tenant_id AND k.source_event_id IS NOT DISTINCT FROM a.source_event_id
    WHERE a.id = ANY($1::text[])
  `, [ids])
  if (matching?.count !== ids.length) {
    throw new WfError('partition.audit_key_conflict', 'An audit identity conflicts with the partition key registry')
  }
  return { inspected: ids.length, inserted: inserted.length, next: ids.length === limit ? ids.at(-1) ?? null : null }
}
