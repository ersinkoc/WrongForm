import { v } from '@oxog/vld'
import { aiUsageMonthSchema, aiUsageTotalsSchema, platformAiUsageItemSchema, platformAiUsageReportSchema, tenantIdSchema, WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { noStore, platformPath } from '../tenancy/platform-records.js'
import { aiUsageTotalsSql } from './usage-report.js'

const summary = aiUsageTotalsSchema.extend({ id: v.literal(null), name: v.literal(null) })
const monthlyRows = v.array(v.union([summary, platformAiUsageItemSchema]))

async function readPlatformUsage(sql: SqlExecutor, period: string, collection: string, after: string | null, limit: number) {
  const rows = await sql.query(`
    WITH monthly AS (
      SELECT tenant_id AS id, ${aiUsageTotalsSql}
      FROM core.ai_usage WHERE period = $1 AND status <> 'reserved'
      GROUP BY GROUPING SETS ((), (tenant_id))
    )
    SELECT monthly.*, t.name FROM monthly LEFT JOIN core.tenants t ON t.id = monthly.id
    WHERE monthly.id IS NULL OR ($2::text IS NULL OR monthly.id > $2)
    ORDER BY monthly.id NULLS FIRST LIMIT $3
  `, [period, after, limit + 2])
  const [wholeMonth, ...orgs] = monthlyRows.parse(rows)
  if (!wholeMonth || wholeMonth.id !== null) throw new WfError('db.invalid_ai_usage_report', 'The platform AI usage report was incomplete')
  const { attempts, reportedAttempts, pricedAttempts, inputTokens, outputTokens, costMicros } = wholeMonth
  const total = { attempts, reportedAttempts, pricedAttempts, inputTokens, outputTokens, costMicros }
  const list = page(collection, orgs.filter((org): org is v.infer<typeof platformAiUsageItemSchema> => org.id !== null), limit)
  return platformAiUsageReportSchema.parse({ period, total, ...list })
}

export function createPlatformAiUsageRoute(database: Pick<DatabasePools, 'withPlatform'>, kernel: Pick<WrongformKernel, 'requests'>): HttpRoute {
  return {
    path: `${platformPath}/ai/usage`, method: 'get', operationId: 'getPlatformAiUsage', summary: 'Read monthly AI usage across organizations',
    authentication: 'platform', parameters: [...paging, { in: 'query', name: 'period', required: false, schema: aiUsageMonthSchema }],
    responses: { 200: { description: 'Monthly AI totals and organization breakdown', schema: platformAiUsageReportSchema } },
    async handler({ request }) {
      const { actor, tenantId, now } = kernel.requests.require()
      if (actor?.kind !== 'user' || tenantId !== null) throw new WfError('auth.forbidden', 'A platform session is required')
      const period = new URL(request.url).searchParams.get('period') ?? now.toISOString().slice(0, 7)
      const collection = 'platform-ai-usage-' + period
      const { after, limit } = pagination(request, collection, tenantIdSchema)
      const report = await database.withPlatform('tenancy', sql => readPlatformUsage(sql, period, collection, after, limit))
      return jsonResponse(report, 200, noStore)
    },
  }
}
