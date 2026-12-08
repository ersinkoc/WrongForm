import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'

export const partitionWebhookCursor = v.string().regex(/^dlv_[0-9A-HJKMNP-TV-Z]{26}$/u)
const deliveryIds = v.array(v.strictObject({ id: partitionWebhookCursor }))

export async function backfillWebhookDeliveryKeys(tx: SqlExecutor, limit: number, after?: string) {
  await tx.query("SET LOCAL lock_timeout = '500ms'")
  const rows = deliveryIds.parse(await tx.query(`
    SELECT id FROM core.webhook_deliveries WHERE id > COALESCE($1::text, '') ORDER BY id LIMIT $2 FOR NO KEY UPDATE
  `, [after ?? null, limit]))
  if (rows.length === 0) return { inspected: 0, inserted: 0, next: null }
  const ids = rows.map(row => row.id)
  const inserted = await tx.query(`
    INSERT INTO core.webhook_delivery_keys (id, tenant_id, webhook_id, event_id, created_at, replay_of)
    SELECT id, tenant_id, webhook_id, event_id, created_at, replay_of
    FROM core.webhook_deliveries WHERE id = ANY($1::text[]) ORDER BY id
    ON CONFLICT DO NOTHING RETURNING id
  `, [ids])
  const [matching] = await tx.query(`
    SELECT count(*)::int AS count FROM core.webhook_deliveries delivery JOIN core.webhook_delivery_keys recorded
      ON recorded.id = delivery.id AND recorded.tenant_id = delivery.tenant_id
      AND recorded.webhook_id = delivery.webhook_id AND recorded.event_id = delivery.event_id
      AND recorded.created_at = delivery.created_at AND recorded.replay_of IS NOT DISTINCT FROM delivery.replay_of
    WHERE delivery.id = ANY($1::text[])
  `, [ids])
  if (matching?.count !== ids.length) {
    throw new WfError('partition.webhook_key_conflict', 'A webhook delivery identity conflicts with the partition key registry')
  }
  return { inspected: ids.length, inserted: inserted.length, next: ids.length === limit ? ids.at(-1) ?? null : null }
}
