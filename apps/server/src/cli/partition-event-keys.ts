import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export const partitionEventCursor = v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{26}$/u)
const eventIdentity = v.strictObject({ id: partitionEventCursor })

export async function backfillPartitionEventKeys(tx: SqlExecutor, limit: number, after?: string) {
  await tx.query("SET LOCAL lock_timeout = '500ms'")
  const rows = v.array(eventIdentity).parse(await tx.query(`
    SELECT id FROM core.submission_events
    WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2 FOR NO KEY UPDATE
  `, [after ?? null, limit]))
  const ids = rows.map(row => row.id)
  if (!ids.length) return { inspected: 0, inserted: 0, next: null }
  const inserted = await tx.query(`
    INSERT INTO core.submission_event_keys (id, tenant_id, created_at)
    SELECT id, tenant_id, created_at FROM core.submission_events WHERE id = ANY($1::text[]) ORDER BY id
    ON CONFLICT (id) DO NOTHING RETURNING id
  `, [ids])
  const [matching] = await tx.query(`
    SELECT count(*)::int AS count FROM core.submission_events e
    JOIN core.submission_event_keys k ON k.tenant_id = e.tenant_id AND k.id = e.id AND k.created_at = e.created_at
    WHERE e.id = ANY($1::text[])
  `, [ids])
  if (matching?.count !== ids.length) throw new WfError('partition.event_key_conflict', 'A submission event identity conflicts with the partition key registry')
  return { inspected: ids.length, inserted: inserted.length, next: ids.length === limit ? ids.at(-1) ?? null : null }
}
