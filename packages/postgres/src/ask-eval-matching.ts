import { v } from '@oxog/vld'
import type { AggregateTableDifference } from '@wrongform/ai-evals/aggregate-report'
import { queryFieldSchema } from '@wrongform/builder-core/query'
import type { AggregateQuery, AskAggregateResponse } from '@wrongform/builder-core/query'

type Row = AskAggregateResponse['rows'][number]

const operation = v.enum(['count', 'countDistinct', 'sum', 'avg', 'min', 'max'])
const measureField = queryFieldSchema.exactOptional()
const proposedMeasure = v.union([
  v.object({ aggregate: operation, field: measureField }),
  v.object({ op: operation, field: measureField }),
])
const proposedMeasures = v.object({ query: v.object({ metrics: v.array(proposedMeasure).min(1).max(8) }) })

export function aggregateMeasuresMatch(plan: unknown, expected: AggregateQuery): boolean | undefined {
  const actual = proposedMeasures.safeParse(plan).data?.query.metrics
  if (!actual) return
  const key = (operation: string, field: string | undefined) => JSON.stringify([operation, field ?? null])
  const wanted = expected.metrics.map(({ op, field }) => key(op, field)).sort()
  const measured = actual.map(measure => key('aggregate' in measure ? measure.aggregate : measure.op, measure.field)).sort()
  return measured.length === wanted.length && measured.every((measure, index) => measure === wanted[index])
}

export function aggregateTableDifference(result: AskAggregateResponse, expected: {
  readonly query: AggregateQuery
  readonly rows: readonly Row[]
  readonly suppressed: boolean
}): AggregateTableDifference | undefined {
  const dimensions = expected.query.groupBy?.map(group => group.field) ?? []
  const actualDimensions = result.columns.filter(column => column.role === 'dimension').map(column => column.key)
  const metrics = expected.query.metrics.map(metric => metric.as)
  const actualMetrics = result.columns.filter(column => column.role === 'metric').map(column => column.key)
  if (result.suppressed !== expected.suppressed) return 'suppression'
  if (dimensions.length !== actualDimensions.length || !dimensions.every(field => actualDimensions.includes(field))) return 'dimensions'
  if (metrics.length !== actualMetrics.length) return 'metrics'
  if (expected.rows.length !== result.rows.length) return 'rows'
  const table = (rows: readonly Row[], measureKeys: readonly string[]) => rows.map(row =>
    JSON.stringify([...dimensions, ...measureKeys].map(key => Object.hasOwn(row, key) ? row[key] : { missing: true }))).sort()
  const wanted = table(expected.rows, metrics)
  if (!table(result.rows, actualMetrics).every((row, index) => row === wanted[index])) return 'values'
}
