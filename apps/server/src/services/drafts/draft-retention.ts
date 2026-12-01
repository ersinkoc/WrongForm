import { v } from '@oxog/vld'
import type { DatabasePools, PluginJobQueue, WorkerJobQueue } from '@wrongform/kernel'
import { draftHistoryLimit } from './draft-history.js'

const name = 'core.retention.run'
const cron = '0 3 * * *'
const batchSize = 100
const retentionHours = 30 * 24
const candidateSchema = v.strictObject({ id: v.string(), tenant_id: v.string() })
const cronPayload = v.strictObject({ kind: v.literal('cron') })
type Database = Pick<DatabasePools, 'withPlatform'>
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

async function pruneForm(database: Database, tenantId: string, formId: string) {
  await database.withPlatform('jobs', async sql => {
    const [locked] = await sql.query(`
      SELECT id FROM core.forms WHERE tenant_id = $1 AND id = $2 FOR UPDATE SKIP LOCKED
    `, [tenantId, formId])
    if (!locked) return

    await sql.query(`
      WITH policy AS (
        SELECT LEAST(f.draft_rev - $3::bigint, publication.draft_rev) AS last_rev
        FROM core.forms f
        CROSS JOIN LATERAL (
          SELECT draft_rev FROM core.form_versions WHERE tenant_id = $1 AND form_id = $2 ORDER BY version DESC LIMIT 1
        ) publication
        WHERE f.tenant_id = $1 AND f.id = $2
      ), tx_ranges AS (
        SELECT tx_id, MIN(rev) AS first_rev, MAX(rev) AS last_rev, MAX(created_at) AS newest, COUNT(*) AS size
        FROM core.form_ops WHERE tenant_id = $1 AND form_id = $2 GROUP BY tx_id
      ), boundary AS (
        SELECT LEAST(policy.last_rev + 1, MIN(tx_ranges.first_rev) FILTER (
          WHERE tx_ranges.last_rev > policy.last_rev OR tx_ranges.newest >= statement_timestamp() - $4::integer * interval '1 hour'
            OR tx_ranges.last_rev - tx_ranges.first_rev + 1 <> tx_ranges.size
        )) AS first_retained
        FROM policy CROSS JOIN tx_ranges GROUP BY policy.last_rev
      ), removed AS (
        DELETE FROM core.form_ops op USING tx_ranges, boundary
        WHERE op.tenant_id = $1 AND op.form_id = $2 AND op.tx_id = tx_ranges.tx_id
          AND tx_ranges.last_rev < boundary.first_retained
        RETURNING op.tenant_id, op.form_id, op.op_id
      )
      INSERT INTO core.form_pruned_op_ids (tenant_id, form_id, op_id)
      SELECT tenant_id, form_id, op_id FROM removed
    `, [tenantId, formId, draftHistoryLimit, retentionHours])
  })
}

async function pruneDraftHistory(database: Database, signal: AbortSignal) {
  let after: string | null = null
  for (;;) {
    signal.throwIfAborted()
    const rows = await database.withPlatform('jobs', sql => sql.query(`
      SELECT f.id, f.tenant_id FROM core.forms f
      WHERE ($1::text IS NULL OR f.id > $1) AND f.draft_rev > $2 AND EXISTS (
        SELECT 1 FROM core.form_versions v WHERE v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.draft_rev > 0
      ) AND EXISTS (
        SELECT 1 FROM (
          SELECT rev, created_at FROM core.form_ops WHERE tenant_id = f.tenant_id AND form_id = f.id ORDER BY rev LIMIT 1
        ) oldest WHERE oldest.rev <= f.draft_rev - $2
          AND oldest.created_at < statement_timestamp() - $4::integer * interval '1 hour'
      )
      ORDER BY f.id LIMIT $3
    `, [after, draftHistoryLimit, batchSize, retentionHours]))
    for (const raw of rows) {
      signal.throwIfAborted()
      const { id, tenant_id: tenantId } = candidateSchema.parse(raw)
      await pruneForm(database, tenantId, id)
      after = id
    }
    if (rows.length < batchSize) return
  }
}

export async function startDraftHistoryWorker(database: Database, queue: Queue, enabled: boolean) {
  if (!enabled) {
    await queue.configureCron(name, null, 'core')
    return async () => {}
  }
  await queue.ensureQueue(name)
  await queue.configureCron(name, cron, 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    await pruneDraftHistory(database, signal)
  })
}
