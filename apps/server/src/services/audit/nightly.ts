import { v } from '@oxog/vld'
import { tenantIdSchema } from '@wrongform/kernel'
import type { DatabasePools, PluginJobQueue, WorkerJobQueue } from '@wrongform/kernel'
import { auditSequence } from '../../api/schemas/audit.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'

const auditQueue = 'core.audit.verify'
const batchSize = 100
const timestamp = v.iso.datetime({ offset: true })
const item = v.strictObject({ tenantId: tenantIdSchema.nullable(), firstBrokenSeq: auditSequence })
const result = v.strictObject({
  checkedAt: timestamp.nullable(), scopes: v.number().int().min(0), issueCount: v.number().int().min(0),
  firstIssue: item.nullable(),
})
const stored = result.extend({ checkedAt: v.date().nullable() })
type AuditDatabase = Pick<DatabasePools, 'withPlatform'>
type AuditQueue = Pick<PluginJobQueue, 'configureCron' | 'work'> & Pick<WorkerJobQueue, 'ensureQueue'>

export function createNightlyAuditCheck(database: AuditDatabase) {
  async function check(tenantId: string | null, checkedAt: Date) {
    await database.withPlatform('audit', tx => tx.query(`
      INSERT INTO core.audit_chain_checks (tenant_id, checked_at, first_broken_seq)
      SELECT $1, $2, core.audit_chain_first_problem($1)
      WHERE NOT EXISTS (SELECT 1 FROM core.audit_chain_checks WHERE tenant_key = COALESCE($1, '') AND checked_at >= $2)
      ON CONFLICT (tenant_key) DO UPDATE SET checked_at = EXCLUDED.checked_at, first_broken_seq = EXCLUDED.first_broken_seq
      WHERE audit_chain_checks.checked_at < EXCLUDED.checked_at
    `, [tenantId, checkedAt]))
  }

  return async (checkedAt: Date, signal: AbortSignal) => {
    signal.throwIfAborted()
    await check(null, checkedAt)
    let after = ''
    for (;;) {
      signal.throwIfAborted()
      const rows = await database.withPlatform('audit', tx => tx.query(`
        SELECT id FROM core.tenants WHERE id > $1 ORDER BY id LIMIT $2
      `, [after, batchSize]))
      for (const row of rows) {
        signal.throwIfAborted()
        after = tenantIdSchema.parse(row.id)
        await check(after, checkedAt)
      }
      if (rows.length < batchSize) return
    }
  }
}

export async function startNightlyAuditWorker(queue: AuditQueue, database: AuditDatabase) {
  const check = createNightlyAuditCheck(database)
  await queue.ensureQueue(auditQueue)
  await queue.configureCron(auditQueue, '15 2 * * *', 'core')
  return queue.work(auditQueue, async ({ id, data, signal }) => {
    v.strictObject({ kind: v.literal('cron') }).parse(data)
    signal.throwIfAborted()
    const [row] = await database.withPlatform('audit', tx => tx.query(`
      INSERT INTO core.audit_chain_check_runs (id) VALUES ($1)
      ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
      RETURNING checked_at AS "checkedAt"
    `, [id]))
    await check(v.date().parse(row?.checkedAt), signal)
  })
}

export function createAuditChecksRoute(database: AuditDatabase): HttpRoute {
  return {
    method: 'get', path: '/api/platform/v1/audit-checks', operationId: 'readAuditChecks', summary: 'Read platform audit chain checks',
    authentication: 'platform', responses: { 200: { description: 'Latest audit chain check results', schema: result } },
    async handler() {
      const [row] = await database.withPlatform('audit', tx => tx.query(`
        SELECT max(checked_at) AS "checkedAt", count(*)::int AS scopes,
          count(*) FILTER (WHERE first_broken_seq IS NOT NULL)::int AS "issueCount",
          (SELECT jsonb_build_object('tenantId', tenant_id, 'firstBrokenSeq', first_broken_seq::text)
           FROM core.audit_chain_checks WHERE first_broken_seq IS NOT NULL
           ORDER BY checked_at DESC, tenant_key LIMIT 1) AS "firstIssue"
        FROM core.audit_chain_checks
      `))
      const report = stored.parse(row)
      return jsonResponse({ ...report, checkedAt: report.checkedAt?.toISOString() ?? null }, 200, { 'Cache-Control': 'no-store' })
    },
  }
}
