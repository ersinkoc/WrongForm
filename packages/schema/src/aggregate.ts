import { v } from '@oxog/vld'
import { conditionSchema, createConditionSchema, queryFieldSchema } from './query.js'
import type { Cond, QueryField } from './query.js'

const metricAlias = v.string().regex(/^[a-z][a-zA-Z0-9_]{0,47}$/u)
  .refine(alias => alias !== 'constructor' && alias !== 'prototype', 'Choose an available metric alias.')
const bucket = v.enum(['day', 'week', 'month', 'year'])
const numericOperations = ['sum', 'avg', 'min', 'max'] as const
const maximumDimensions = 2
const maximumMetrics = 8
const dimensions = v.array(v.strictObject({
  field: queryFieldSchema, bucket: bucket.exactOptional(),
})).max(maximumDimensions)
const metrics = v.array(v.union([
  v.strictObject({ op: v.literal('count'), field: queryFieldSchema.exactOptional(), as: metricAlias }),
  v.strictObject({ op: v.enum([...numericOperations, 'countDistinct']), field: queryFieldSchema, as: metricAlias }),
])).min(1).max(maximumMetrics)
const sort = v.array(v.strictObject({
  by: v.string().min(1), dir: v.enum(['asc', 'desc']),
})).max(10)
const limit = v.number().int().min(1).max(100).default(100)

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
  filter: conditionSchema.exactOptional(), groupBy: dimensions.exactOptional(), metrics, sort: sort.exactOptional(), limit,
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

type Fields = readonly [QueryField, ...QueryField[]]

export function createAggregateModelQuerySchema({ fields, numbers, categories, dates, layout, filterFields, countRowsOnly }: {
  readonly fields: Fields
  readonly numbers?: Fields
  readonly categories?: Fields
  readonly dates: Fields
  readonly layout?: 'summary' | 'breakdown'
  readonly filterFields?: Fields
  readonly countRowsOnly?: boolean
}): v.Schema<AggregatePlan, unknown, unknown> {
  const allowedFields = v.enum(fields)
  const field = v.lazy(() => allowedFields)
  const filterEnum = filterFields ? v.enum(filterFields) : allowedFields
  const filterField = v.lazy(() => filterEnum)
  const dateGroup = v.strictObject({ field: v.enum(dates), bucket })
  const group = categories ? v.union([dateGroup, v.strictObject({ field: v.enum(categories) })]) : dateGroup
  const count = countRowsOnly ? v.strictObject({ op: v.literal('count'), as: metricAlias })
    : v.strictObject({ op: v.literal('count'), field: field.exactOptional(), as: metricAlias })
  const distinct = v.strictObject({ op: v.literal('countDistinct'), field, as: metricAlias })
  const measure = numbers ? v.union([count, distinct,
    v.strictObject({ op: v.enum(numericOperations), field: v.enum(numbers), as: metricAlias }),
  ]) : v.union([count, distinct])

  const definition = {
    filter: createConditionSchema(filterField).exactOptional(),
    metrics: v.array(measure).min(1).max(maximumMetrics), sort: sort.exactOptional(), limit,
  }
  const groupBy = v.array(group).max(maximumDimensions)
  if (layout === 'summary') return v.strictObject(definition)
  return v.strictObject({ ...definition, groupBy: layout === 'breakdown' ? groupBy.min(1) : groupBy.exactOptional() })
}
