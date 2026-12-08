import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'

const monthsSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const layoutError = () => new WfError('partition.audit_shadow_layout', 'The audit log does not match the prepared partition plan')

async function lockAuditPlan(tx: SqlExecutor) {
  const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:audit-shadow', 0)) AS acquired")
  if (lock?.acquired !== true) throw new WfError('partition.audit_shadow_busy', 'Another audit partition operation is running')
  await tx.query("SET LOCAL lock_timeout = '500ms'")
}

async function auditSource(tx: SqlExecutor) {
  const [source] = await tx.query(`
    SELECT oid::text AS oid FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('core.audit_log')
      AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity
  `)
  if (typeof source?.oid !== 'string') throw layoutError()
  return source.oid
}

async function preparedAudit(tx: SqlExecutor, sourceOid: string) {
  const [state] = await tx.query(`
    SELECT (source_oid = $1 AND shadow_oid = pg_catalog.to_regclass('core.audit_log_next')::oid::text AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = $1::oid AND tgname = 'audit_log_partition_copy'
        AND tgnewtable = 'audit_partition_inserted' AND tgenabled = 'O' AND tgfoid = 'core.sync_audit_partition()'::regprocedure
    )) IS TRUE AS matches FROM core.audit_partition_state WHERE singleton
  `, [sourceOid])
  if (!state) return false
  if (state.matches !== true) throw layoutError()
  return true
}

export async function prepareAuditShadow(tx: SqlExecutor) {
  await lockAuditPlan(tx)
  const sourceOid = await auditSource(tx)
  if (await preparedAudit(tx, sourceOid)) return { prepared: false, state: 'prepared' as const }
  const months = monthsSchema.parse(await tx.query(`
    SELECT DISTINCT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month FROM core.audit_log
    UNION
    SELECT to_char((statement_timestamp() AT TIME ZONE 'UTC') + step * interval '1 month', 'YYYY-MM')
    FROM pg_catalog.generate_series(0, 3) AS step ORDER BY month
  `))
  await tx.query(`
    CREATE TABLE core.audit_log_next (
      LIKE core.audit_log INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING STORAGE,
      PRIMARY KEY (id, occurred_at)
    ) PARTITION BY RANGE (occurred_at)
  `)
  await protectPartition(tx, 'audit_log_next')
  await tx.query('CREATE INDEX audit_log_next_tenant_occurred_idx ON core.audit_log_next (tenant_id, occurred_at DESC)')
  await tx.query('CREATE INDEX audit_log_next_tenant_subject_idx ON core.audit_log_next (tenant_id, subject_type, subject_id)')
  await tx.query('CREATE INDEX audit_log_next_tenant_seq_idx ON core.audit_log_next (tenant_id, seq)')
  await tx.query(`
    CREATE TRIGGER audit_log_next_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON core.audit_log_next
    FOR EACH STATEMENT EXECUTE FUNCTION core.reject_audit_change()
  `)
  for (const { month } of months) {
    const start = new Date(month + '-01T00:00:00Z')
    const end = new Date(start)
    end.setUTCMonth(end.getUTCMonth() + 1)
    const child = 'audit_log_next_' + month.replace('-', '_')
    await tx.query(`CREATE TABLE core.${child} PARTITION OF core.audit_log_next FOR VALUES
      FROM ('${start.toISOString()}') TO ('${end.toISOString()}')`)
    await protectPartition(tx, child)
  }
  await tx.query('CREATE TABLE core.audit_log_next_other PARTITION OF core.audit_log_next DEFAULT')
  await protectPartition(tx, 'audit_log_next_other')
  await tx.query(`INSERT INTO core.audit_partition_state (singleton, source_oid, shadow_oid)
    VALUES (true, $1, 'core.audit_log_next'::regclass::oid::text)`, [sourceOid])
  await tx.query('LOCK TABLE ONLY core.audit_log IN SHARE ROW EXCLUSIVE MODE')
  if (await auditSource(tx) !== sourceOid) throw layoutError()
  await tx.query(`
    CREATE TRIGGER audit_log_partition_copy AFTER INSERT ON core.audit_log REFERENCING NEW TABLE AS audit_partition_inserted
    FOR EACH STATEMENT EXECUTE FUNCTION core.sync_audit_partition()
  `)
  return { prepared: true, state: 'prepared' as const }
}
