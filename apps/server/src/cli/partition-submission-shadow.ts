import { v } from '@oxog/vld'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { protectPartition } from '../jobs/partitions.js'

const monthsSchema = v.array(v.strictObject({ month: v.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/u) })).max(1_200)
const layoutError = () => new WfError('partition.submission_shadow_layout', 'The response table does not match the prepared partition plan')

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
    )) IS TRUE AS matches FROM core.submission_partition_state WHERE singleton
  `, [sourceOid])
  if (!state) return false
  if (state.matches !== true) throw layoutError()
  return true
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
