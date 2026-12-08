import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'

const monthSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const layoutError = () => new WfError('partition.event_shadow_layout', 'The submission event layout does not match the prepared partition plan')

export async function prepareSubmissionEventShadow(tx: SqlExecutor) {
  const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:submission-event-shadow', 0)) AS acquired")
  if (lock?.acquired !== true) throw new WfError('partition.event_shadow_busy', 'Another submission event preparation is running')
  await tx.query("SET LOCAL lock_timeout = '500ms'")
  const [source] = await tx.query(`SELECT oid::text AS oid FROM pg_catalog.pg_class WHERE oid = 'core.submission_events'::regclass
    AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity`)
  if (typeof source?.oid !== 'string') throw layoutError()
  const [state] = await tx.query(`SELECT source_oid AS "sourceOid", shadow_oid AS "shadowOid", pg_catalog.to_regclass('core.submission_events_next')::oid::text AS actual,
    EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = 'core.submission_events'::regclass
      AND tgname = 'submission_event_partition_copy' AND tgenabled = 'O') AS copying
    FROM core.submission_event_partition_state WHERE singleton`)
  if (state) {
    if (state.sourceOid !== source.oid || state.shadowOid !== state.actual || state.copying !== true) throw layoutError()
    return { prepared: false, state: 'prepared' as const }
  }
  const months = monthSchema.parse(await tx.query(`
    SELECT DISTINCT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month FROM core.submission_events
    UNION
    SELECT to_char((statement_timestamp() AT TIME ZONE 'UTC') + step * interval '1 month', 'YYYY-MM')
    FROM pg_catalog.generate_series(0, 3) AS step ORDER BY month
  `))
  await tx.query(`
    CREATE TABLE core.submission_events_next (
      LIKE core.submission_events INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING STORAGE,
      PRIMARY KEY (id, created_at)
    ) PARTITION BY RANGE (created_at)
  `)
  await protectPartition(tx, 'submission_events_next')
  await tx.query('CREATE INDEX submission_events_next_timeline_idx ON core.submission_events_next (tenant_id, submission_id, created_at, id)')
  for (const { month } of months) {
    const start = new Date(month + '-01T00:00:00Z')
    const end = new Date(start)
    end.setUTCMonth(end.getUTCMonth() + 1)
    const child = 'submission_events_next_' + month.replace('-', '_')
    await tx.query(`CREATE TABLE core.${child} PARTITION OF core.submission_events_next FOR VALUES
      FROM ('${start.toISOString()}') TO ('${end.toISOString()}')`)
    await protectPartition(tx, child)
  }
  await tx.query('CREATE TABLE core.submission_events_next_other PARTITION OF core.submission_events_next DEFAULT')
  await protectPartition(tx, 'submission_events_next_other')
  await tx.query(`INSERT INTO core.submission_event_partition_state (singleton, source_oid, shadow_oid)
    VALUES (true, $1, 'core.submission_events_next'::regclass::oid::text)`, [source.oid])
  await tx.query('LOCK TABLE ONLY core.submission_events IN SHARE ROW EXCLUSIVE MODE')
  const [lockedSource] = await tx.query("SELECT pg_catalog.to_regclass('core.submission_events')::oid::text AS oid")
  if (lockedSource?.oid !== source.oid) throw layoutError()
  await tx.query(`CREATE TRIGGER submission_event_partition_copy AFTER INSERT OR UPDATE OR DELETE ON core.submission_events
    FOR EACH ROW EXECUTE FUNCTION core.sync_submission_event_partition()`)
  return { prepared: true, state: 'prepared' as const }
}
