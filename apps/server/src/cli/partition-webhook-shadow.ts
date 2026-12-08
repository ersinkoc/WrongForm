import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'
import { partitionEventBatchLimit } from './partition-event-shadow.js'
import { partitionWebhookCursor } from './partition-webhook-keys.js'

const monthsSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const rowCount = v.string().regex(/^(0|[1-9][0-9]*)$/u)
const differences = v.strictObject({ missing: rowCount, unexpected: rowCount, different: rowCount })
const layoutError = () => new WfError('partition.webhook_shadow_layout', 'The webhook delivery table does not match the prepared partition plan')
const notPrepared = () => new WfError('partition.webhook_shadow_not_prepared', 'Prepare webhook partitions before copying or checking them')

async function lockWebhookPlan(tx: SqlExecutor) {
  const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:webhook-shadow', 0)) AS acquired")
  if (lock?.acquired !== true) throw new WfError('partition.webhook_shadow_busy', 'Another webhook partition operation is running')
  await tx.query("SET LOCAL lock_timeout = '500ms'")
}

async function webhookSource(tx: SqlExecutor) {
  const [source] = await tx.query(`
    SELECT oid::text AS oid FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('core.webhook_deliveries')
      AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity
  `)
  if (typeof source?.oid !== 'string') throw layoutError()
  return source.oid
}

async function preparedWebhook(tx: SqlExecutor, sourceOid: string) {
  const [state] = await tx.query(`
    SELECT (source_oid = $1 AND shadow_oid = pg_catalog.to_regclass('core.webhook_deliveries_next')::oid::text AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = $1::oid AND tgname = 'webhook_partition_copy'
        AND tgtype = 29 AND tgenabled = 'O' AND tgfoid = 'core.sync_webhook_partition()'::regprocedure
    )) IS TRUE AS matches, last_delivery_id AS "lastDeliveryId", copy_complete AS complete
    FROM core.webhook_partition_state WHERE singleton
  `, [sourceOid])
  if (!state) return null
  if (state.matches !== true) throw layoutError()
  return v.strictObject({ matches: v.literal(true), lastDeliveryId: partitionWebhookCursor.nullable(), complete: v.boolean() }).parse(state)
}

export async function prepareWebhookShadow(tx: SqlExecutor) {
  await lockWebhookPlan(tx)
  const sourceOid = await webhookSource(tx)
  if (await preparedWebhook(tx, sourceOid)) return { prepared: false, state: 'prepared' as const }
  const months = monthsSchema.parse(await tx.query(`
    SELECT DISTINCT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month FROM core.webhook_deliveries
    UNION
    SELECT to_char((statement_timestamp() AT TIME ZONE 'UTC') + step * interval '1 month', 'YYYY-MM')
    FROM pg_catalog.generate_series(0, 3) AS step ORDER BY month
  `))
  await tx.query(`
    CREATE TABLE core.webhook_deliveries_next (
      LIKE core.webhook_deliveries INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING STORAGE,
      PRIMARY KEY (id, created_at),
      FOREIGN KEY (tenant_id, webhook_id) REFERENCES core.webhooks (tenant_id, id)
    ) PARTITION BY RANGE (created_at)
  `)
  await protectPartition(tx, 'webhook_deliveries_next')
  await tx.query("CREATE INDEX webhook_deliveries_next_pending_idx ON core.webhook_deliveries_next (tenant_id, created_at, id) WHERE status = 'pending'")
  await tx.query("CREATE INDEX webhook_deliveries_next_due_idx ON core.webhook_deliveries_next (next_attempt_at, id) WHERE status IN ('pending', 'failed')")
  await tx.query('CREATE INDEX webhook_deliveries_next_endpoint_history_idx ON core.webhook_deliveries_next (tenant_id, webhook_id, id DESC)')
  for (const { month } of months) {
    const start = new Date(month + '-01T00:00:00Z')
    const end = new Date(start)
    end.setUTCMonth(end.getUTCMonth() + 1)
    const child = 'webhook_deliveries_next_' + month.replace('-', '_')
    await tx.query(`CREATE TABLE core.${child} PARTITION OF core.webhook_deliveries_next FOR VALUES
      FROM ('${start.toISOString()}') TO ('${end.toISOString()}')`)
    await protectPartition(tx, child)
  }
  await tx.query('CREATE TABLE core.webhook_deliveries_next_other PARTITION OF core.webhook_deliveries_next DEFAULT')
  await protectPartition(tx, 'webhook_deliveries_next_other')
  await tx.query(`INSERT INTO core.webhook_partition_state (singleton, source_oid, shadow_oid)
    VALUES (true, $1, 'core.webhook_deliveries_next'::regclass::oid::text)`, [sourceOid])
  await tx.query('LOCK TABLE ONLY core.webhook_deliveries IN SHARE ROW EXCLUSIVE MODE')
  if (await webhookSource(tx) !== sourceOid) throw layoutError()
  await tx.query(`
    CREATE TRIGGER webhook_partition_copy AFTER INSERT OR UPDATE OR DELETE ON core.webhook_deliveries
    FOR EACH ROW EXECUTE FUNCTION core.sync_webhook_partition()
  `)
  return { prepared: true, state: 'prepared' as const }
}

export async function copyWebhookBatch(tx: SqlExecutor, limit: number) {
  const batchSize = partitionEventBatchLimit.parse(limit)
  await lockWebhookPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5s'")
  const state = await preparedWebhook(tx, await webhookSource(tx))
  if (!state) throw notPrepared()
  if (state.complete) return { copied: 0, complete: true }
  const [result] = await tx.query(`
    WITH batch AS MATERIALIZED (
      SELECT * FROM core.webhook_deliveries WHERE id > COALESCE($1::text, '') ORDER BY id LIMIT $2 FOR NO KEY UPDATE
    ), copied AS (
      INSERT INTO core.webhook_deliveries_next SELECT * FROM batch ORDER BY id
      ON CONFLICT (id, created_at) DO NOTHING RETURNING id
    )
    SELECT (SELECT count(*)::int FROM copied) AS copied, count(*)::int AS inspected, max(id) AS "lastDeliveryId" FROM batch
  `, [state.lastDeliveryId, batchSize])
  const batch = v.strictObject({
    copied: v.number().int().nonnegative(), inspected: v.number().int().nonnegative(), lastDeliveryId: partitionWebhookCursor.nullable(),
  }).parse(result)
  const complete = batch.inspected < batchSize
  await tx.query('UPDATE core.webhook_partition_state SET last_delivery_id = $1, copy_complete = $2 WHERE singleton',
    [batch.lastDeliveryId ?? state.lastDeliveryId, complete])
  return { copied: batch.copied, complete }
}

export async function verifyWebhookShadow(tx: SqlExecutor) {
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
  await lockWebhookPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5min'")
  const state = await preparedWebhook(tx, await webhookSource(tx))
  if (!state) throw notPrepared()
  const [deliveryRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE shadow.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND shadow.id IS NOT NULL
        AND to_jsonb(active) IS DISTINCT FROM to_jsonb(shadow))::text AS different
    FROM core.webhook_deliveries active FULL JOIN core.webhook_deliveries_next shadow USING (id, created_at)
  `)
  const [identityRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE recorded.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND recorded.id IS NOT NULL AND
        (active.tenant_id, active.webhook_id, active.event_id, active.created_at, active.replay_of)
          IS DISTINCT FROM
        (recorded.tenant_id, recorded.webhook_id, recorded.event_id, recorded.created_at, recorded.replay_of))::text AS different
    FROM core.webhook_deliveries active FULL JOIN core.webhook_delivery_keys recorded USING (id)
  `)
  const [defaultRow] = await tx.query('SELECT count(*)::text AS count FROM core.webhook_deliveries_next_other')
  const deliveries = differences.parse(deliveryRow)
  const identities = differences.parse(identityRow)
  const { count: defaultPartitionRows } = v.strictObject({ count: rowCount }).parse(defaultRow)
  return {
    copyComplete: state.complete, deliveries, identities, defaultPartitionRows,
    ready: state.complete && [defaultPartitionRows, ...Object.values(deliveries), ...Object.values(identities)].every(count => count === '0'),
  }
}

export async function lockCompletedWebhookCopy(tx: SqlExecutor) {
  await lockWebhookPlan(tx)
  const state = await preparedWebhook(tx, await webhookSource(tx))
  if (!state?.complete) throw notPrepared()
}

export async function webhookCutoverComplete(tx: SqlExecutor) {
  const [row] = await tx.query('SELECT core.webhook_cutover_complete() AS complete')
  return row?.complete === true
}

export async function cutoverWebhooks(tx: SqlExecutor) {
  await tx.query("SET LOCAL lock_timeout = '250ms'")
  await tx.query("SET LOCAL statement_timeout = '1500ms'")
  const [row] = await tx.query('SELECT core.cutover_webhooks() AS switched')
  return v.strictObject({ switched: v.boolean() }).parse(row)
}
