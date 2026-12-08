import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'

const monthsSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const layoutError = () => new WfError('partition.webhook_shadow_layout', 'The webhook delivery table does not match the prepared partition plan')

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
    )) IS TRUE AS matches FROM core.webhook_partition_state WHERE singleton
  `, [sourceOid])
  if (!state) return false
  if (state.matches !== true) throw layoutError()
  return true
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
