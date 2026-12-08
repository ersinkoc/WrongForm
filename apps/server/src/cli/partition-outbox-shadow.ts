import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'

const monthsSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const layoutError = () => new WfError('partition.outbox_shadow_layout', 'The outbox table does not match the prepared partition plan')

async function lockOutboxPlan(tx: SqlExecutor) {
  const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:outbox-shadow', 0)) AS acquired")
  if (lock?.acquired !== true) throw new WfError('partition.outbox_shadow_busy', 'Another outbox partition operation is running')
  await tx.query("SET LOCAL lock_timeout = '500ms'")
}

async function outboxSource(tx: SqlExecutor) {
  const [source] = await tx.query(`
    SELECT oid::text AS oid FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('core.outbox')
      AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity
  `)
  if (typeof source?.oid !== 'string') throw layoutError()
  return source.oid
}

async function preparedOutbox(tx: SqlExecutor, sourceOid: string) {
  const [state] = await tx.query(`
    SELECT (source_oid = $1 AND shadow_oid = pg_catalog.to_regclass('core.outbox_next')::oid::text AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = $1::oid AND tgname = 'outbox_partition_copy'
        AND tgenabled = 'O' AND tgfoid = 'core.sync_outbox_partition()'::regprocedure
    )) IS TRUE AS matches FROM core.outbox_partition_state WHERE singleton
  `, [sourceOid])
  if (!state) return false
  if (state.matches !== true) throw layoutError()
  return true
}

export async function prepareOutboxShadow(tx: SqlExecutor) {
  await lockOutboxPlan(tx)
  const sourceOid = await outboxSource(tx)
  if (await preparedOutbox(tx, sourceOid)) return { prepared: false, state: 'prepared' as const }
  const months = monthsSchema.parse(await tx.query(`
    SELECT DISTINCT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month FROM core.outbox
    UNION
    SELECT to_char((statement_timestamp() AT TIME ZONE 'UTC') + step * interval '1 month', 'YYYY-MM')
    FROM pg_catalog.generate_series(0, 3) AS step ORDER BY month
  `))
  await tx.query(`
    CREATE TABLE core.outbox_next (
      LIKE core.outbox INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING STORAGE,
      PRIMARY KEY (id, occurred_at)
    ) PARTITION BY RANGE (occurred_at)
  `)
  await protectPartition(tx, 'outbox_next')
  await tx.query('CREATE INDEX outbox_next_pending_idx ON core.outbox_next (occurred_at) WHERE dispatched_at IS NULL')
  await tx.query(`
    CREATE INDEX outbox_next_submission_notification_idx ON core.outbox_next (tenant_id, (payload->'subject'->>'id'), type)
      WHERE type IN ('submission.created', 'core.notify_team_requested', 'core.notify_team_completed', 'core.notify_receipt_completed')
  `)
  for (const { month } of months) {
    const start = new Date(month + '-01T00:00:00Z')
    const end = new Date(start)
    end.setUTCMonth(end.getUTCMonth() + 1)
    const child = 'outbox_next_' + month.replace('-', '_')
    await tx.query(`CREATE TABLE core.${child} PARTITION OF core.outbox_next FOR VALUES
      FROM ('${start.toISOString()}') TO ('${end.toISOString()}')`)
    await protectPartition(tx, child)
  }
  await tx.query('CREATE TABLE core.outbox_next_other PARTITION OF core.outbox_next DEFAULT')
  await protectPartition(tx, 'outbox_next_other')
  await tx.query(`INSERT INTO core.outbox_partition_state (singleton, source_oid, shadow_oid)
    VALUES (true, $1, 'core.outbox_next'::regclass::oid::text)`, [sourceOid])
  await tx.query('LOCK TABLE ONLY core.outbox IN SHARE ROW EXCLUSIVE MODE')
  if (await outboxSource(tx) !== sourceOid) throw layoutError()
  await tx.query(`CREATE TRIGGER outbox_partition_copy AFTER INSERT OR UPDATE OR DELETE ON core.outbox
    FOR EACH ROW EXECUTE FUNCTION core.sync_outbox_partition()`)
  return { prepared: true, state: 'prepared' as const }
}
