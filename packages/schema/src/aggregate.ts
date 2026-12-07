import { v } from '@oxog/vld'
import { conditionSchema, queryFieldSchema } from './query.js'
import type { Cond, QueryField } from './query.js'

const metricAlias = v.string().regex(/^[a-z][a-zA-Z0-9_]{0,47}$/u)
  .refine(alias => alias !== 'constructor' && alias !== 'prototype', 'Choose an available metric alias.')
const dimensions = v.array(v.strictObject({
  field: queryFieldSchema, bucket: v.enum(['day', 'week', 'month', 'year']).exactOptional(),
})).max(2)
const metrics = v.array(v.union([
  v.strictObject({ op: v.literal('count'), field: queryFieldSchema.exactOptional(), as: metricAlias }),
  v.strictObject({ op: v.enum(['sum', 'avg', 'min', 'max', 'countDistinct']), field: queryFieldSchema, as: metricAlias }),
])).min(1).max(8)
const sort = v.array(v.strictObject({
  by: v.string().min(1), dir: v.enum(['asc', 'desc']),
})).max(10)

type Measure =
  | { readonly op: 'count'; readonly field?: QueryField | undefined; readonly as: string }
  | { readonly op: 'sum' | 'avg' | 'min' | 'max' | 'countDistinct'; readonly field: QueryField; readonly as: string }

interface AggregatePlan {
  readonly filter?: Cond | undefined
  readonly groupBy?: readonly { readonly field: QueryField; readonly bucket?: 'day' | 'week' | 'month' | 'year' | undefined }[] | undefined
  readonly metrics: readonly Measure[]
  readonly sort?: readonly { readonly by: string; readonly dir: 'asc' | 'desc' }[] | undefined
  readonly limit: number
}

export const aggregateQuerySchema: v.Schema<AggregatePlan, unknown, unknown> = v.strictObject({
  filter: conditionSchema.exactOptional(), groupBy: dimensions.exactOptional(), metrics, sort: sort.exactOptional(),
  limit: v.number().int().min(1).max(100).default(100),
}).refine(query => {
  const outputs = [...(query.groupBy?.map(item => item.field) ?? []), ...query.metrics.map(item => item.as)]
  return new Set(outputs).size === outputs.length
}, 'Use distinct dimension names and metric aliases.').refine(query => {
  if (!query.sort?.length) return true
  const outputs = new Set([...(query.groupBy?.map(item => item.field) ?? []), ...query.metrics.map(item => item.as)])
  const keys = query.sort.map(item => item.by)
  return new Set(keys).size === keys.length && keys.every(key => outputs.has(key))
}, 'Sort by distinct dimensions or metrics selected in the result.')

export type AggregateQuery = v.infer<typeof aggregateQuerySchema>
