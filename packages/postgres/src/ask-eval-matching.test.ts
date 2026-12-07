import type { AggregateQuery, AskAggregateResponse } from '@wrongform/builder-core/query'
import { expect, test } from 'vitest'
import { aggregateTableDifference } from './ask-eval-matching.js'

const query: AggregateQuery = { limit: 100, groupBy: [{ field: 'status' }], metrics: [{ op: 'count', as: 'total' }] }
const reference = { query, rows: [{ status: 'Closed', total: 3 }, { status: 'New', total: 12 }], suppressed: true }
const actual: AskAggregateResponse = { title: 'Responses', chart: 'table', answer: 'Comparison', suppressed: true,
  columns: [{ key: 'status', label: 'Status', role: 'dimension' }, { key: 'responses', label: 'Count', role: 'metric' }],
  rows: [{ status: 'New', responses: 12 }, { status: 'Closed', responses: 3 }],
}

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
