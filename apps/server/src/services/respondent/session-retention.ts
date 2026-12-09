import { v } from '@oxog/vld'
import type { DatabasePools, PluginJobQueue, SqlExecutor, WorkerJobQueue } from '@wrongform/kernel'

import { withAssignedMaintenance } from '../tenancy/assigned-maintenance.js'
import type { TenantJobAssignment } from '../tenancy/job-placement.js'

const name = 'core.respondents.retention'
const batchSize = 100
const cronPayload = v.strictObject({ kind: v.literal('cron') })
type Database = Pick<DatabasePools, 'withPlatform'>
type Queue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

async function pruneRespondentRecords(database: Database, signal: AbortSignal, assignment?: TenantJobAssignment) {
  signal.throwIfAborted()
  const [time] = await database.withPlatform('jobs', sql => sql.query(`
    SELECT statement_timestamp() - interval '720 hours' AS cutoff
  `))
  const cutoff = v.date().parse(time?.cutoff)
  for (;;) {
    signal.throwIfAborted()
    const batch = async (sql: SqlExecutor) => {
      const drafts = await sql.query(`
        WITH candidates AS (
          SELECT d.tenant_id, d.session_id FROM core.respondent_drafts d
          JOIN core.respondent_sessions s ON s.tenant_id = d.tenant_id AND s.id = d.session_id
          JOIN core.tenants t ON t.id = s.tenant_id
          WHERE d.expires_at <= $1 AND s.expires_at <= $1
            AND (($3::text IS NULL AND t.db_target = 'shared') OR d.tenant_id = $3)
          ORDER BY d.expires_at, d.tenant_id, d.session_id LIMIT $2
          FOR UPDATE OF d, s SKIP LOCKED FOR SHARE OF t SKIP LOCKED
        )
        DELETE FROM core.respondent_drafts d USING candidates c
        WHERE d.tenant_id = c.tenant_id AND d.session_id = c.session_id
        RETURNING d.session_id
      `, [cutoff, batchSize, assignment?.tenantId ?? null])
      const verifications = await sql.query(`
        WITH candidates AS (
          SELECT v.tenant_id, v.session_id, v.channel FROM core.respondent_verifications v
          JOIN core.respondent_sessions s ON s.tenant_id = v.tenant_id AND s.id = v.session_id
          JOIN core.tenants t ON t.id = s.tenant_id
          WHERE v.expires_at <= $1 AND s.expires_at <= $1
            AND (($3::text IS NULL AND t.db_target = 'shared') OR v.tenant_id = $3)
          ORDER BY v.expires_at, v.tenant_id, v.session_id, v.channel LIMIT $2
          FOR UPDATE OF v, s SKIP LOCKED FOR SHARE OF t SKIP LOCKED
        )
        DELETE FROM core.respondent_verifications v USING candidates c
        WHERE v.tenant_id = c.tenant_id AND v.session_id = c.session_id AND v.channel = c.channel
        RETURNING v.session_id
      `, [cutoff, batchSize, assignment?.tenantId ?? null])
      return Math.max(drafts.length, verifications.length)
    }
    const removed = assignment
      ? await withAssignedMaintenance(database, assignment, batch)
      : await database.withPlatform('jobs', batch)
    if (removed === undefined || removed < batchSize) return
  }
}

export async function startRespondentRetentionWorker(database: Database, queue: Queue, enabled: boolean, assignment?: TenantJobAssignment) {
  if (!enabled) {
    await queue.configureCron(name, null, 'core')
    return async () => {}
  }
  await queue.ensureQueue(name)
  await queue.configureCron(name, '0 4 * * *', 'core')
  return queue.work(name, async ({ data, signal }) => {
    cronPayload.parse(data)
    await pruneRespondentRecords(database, signal, assignment)
  })
}
