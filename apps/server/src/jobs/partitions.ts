import { v } from '@oxog/vld'
import type { DatabasePools, PluginJobQueue, SqlExecutor, WorkerJobQueue } from '@wrongform/kernel'
import { partitionTargets } from './partition-targets.js'

const name = 'core.partitions.prepare-months'
const cronPayload = v.strictObject({ kind: v.literal('cron') })
export const corePartitionName = v.string().regex(/^[a-z][a-z0-9_]{0,62}$/u)
type Target = typeof partitionTargets[number]
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>
type Database = Pick<DatabasePools, 'withPlatform'>

function monthStart(now: Date, offset: number) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString()
}

export async function protectPartition(tx: SqlExecutor, table: string) {
  const relation = 'core.' + corePartitionName.parse(table)
  await tx.query(`REVOKE ALL ON TABLE ${relation} FROM PUBLIC, wrongform_app`)
  await tx.query(`ALTER TABLE ${relation} ENABLE ROW LEVEL SECURITY`)
  await tx.query(`ALTER TABLE ${relation} FORCE ROW LEVEL SECURITY`)
  await tx.query(`CREATE POLICY tenant_isolation ON ${relation}
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), ''))`)
}

export async function protectAuditPartitionChanges(tx: SqlExecutor, table: string) {
  const relation = 'core.' + corePartitionName.parse(table)
  await tx.query(`CREATE TRIGGER audit_partition_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON ${relation}
    FOR EACH STATEMENT EXECUTE FUNCTION core.reject_audit_change()`)
}

async function prepareTable(tx: SqlExecutor, { table, column }: Target, now: Date) {
  const [record] = await tx.query(`
    SELECT c.oid::text AS oid, c.relrowsecurity AND c.relforcerowsecurity AND p.partstrat = 'r'
      AND p.partnatts = 1 AND p.partdefid = 0 AND EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute a WHERE a.attrelid = c.oid AND a.attnum = p.partattrs[0]
          AND a.attname = $2 AND a.atttypid = 'pg_catalog.timestamptz'::pg_catalog.regtype AND a.attnotnull
      ) AND EXISTS (
        SELECT 1 FROM pg_catalog.pg_attribute t WHERE t.attrelid = c.oid AND t.attname = 'tenant_id' AND NOT t.attisdropped
      ) AS supported
    FROM pg_catalog.pg_partitioned_table p JOIN pg_catalog.pg_class c ON c.oid = p.partrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'core' AND c.relname = $1
  `, [table, column])
  if (record?.supported !== true || typeof record.oid !== 'string') return 0
  const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:partition:' || $1, 0)) AS acquired", [table])
  if (lock?.acquired !== true) return 0
  await tx.query("SET LOCAL lock_timeout = '500ms'")
  await tx.query("SET LOCAL statement_timeout = '2s'")
  await tx.query("SET LOCAL TIME ZONE 'UTC'")
  await tx.query(`LOCK TABLE ONLY core.${table} IN SHARE UPDATE EXCLUSIVE MODE`)
  const [locked] = await tx.query(`
    SELECT 1 FROM pg_catalog.pg_partitioned_table
    WHERE partrelid = pg_catalog.to_regclass($1) AND partrelid = $2::pg_catalog.oid AND partdefid = 0
  `, ['core.' + table, record.oid])
  if (!locked) return 0
  let created = 0
  for (let offset = 0; offset < 4; offset += 1) {
    const start = monthStart(now, offset)
    const end = monthStart(now, offset + 1)
    const [existing] = await tx.query(`
      SELECT 1 FROM pg_catalog.pg_inherits i JOIN pg_catalog.pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = $1::pg_catalog.oid AND pg_catalog.pg_get_expr(c.relpartbound, c.oid) =
        pg_catalog.format('FOR VALUES FROM (%L) TO (%L)', $2::timestamptz, $3::timestamptz)
    `, [record.oid, start, end])
    if (existing) continue
    const child = table + '_' + start.slice(0, 7).replace('-', '_')
    // The table and column come from partitionTargets. Bounds are generated UTC timestamps.
    await tx.query(`CREATE TABLE core.${child} (LIKE core.${table} INCLUDING DEFAULTS INCLUDING CONSTRAINTS
      INCLUDING GENERATED INCLUDING STORAGE, CHECK (${column} >= TIMESTAMPTZ '${start}' AND ${column} < TIMESTAMPTZ '${end}'))`)
    await protectPartition(tx, child)
    if (table === 'audit_log') await protectAuditPartitionChanges(tx, child)
    await tx.query(`ALTER TABLE core.${table} ATTACH PARTITION core.${child} FOR VALUES FROM ('${start}') TO ('${end}')`)
    created += 1
  }
  return created
}

export async function maintainMonthlyPartitions(database: Database, signal: AbortSignal, report: (table: Target['table']) => void) {
  signal.throwIfAborted()
  const [clock] = await database.withPlatform('jobs', tx => tx.query('SELECT statement_timestamp() AS now'))
  const now = v.date().parse(clock?.now)
  let created = 0
  for (const target of partitionTargets) {
    signal.throwIfAborted()
    try { created += await database.withPlatform('jobs', tx => prepareTable(tx, target, now)) }
    catch {
      signal.throwIfAborted()
      report(target.table)
    }
  }
  return created
}

export async function startMonthlyPartitionMaintenance(queue: Queue, database: Database, report: (table: Target['table']) => void) {
  await queue.ensureQueue(name)
  await queue.configureCron(name, '23 0 * * *', 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    await maintainMonthlyPartitions(database, signal, report)
  })
}
