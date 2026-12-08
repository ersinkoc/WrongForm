import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'
import { ensurePartitionEventKeys, lockPartitionEventBatch, partitionEventCursor } from './partition-event-keys.js'

const monthSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const layoutError = () => new WfError('partition.event_shadow_layout', 'The submission event layout does not match the prepared partition plan')

const storedState = v.strictObject({ checked: v.boolean(), lastEventId: partitionEventCursor.nullable(), complete: v.boolean() })
export const partitionEventBatchLimit = v.number().int().min(1).max(500)

async function lockSubmissionEventPlan(tx: SqlExecutor) {
  const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:submission-event-shadow', 0)) AS acquired")
  if (lock?.acquired !== true) throw new WfError('partition.event_shadow_busy', 'Another submission event partition operation is running')
  await tx.query("SET LOCAL lock_timeout = '500ms'")
}

async function preparation(tx: SqlExecutor, sourceOid: string) {
  const [row] = await tx.query(`SELECT (
      source_oid = $1 AND shadow_oid = pg_catalog.to_regclass('core.submission_events_next')::oid::text
      AND EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = $1::oid
        AND tgname = 'submission_event_partition_copy' AND tgenabled = 'O'
        AND tgfoid = 'core.sync_submission_event_partition()'::regprocedure)
    ) IS TRUE AS checked, last_event_id AS "lastEventId", copy_complete AS complete
    FROM core.submission_event_partition_state WHERE singleton`, [sourceOid])
  if (!row) return null
  const state = storedState.parse(row)
  if (!state.checked) throw layoutError()
  return state
}

async function eventSource(tx: SqlExecutor) {
  const [source] = await tx.query(`SELECT oid::text AS oid FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('core.submission_events')
    AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity`)
  if (typeof source?.oid !== 'string') throw layoutError()
  return source.oid
}

export async function prepareSubmissionEventShadow(tx: SqlExecutor) {
  await lockSubmissionEventPlan(tx)
  const sourceOid = await eventSource(tx)
  if (await preparation(tx, sourceOid)) return { prepared: false, state: 'prepared' as const }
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
    VALUES (true, $1, 'core.submission_events_next'::regclass::oid::text)`, [sourceOid])
  await tx.query('LOCK TABLE ONLY core.submission_events IN SHARE ROW EXCLUSIVE MODE')
  const [lockedSource] = await tx.query("SELECT pg_catalog.to_regclass('core.submission_events')::oid::text AS oid")
  if (lockedSource?.oid !== sourceOid) throw layoutError()
  await tx.query(`CREATE TRIGGER submission_event_partition_copy AFTER INSERT OR UPDATE OR DELETE ON core.submission_events
    FOR EACH ROW EXECUTE FUNCTION core.sync_submission_event_partition()`)
  return { prepared: true, state: 'prepared' as const }
}

export async function copySubmissionEventBatch(tx: SqlExecutor, limit: number) {
  const batchSize = partitionEventBatchLimit.parse(limit)
  await lockSubmissionEventPlan(tx)
  const sourceOid = await eventSource(tx)
  const state = await preparation(tx, sourceOid)
  if (!state) throw new WfError('partition.event_shadow_not_prepared', 'Prepare submission event partitions before copying')
  if (state.complete) return { copied: 0, complete: true }

  const ids = await lockPartitionEventBatch(tx, batchSize, state.lastEventId ?? undefined)
  if (ids.length > 0) {
    await ensurePartitionEventKeys(tx, ids)
    await tx.query(`INSERT INTO core.submission_events_next (id, tenant_id, submission_id, type, actor, data, created_at)
      SELECT id, tenant_id, submission_id, type, actor, data, created_at FROM core.submission_events
      WHERE id = ANY($1::text[]) ORDER BY id
      ON CONFLICT (id, created_at) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, submission_id = EXCLUDED.submission_id,
        type = EXCLUDED.type, actor = EXCLUDED.actor, data = EXCLUDED.data`, [ids])
  }
  const complete = ids.length < batchSize
  await tx.query('UPDATE core.submission_event_partition_state SET last_event_id = $1, copy_complete = $2 WHERE singleton',
    [ids.at(-1) ?? state.lastEventId, complete])
  return { copied: ids.length, complete }
}

const rowCount = v.string().regex(/^(0|[1-9][0-9]*)$/u)
const differences = v.strictObject({ missing: rowCount, unexpected: rowCount, different: rowCount })
const defaultRows = v.strictObject({ count: rowCount })

export async function verifySubmissionEventShadow(tx: SqlExecutor) {
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
  await lockSubmissionEventPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5min'")
  const sourceOid = await eventSource(tx)
  const state = await preparation(tx, sourceOid)
  if (!state) throw new WfError('partition.event_shadow_not_prepared', 'Prepare submission event partitions before verification')

  const [eventRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE shadow.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND shadow.id IS NOT NULL
        AND (active.tenant_id, active.submission_id, active.type, active.actor, active.data)
          IS DISTINCT FROM (shadow.tenant_id, shadow.submission_id, shadow.type, shadow.actor, shadow.data))::text AS different
    FROM core.submission_events active FULL JOIN core.submission_events_next shadow USING (id, created_at)
  `)
  const [identityRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE recorded.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND recorded.id IS NOT NULL AND
        (active.tenant_id, active.created_at) IS DISTINCT FROM (recorded.tenant_id, recorded.created_at))::text AS different
    FROM core.submission_events active FULL JOIN core.submission_event_keys recorded USING (id)
  `)
  const [defaultRow] = await tx.query('SELECT count(*)::text AS count FROM core.submission_events_next_other')
  const events = differences.parse(eventRow)
  const identities = differences.parse(identityRow)
  const { count: defaultPartitionRows } = defaultRows.parse(defaultRow)
  const ready = state.complete && defaultPartitionRows === '0'
    && Object.values(events).every(count => count === '0') && Object.values(identities).every(count => count === '0')
  return { copyComplete: state.complete, events, identities, defaultPartitionRows, ready }
}

async function requireCompletedEventCopy(tx: SqlExecutor) {
  const state = await preparation(tx, await eventSource(tx))
  if (!state?.complete) throw new WfError('partition.event_shadow_incomplete', 'Copy the submission event history before validating its reference')
}

async function shadowResponseReference(tx: SqlExecutor) {
  const [row] = await tx.query(`SELECT convalidated AS validated,
    confrelid = 'core.submissions'::regclass AND contype = 'f' AND NOT condeferrable
      AND confupdtype = 'a' AND confdeltype = 'a' AND confmatchtype = 's'
      AND ARRAY(SELECT attribute.attname FROM unnest(conkey) WITH ORDINALITY AS key(number, position)
        JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = conrelid AND attribute.attnum = key.number ORDER BY key.position)
        = ARRAY['tenant_id', 'submission_id']::name[]
      AND ARRAY(SELECT attribute.attname FROM unnest(confkey) WITH ORDINALITY AS key(number, position)
        JOIN pg_catalog.pg_attribute attribute ON attribute.attrelid = confrelid AND attribute.attnum = key.number ORDER BY key.position)
        = ARRAY['tenant_id', 'id']::name[] AS matches
    FROM pg_catalog.pg_constraint WHERE conrelid = 'core.submission_events_next'::regclass
      AND conname = 'submission_events_next_submission_fkey'`)
  if (!row) return null
  if (row.matches !== true || typeof row.validated !== 'boolean') throw layoutError()
  return { validated: row.validated }
}

export async function prepareSubmissionEventReference(tx: SqlExecutor) {
  await lockSubmissionEventPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '2s'")
  await requireCompletedEventCopy(tx)
  if (await shadowResponseReference(tx)) return false
  await tx.query(`ALTER TABLE core.submission_events_next ADD CONSTRAINT submission_events_next_submission_fkey
    FOREIGN KEY (tenant_id, submission_id) REFERENCES core.submissions (tenant_id, id) NOT VALID`)
  return true
}

export async function validateSubmissionEventReference(tx: SqlExecutor) {
  await lockSubmissionEventPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5min'")
  await requireCompletedEventCopy(tx)
  const reference = await shadowResponseReference(tx)
  if (!reference) throw layoutError()
  if (reference.validated) return
  await tx.query('ALTER TABLE core.submission_events_next VALIDATE CONSTRAINT submission_events_next_submission_fkey')
}

export async function submissionEventCutoverComplete(tx: SqlExecutor) {
  const [row] = await tx.query('SELECT core.submission_event_cutover_complete() AS complete')
  return row?.complete === true
}

export async function cutoverSubmissionEvents(tx: SqlExecutor) {
  await tx.query("SET LOCAL lock_timeout = '250ms'")
  await tx.query("SET LOCAL statement_timeout = '1500ms'")
  const [row] = await tx.query('SELECT core.cutover_submission_events() AS switched')
  return v.strictObject({ switched: v.boolean() }).parse(row)
}
