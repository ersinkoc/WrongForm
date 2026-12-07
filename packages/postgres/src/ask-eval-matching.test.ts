import type { AggregateQuery, AskAggregateResponse } from '@wrongform/builder-core/query'
import { expect, test } from 'vitest'
import { aggregateMeasuresMatch, aggregateTableDifference } from './ask-eval-matching.js'

const query: AggregateQuery = { limit: 100, groupBy: [{ field: 'status' }], metrics: [{ op: 'count', as: 'total' }] }
const reference = { query, rows: [{ status: 'Closed', total: 3 }, { status: 'New', total: 12 }], suppressed: true }
const actual: AskAggregateResponse = { title: 'Responses', chart: 'table', answer: 'Comparison', suppressed: true,
  columns: [{ key: 'status', label: 'Status', role: 'dimension' }, { key: 'responses', label: 'Count', role: 'metric' }],
  rows: [{ status: 'New', responses: 12 }, { status: 'Closed', responses: 3 }],
}

test('compares model measure operators and fields without recording aliases or order', () => {
  const expected: AggregateQuery = { ...query, metrics: [...query.metrics, { op: 'avg', field: 'values.hours', as: 'average' }] }
  const average = { op: 'avg', field: 'values.hours', as: 'differentAlias' }
  const count = { op: 'count', as: 'responses' }
  expect(aggregateMeasuresMatch({ query: { metrics: [average, count] } }, expected)).toBe(true)
  expect(aggregateMeasuresMatch({ query: { metrics: [
    { aggregate: 'avg', field: 'values.hours', as: 'differentAlias' },
    { aggregate: 'count', as: 'responses' },
  ] } }, expected)).toBe(true)
  expect(aggregateMeasuresMatch({ query: { metrics: [{ ...average, op: 'sum' }, count] } }, expected)).toBe(false)
  expect(aggregateMeasuresMatch({ query: { metrics: [average, { ...count, field: 'status' }] } }, expected)).toBe(false)
  expect(aggregateMeasuresMatch({ query: { metrics: [average] } }, expected)).toBe(false)
  expect(aggregateMeasuresMatch({ title: 'Incomplete output' }, expected)).toBeUndefined()
})

test('matches the same aggregate table with a different alias, row order and display labels', () => {
  expect(aggregateTableDifference(actual, reference)).toBeUndefined()
  expect(aggregateTableDifference({ ...actual, suppressed: false }, reference)).toBe('suppression')
  expect(aggregateTableDifference({ ...actual, rows: [{ status: 'Closed', responses: 12 }, { status: 'New', responses: 3 }] }, reference)).toBe('values')
  expect(aggregateTableDifference({ ...actual, rows: [{ status: 'Closed', responses: 3 }, { status: 'Closed', responses: 3 }] }, reference)).toBe('values')
})

test('distinguishes dimensions, extra metrics and missing values from expected null cells', () => {
  expect(aggregateTableDifference({ ...actual, rows: [] }, reference)).toBe('rows')
  const nullable = { ...reference, rows: [{ status: 'Closed', total: null }] }
  expect(aggregateTableDifference({ ...actual, rows: [{ status: 'Closed', responses: null }] }, nullable)).toBeUndefined()
  expect(aggregateTableDifference({ ...actual, rows: [{ status: 'Closed' }] }, nullable)).toBe('values')
  expect(aggregateTableDifference({ ...actual, columns: [
    { key: 'updatedAt', label: 'Last update', role: 'dimension' }, ...actual.columns.slice(1),
  ] }, reference)).toBe('dimensions')
  expect(aggregateTableDifference({ ...actual, columns: [...actual.columns, { key: 'total', label: 'Extra', role: 'metric' }] }, reference)).toBe('metrics')
})
