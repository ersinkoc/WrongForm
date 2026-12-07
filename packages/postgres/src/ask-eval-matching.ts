import type { AggregateQuery, AskAggregateResponse } from '@wrongform/builder-core/query'

type Row = AskAggregateResponse['rows'][number]

export function matchesAggregateTable(result: AskAggregateResponse, expected: {
  readonly query: AggregateQuery
  readonly rows: readonly Row[]
  readonly suppressed: boolean
}) {
  const dimensions = expected.query.groupBy?.map(group => group.field) ?? []
  const actualDimensions = result.columns.filter(column => column.role === 'dimension').map(column => column.key)
  const metrics = expected.query.metrics.map(metric => metric.as)
  const actualMetrics = result.columns.filter(column => column.role === 'metric').map(column => column.key)
  if (result.suppressed !== expected.suppressed || dimensions.length !== actualDimensions.length
    || !dimensions.every(field => actualDimensions.includes(field)) || metrics.length !== actualMetrics.length
    || expected.rows.length !== result.rows.length) return false
  const table = (rows: readonly Row[], measureKeys: readonly string[]) => rows.map(row =>
    JSON.stringify([...dimensions, ...measureKeys].map(key => Object.hasOwn(row, key) ? row[key] : { missing: true }))).sort()
  const wanted = table(expected.rows, metrics)
  return table(result.rows, actualMetrics).every((row, index) => row === wanted[index])
}
