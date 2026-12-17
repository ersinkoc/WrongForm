import { v } from '@oxog/vld'
import { analyticsDaySchema, formAnalyticsTotalsSchema } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import { defaultAnalyticsPeriod } from './analytics-routes.js'

const row = formAnalyticsTotalsSchema.extend({ day: analyticsDaySchema.nullable() })
const zero = { views: 0, starts: 0, submissions: 0 }

export async function readDashboardFormMetrics(tx: SqlExecutor, tenantId: string, formId: string, now: Date) {
  const { from, to } = defaultAnalyticsPeriod(now)
  const data = await tx.query(`
    SELECT day::text, COALESCE(sum(views), 0)::float8 AS views, COALESCE(sum(starts), 0)::float8 AS starts,
      COALESCE(sum(submissions), 0)::float8 AS submissions
    FROM plugin_analytics.daily_form
    WHERE tenant_id = $1 AND form_id = $2 AND day BETWEEN $3::date AND $4::date
    GROUP BY GROUPING SETS ((), (day))
  `, [tenantId, formId, from, to])
  const counts = new Map(v.array(row).parse(data).map(({ day, ...totals }) => [day, totals]))
  const start = Date.parse(from)
  const days = Array.from({ length: 30 }, (_, index) => {
    const day = new Date(start + index * 86_400_000).toISOString().slice(0, 10)
    return { day, ...(counts.get(day) ?? zero) }
  })
  return { from, to, totals: counts.get(null) ?? zero, days }
}
