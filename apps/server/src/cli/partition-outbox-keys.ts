import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

const outboxIds = v.array(v.strictObject({ id: v.string() }))

export async function lockOutboxBatch(tx: SqlExecutor, limit: number, after?: string) {
  const rows = outboxIds.parse(await tx.query(`
    SELECT id FROM core.outbox
    WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2 FOR NO KEY UPDATE
  `, [after ?? null, limit]))
  return rows.map(({ id }) => id)
}

export async function ensureOutboxEventKeys(tx: SqlExecutor, ids: readonly string[]) {
  if (ids.length === 0) return 0
  const inserted = await tx.query(`
    INSERT INTO core.outbox_event_keys (id, tenant_id, occurred_at)
    SELECT id, tenant_id, occurred_at FROM core.outbox WHERE id = ANY($1::text[]) ORDER BY id
    ON CONFLICT (id) DO NOTHING RETURNING id
  `, [ids])
  const [matching] = await tx.query(`
    SELECT count(*)::int AS count FROM core.outbox o JOIN core.outbox_event_keys k
      ON k.id = o.id AND k.tenant_id IS NOT DISTINCT FROM o.tenant_id AND k.occurred_at = o.occurred_at
    WHERE o.id = ANY($1::text[])
  `, [ids])
  if (matching?.count !== ids.length) throw new WfError('partition.outbox_key_conflict', 'An outbox identity conflicts with the partition key registry')
  return inserted.length
}

export async function backfillOutboxEventKeys(tx: SqlExecutor, limit: number, after?: string) {
  await tx.query("SET LOCAL lock_timeout = '500ms'")
  const ids = await lockOutboxBatch(tx, limit, after)
  const inserted = await ensureOutboxEventKeys(tx, ids)
  return { inspected: ids.length, inserted, next: ids.length === limit ? ids.at(-1) ?? null : null }
}
