import { v } from '@oxog/vld'
import { aggregateQuerySchema } from '@wrongform/builder-core/query'
import type { AggregateQuery, Cond } from '@wrongform/builder-core/query'

const year = v.number().int().min(1).max(9999).exactOptional()
export const aggregatePeriodSchema = v.union([
  v.strictObject({ kind: v.literal('month'), month: v.number().int().min(1).max(12), year }),
  v.strictObject({ kind: v.literal('quarter'), quarter: v.number().int().min(1).max(4), year }),
  v.strictObject({ kind: v.literal('year'), year }),
])
type Period = v.infer<typeof aggregatePeriodSchema>

function includesSubmissionDate(filter: Cond): boolean {
  if ('field' in filter) return filter.field === 'createdAt'
  if ('not' in filter) return includesSubmissionDate(filter.not)
  return ('and' in filter ? filter.and : filter.or).some(includesSubmissionDate)
}

function monthStart(year: number, month: number): Date {
  const start = new Date(0)
  start.setUTCFullYear(year, month, 1)
  return start
}

export function applyAggregatePeriod(query: AggregateQuery, period: Period, defaultYear: number): AggregateQuery | undefined {
  const { filter } = query
  if (filter && includesSubmissionDate(filter)) return

  const year = period.year ?? defaultYear
  const startMonth = period.kind === 'month' ? period.month - 1 : period.kind === 'quarter' ? (period.quarter - 1) * 3 : 0
  const months = period.kind === 'month' ? 1 : period.kind === 'quarter' ? 3 : 12
  const start = monthStart(year, startMonth)
  const end = monthStart(year, startMonth + months)
  const bounds: Cond[] = [
    { field: 'createdAt', op: 'gte', value: start.toISOString() },
    end.getUTCFullYear() > 9999
      ? { field: 'createdAt', op: 'lte', value: '9999-12-31T23:59:59.999999Z' }
      : { field: 'createdAt', op: 'lt', value: end.toISOString() },
  ]
  const other = filter && 'and' in filter ? filter.and : filter ? [filter] : []
  return aggregateQuerySchema.safeParse({ ...query, filter: { and: [...bounds, ...other] } }).data
}
