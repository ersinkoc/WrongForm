import { setTimeout as delay } from 'node:timers/promises'
import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'
import { partitionEventBatchLimit } from './partition-event-shadow.js'
import { partitionSubmissionCursor } from './partition-submission-keys.js'

const monthsSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const rowCount = v.string().regex(/^(0|[1-9][0-9]*)$/u)
const differences = v.strictObject({ missing: rowCount, unexpected: rowCount, different: rowCount })
const layoutError = () => new WfError('partition.submission_shadow_layout', 'The response table does not match the prepared partition plan')
const notPrepared = () => new WfError('partition.submission_shadow_not_prepared', 'Prepare response partitions before copying or checking them')

async function lockSubmissionPlan(tx: SqlExecutor) {
  const [lock] = await tx.query("SELECT pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended('wrongform:submission-shadow', 0)) AS acquired")
  if (lock?.acquired !== true) throw new WfError('partition.submission_shadow_busy', 'Another response partition operation is running')
  await tx.query("SET LOCAL lock_timeout = '500ms'")
}

async function submissionSource(tx: SqlExecutor) {
  const [source] = await tx.query(`
    SELECT oid::text AS oid FROM pg_catalog.pg_class WHERE oid = pg_catalog.to_regclass('core.submissions')
      AND relkind = 'r' AND relrowsecurity AND relforcerowsecurity
  `)
  if (typeof source?.oid !== 'string') throw layoutError()
  return source.oid
}

async function preparedSubmission(tx: SqlExecutor, sourceOid: string) {
  const [state] = await tx.query(`
    SELECT (source_oid = $1 AND shadow_oid = pg_catalog.to_regclass('core.submissions_next')::oid::text AND EXISTS (
      SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid = $1::oid AND tgname = 'submission_partition_copy'
        AND tgtype = 29 AND tgenabled = 'O' AND tgfoid = 'core.sync_submission_partition()'::regprocedure
    )) IS TRUE AS matches, last_submission_id AS "lastSubmissionId", copy_complete AS complete
    FROM core.submission_partition_state WHERE singleton
  `, [sourceOid])
  if (!state) return null
  if (state.matches !== true) throw layoutError()
  return v.strictObject({ matches: v.literal(true), lastSubmissionId: partitionSubmissionCursor.nullable(), complete: v.boolean() }).parse(state)
}

export async function prepareSubmissionShadow(tx: SqlExecutor) {
  await lockSubmissionPlan(tx)
  const sourceOid = await submissionSource(tx)
  if (await preparedSubmission(tx, sourceOid)) return { prepared: false, state: 'prepared' as const }
  const months = monthsSchema.parse(await tx.query(`
    SELECT DISTINCT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month FROM core.submissions
    UNION
    SELECT to_char((statement_timestamp() AT TIME ZONE 'UTC') + step * interval '1 month', 'YYYY-MM')
    FROM pg_catalog.generate_series(0, 3) AS step ORDER BY month
  `))
  await tx.query(`
    CREATE TABLE core.submissions_next (
      LIKE core.submissions INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING GENERATED INCLUDING STORAGE,
      PRIMARY KEY (id, created_at),
      FOREIGN KEY (tenant_id, form_id, form_version_id) REFERENCES core.form_versions (tenant_id, form_id, id),
      FOREIGN KEY (tenant_id, form_id, link_id) REFERENCES core.access_links (tenant_id, form_id, id),
      FOREIGN KEY (tenant_id, session_id) REFERENCES core.respondent_sessions (tenant_id, id)
    ) PARTITION BY RANGE (created_at)
  `)
  await protectPartition(tx, 'submissions_next')
  await tx.query('CREATE INDEX submissions_next_form_created_idx ON core.submissions_next (tenant_id, form_id, created_at DESC)')
  await tx.query('CREATE INDEX submissions_next_form_status_idx ON core.submissions_next (tenant_id, form_id, status)')
  await tx.query('CREATE INDEX submissions_next_email_idx ON core.submissions_next (tenant_id, respondent_email)')
  await tx.query('CREATE INDEX submissions_next_values_idx ON core.submissions_next USING GIN (values jsonb_path_ops)')
  await tx.query('CREATE INDEX submissions_next_tags_idx ON core.submissions_next USING GIN (tags)')
  await tx.query('CREATE INDEX submissions_next_inbox_order_idx ON core.submissions_next (tenant_id, form_id, created_at DESC NULLS LAST, id DESC) WHERE deleted_at IS NULL')
  await tx.query('CREATE INDEX submissions_next_inbox_status_order_idx ON core.submissions_next (tenant_id, form_id, status, created_at DESC NULLS LAST, id DESC) WHERE deleted_at IS NULL')
  await tx.query('CREATE INDEX submissions_next_session_limit_idx ON core.submissions_next (tenant_id, form_id, session_id) WHERE session_id IS NOT NULL')
  await tx.query('CREATE INDEX submissions_next_verified_email_limit_idx ON core.submissions_next (tenant_id, form_id, verified_email_hash) WHERE verified_email_hash IS NOT NULL')
  await tx.query('CREATE INDEX submissions_next_verified_phone_limit_idx ON core.submissions_next (tenant_id, form_id, verified_phone_hash) WHERE verified_phone_hash IS NOT NULL')
  await tx.query('CREATE INDEX submissions_next_privacy_scan_idx ON core.submissions_next (tenant_id, form_version_id, id) WHERE anonymized_at IS NULL')
  await tx.query('CREATE INDEX submissions_next_protected_email_hashes_idx ON core.submissions_next USING GIN (protected_email_hashes) WHERE anonymized_at IS NULL')
  for (const { month } of months) {
    const start = new Date(month + '-01T00:00:00Z')
    const end = new Date(start)
    end.setUTCMonth(end.getUTCMonth() + 1)
    const child = 'submissions_next_' + month.replace('-', '_')
    await tx.query(`CREATE TABLE core.${child} PARTITION OF core.submissions_next FOR VALUES
      FROM ('${start.toISOString()}') TO ('${end.toISOString()}')`)
    await protectPartition(tx, child)
  }
  await tx.query('CREATE TABLE core.submissions_next_other PARTITION OF core.submissions_next DEFAULT')
  await protectPartition(tx, 'submissions_next_other')
  await tx.query(`INSERT INTO core.submission_partition_state (singleton, source_oid, shadow_oid)
    VALUES (true, $1, 'core.submissions_next'::regclass::oid::text)`, [sourceOid])
  await tx.query('LOCK TABLE ONLY core.submissions IN SHARE ROW EXCLUSIVE MODE')
  if (await submissionSource(tx) !== sourceOid) throw layoutError()
  await tx.query(`
    CREATE TRIGGER submission_partition_copy AFTER INSERT OR UPDATE OR DELETE ON core.submissions
    FOR EACH ROW EXECUTE FUNCTION core.sync_submission_partition()
  `)
  return { prepared: true, state: 'prepared' as const }
}

export async function copySubmissionBatch(tx: SqlExecutor, limit: number) {
  const batchSize = partitionEventBatchLimit.parse(limit)
  await lockSubmissionPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5s'")
  const state = await preparedSubmission(tx, await submissionSource(tx))
  if (!state) throw notPrepared()
  if (state.complete) return { copied: 0, complete: true }
  const [result] = await tx.query(`
    WITH batch AS MATERIALIZED (
      SELECT * FROM core.submissions WHERE id > COALESCE($1::text, '') ORDER BY id LIMIT $2 FOR NO KEY UPDATE
    ), copied AS (
      INSERT INTO core.submissions_next SELECT * FROM batch ORDER BY id
      ON CONFLICT (id, created_at) DO NOTHING RETURNING id
    )
    SELECT (SELECT count(*)::int FROM copied) AS copied, count(*)::int AS inspected, max(id) AS "lastSubmissionId" FROM batch
  `, [state.lastSubmissionId, batchSize])
  const batch = v.strictObject({
    copied: v.number().int().nonnegative(), inspected: v.number().int().nonnegative(), lastSubmissionId: partitionSubmissionCursor.nullable(),
  }).parse(result)
  const complete = batch.inspected < batchSize
  await tx.query('UPDATE core.submission_partition_state SET last_submission_id = $1, copy_complete = $2 WHERE singleton',
    [batch.lastSubmissionId ?? state.lastSubmissionId, complete])
  return { copied: batch.copied, complete }
}

export async function verifySubmissionShadow(tx: SqlExecutor) {
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
  await lockSubmissionPlan(tx)
  await tx.query("SET LOCAL statement_timeout = '5min'")
  const state = await preparedSubmission(tx, await submissionSource(tx))
  if (!state) throw notPrepared()
  const [submissionRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE shadow.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND shadow.id IS NOT NULL
        AND to_jsonb(active) IS DISTINCT FROM to_jsonb(shadow))::text AS different
    FROM core.submissions active FULL JOIN core.submissions_next shadow USING (id, created_at)
  `)
  const [identityRow] = await tx.query(`
    SELECT count(*) FILTER (WHERE recorded.id IS NULL)::text AS missing,
      count(*) FILTER (WHERE active.id IS NULL)::text AS unexpected,
      count(*) FILTER (WHERE active.id IS NOT NULL AND recorded.id IS NOT NULL AND
        (active.tenant_id, active.form_id, active.number, active.created_at, active.edit_token_hash, active.tracking_token_hash)
          IS DISTINCT FROM
        (recorded.tenant_id, recorded.form_id, recorded.number, recorded.created_at, recorded.edit_token_hash, recorded.tracking_token_hash))::text AS different
    FROM core.submissions active FULL JOIN core.submission_keys recorded USING (id)
  `)
  const [defaultRow] = await tx.query('SELECT count(*)::text AS count FROM core.submissions_next_other')
  const submissions = differences.parse(submissionRow)
  const identities = differences.parse(identityRow)
  const { count: defaultPartitionRows } = v.strictObject({ count: rowCount }).parse(defaultRow)
  return {
    copyComplete: state.complete, submissions, identities, defaultPartitionRows,
    ready: state.complete && [defaultPartitionRows, ...Object.values(submissions), ...Object.values(identities)].every(count => count === '0'),
  }
}

export async function lockCompletedSubmissionCopy(tx: SqlExecutor) {
  await lockSubmissionPlan(tx)
  const state = await preparedSubmission(tx, await submissionSource(tx))
  if (!state?.complete) throw notPrepared()
}

export async function submissionCutoverComplete(tx: SqlExecutor) {
  const [row] = await tx.query('SELECT core.submission_cutover_complete() AS complete')
  return row?.complete === true
}

async function cutoverSubmissions(tx: SqlExecutor) {
  await tx.query("SET LOCAL lock_timeout = '250ms'")
  await tx.query("SET LOCAL statement_timeout = '1500ms'")
  const [row] = await tx.query('SELECT core.cutover_submissions() AS switched')
  return v.strictObject({ switched: v.boolean() }).parse(row)
}

export async function switchPreparedSubmissions(database: Pick<DatabasePools, 'withPlatform'>) {
  const deadline = performance.now() + 900
  for (let attempt = 1; ; attempt++) {
    try { return await database.withPlatform('migrations', cutoverSubmissions) }
    catch (error) {
      if (typeof error !== 'object' || error === null || !('code' in error) || error.code !== '55P03') throw error
      const pause = 29 + attempt * 11
      if (attempt === 8 || performance.now() + pause >= deadline) {
        throw new WfError('partition.submission_cutover_busy', 'The response partition switch could not acquire its table locks')
      }
      await delay(pause)
    }
  }
}
