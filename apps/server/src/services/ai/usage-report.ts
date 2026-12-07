import { v } from '@oxog/vld'
import { aiUsageReportSchema, aiUsageTotalsSchema, WfError } from '@wrongform/kernel'
import type { AiUsageGroup, AiUsageReport, SqlExecutor } from '@wrongform/kernel'

const maxGroups = 100
const usageBucket = aiUsageTotalsSchema.extend({ key: v.string().min(1).nullable(), model: v.string().min(1).nullable() })

export const aiUsageTotalsSql = `COUNT(*)::text AS attempts,
  COUNT(*) FILTER (WHERE usage_reported)::text AS "reportedAttempts",
  COUNT(*) FILTER (WHERE priced)::text AS "pricedAttempts",
  COALESCE(SUM(input_tokens) FILTER (WHERE usage_reported), 0)::text AS "inputTokens",
  COALESCE(SUM(output_tokens) FILTER (WHERE usage_reported), 0)::text AS "outputTokens",
  COALESCE(SUM(cost_micros) FILTER (WHERE priced), 0)::text AS "costMicros"`

export async function readAiUsageReport(sql: SqlExecutor, tenantId: string, period: string, group: AiUsageGroup): Promise<AiUsageReport> {
  const rows = await sql.query(`
    WITH selected AS (
      SELECT CASE $3::text WHEN 'feature' THEN feature WHEN 'model' THEN provider
        ELSE to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') END AS key,
        CASE WHEN $3 = 'model' THEN model END AS model,
        input_tokens, output_tokens, cost_micros, usage_reported, priced
      FROM core.ai_usage WHERE tenant_id = $1 AND period = $2 AND status <> 'reserved'
    )
    SELECT key, model, ${aiUsageTotalsSql}
    FROM selected GROUP BY GROUPING SETS ((), (key, model))
    ORDER BY GROUPING(key) DESC, CASE WHEN $3 = 'day' THEN key END,
      SUM(input_tokens::bigint + output_tokens) FILTER (WHERE usage_reported) DESC NULLS LAST, key, model
    LIMIT $4
  `, [tenantId, period, group, maxGroups + 2])
  const [summary, ...groups] = v.array(usageBucket).parse(rows)
  if (!summary || summary.key !== null || summary.model !== null) throw new WfError('db.invalid_ai_usage_report', 'The AI usage report was incomplete')
  const { attempts, reportedAttempts, pricedAttempts, inputTokens, outputTokens, costMicros } = summary
  const total = { attempts, reportedAttempts, pricedAttempts, inputTokens, outputTokens, costMicros }
  return aiUsageReportSchema.parse({ period, group, total, rows: groups.slice(0, maxGroups), truncated: groups.length > maxGroups })
}
