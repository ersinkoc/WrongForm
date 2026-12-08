import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { corePartitionName, protectAuditPartitionChanges, protectPartition } from '../jobs/partitions.js'
import { partitionEventBatchLimit } from './partition-event-shadow.js'

const monthsSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const rowCount = v.string().regex(/^(0|[1-9][0-9]*)$/u)
const differences = v.strictObject({ missing: rowCount, unexpected: rowCount, different: rowCount })
const countRow = v.strictObject({ count: rowCount })
const layoutError = () => new WfError('partition.audit_shadow_layout', 'The audit log does not match the prepared partition plan')
const notPrepared = () => new WfError('partition.audit_shadow_not_prepared', 'Prepare audit partitions before copying or checking them')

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
    )) IS TRUE AS matches, last_event_id AS "lastEventId", copy_complete AS complete
    FROM core.audit_partition_state WHERE singleton
  `, [sourceOid])
  if (!state) return null
  if (state.matches !== true) throw layoutError()
  return v.strictObject({ matches: v.literal(true), lastEventId: v.string().nullable(), complete: v.boolean() }).parse(state)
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
    await protectAuditPartitionChanges(tx, child)
  }
  await tx.query('CREATE TABLE core.audit_log_next_other PARTITION OF core.audit_log_next DEFAULT')
  await protectPartition(tx, 'audit_log_next_other')
  await protectAuditPartitionChanges(tx, 'audit_log_next_other')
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

export async function copyAuditBatch(tx: SqlExecutor, limit: number) {
  const batchSize = partitionEventBatchLimit.parse(limit)
  await lockAuditPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5s'")
  const state = await preparedAudit(tx, await auditSource(tx))
  if (!state) throw notPrepared()
  if (state.complete) return { copied: 0, complete: true }
  const [result] = await tx.query(`
    WITH batch AS MATERIALIZED (
      SELECT id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data, ip, prev_hash, hash, source_event_id
      FROM core.audit_log WHERE $1::text IS NULL OR id > $1 ORDER BY id LIMIT $2
    ), copied AS (
      INSERT INTO core.audit_log_next (
        id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data, ip, prev_hash, hash, source_event_id
      )
      SELECT id, tenant_id, seq, occurred_at, actor, action, subject_type, subject_id, data, ip, prev_hash, hash, source_event_id
      FROM batch ORDER BY id
      ON CONFLICT (id, occurred_at) DO NOTHING RETURNING id
    )
    SELECT (SELECT count(*)::int FROM copied) AS copied, count(*)::int AS inspected, max(id) AS "lastEventId" FROM batch
  `, [state.lastEventId, batchSize])
  const batch = v.strictObject({
    copied: v.number().int().nonnegative(), inspected: v.number().int().nonnegative(), lastEventId: v.string().nullable(),
  }).parse(result)
  const complete = batch.inspected < batchSize
  await tx.query('UPDATE core.audit_partition_state SET last_event_id = $1, copy_complete = $2 WHERE singleton',
    [batch.lastEventId ?? state.lastEventId, complete])
  return { copied: batch.copied, complete }
}

export async function verifyAuditShadow(tx: SqlExecutor) {
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
  await lockAuditPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5min'")
  const state = await preparedAudit(tx, await auditSource(tx))
  if (!state) throw notPrepared()
  const [auditRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE shadow.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND shadow.id IS NOT NULL AND
        (active.tenant_id, active.seq, active.actor, active.action, active.subject_type, active.subject_id, active.data,
          active.ip, active.prev_hash, active.hash, active.source_event_id)
        IS DISTINCT FROM
        (shadow.tenant_id, shadow.seq, shadow.actor, shadow.action, shadow.subject_type, shadow.subject_id, shadow.data,
          shadow.ip, shadow.prev_hash, shadow.hash, shadow.source_event_id))::text AS different
    FROM core.audit_log active FULL JOIN core.audit_log_next shadow USING (id, occurred_at)
  `)
  const [identityRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE recorded.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND recorded.id IS NOT NULL AND
        (active.tenant_id, active.seq, active.occurred_at, active.source_event_id)
          IS DISTINCT FROM (recorded.tenant_id, recorded.seq, recorded.occurred_at, recorded.source_event_id))::text AS different
    FROM core.audit_log active FULL JOIN core.audit_log_event_keys recorded USING (id)
  `)
  const [chainRow] = await tx.query(`
    WITH chain AS (
      SELECT tenant_id, tenant_key, seq, previous_hash, hash,
        lag(hash) OVER (PARTITION BY tenant_key ORDER BY seq) AS predecessor
      FROM core.audit_chain
    )
    SELECT count(*)::text AS count FROM core.audit_log active FULL JOIN chain
      ON COALESCE(active.tenant_id, '') = chain.tenant_key AND active.seq = chain.seq
    WHERE active.id IS NULL OR chain.hash IS NULL
      OR active.tenant_id IS DISTINCT FROM chain.tenant_id
      OR chain.previous_hash IS DISTINCT FROM COALESCE(chain.predecessor, core.audit_chain_seed(active.tenant_id))
      OR chain.hash IS DISTINCT FROM core.audit_chain_hash(active, chain.previous_hash)
  `)
  const [defaultRow] = await tx.query('SELECT count(*)::text AS count FROM core.audit_log_next_other')
  const audits = differences.parse(auditRow)
  const identities = differences.parse(identityRow)
  const { count: chainProblems } = countRow.parse(chainRow)
  const { count: defaultPartitionRows } = countRow.parse(defaultRow)
  return {
    copyComplete: state.complete, audits, identities, chainProblems, defaultPartitionRows,
    ready: state.complete && [chainProblems, defaultPartitionRows, ...Object.values(audits), ...Object.values(identities)].every(count => count === '0'),
  }
}

export async function protectAuditShadowChildren(tx: SqlExecutor) {
  await lockAuditPlan(tx)
  const state = await preparedAudit(tx, await auditSource(tx))
  if (!state?.complete) throw notPrepared()
  const children = v.array(v.strictObject({ name: corePartitionName })).parse(await tx.query(`
    SELECT c.relname AS name FROM pg_catalog.pg_inherits i
    JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'core'
    WHERE i.inhparent = 'core.audit_log_next'::regclass AND NOT EXISTS (
      SELECT FROM pg_catalog.pg_trigger guard WHERE guard.tgrelid = c.oid AND guard.tgname = 'audit_partition_append_only'
    )
  `))
  for (const { name } of children) await protectAuditPartitionChanges(tx, name)
}

export async function auditCutoverComplete(tx: SqlExecutor) {
  const [row] = await tx.query('SELECT core.audit_cutover_complete() AS complete')
  return row?.complete === true
}

export async function cutoverAudit(tx: SqlExecutor) {
  await tx.query("SET LOCAL lock_timeout = '250ms'")
  await tx.query("SET LOCAL statement_timeout = '1500ms'")
  const [row] = await tx.query('SELECT core.cutover_audit() AS switched')
  return v.strictObject({ switched: v.boolean() }).parse(row)
}
