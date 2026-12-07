import { toJSONSchema } from '@oxog/vld'
import { expect, test } from 'vitest'
import { aggregateQuerySchema } from './aggregate.js'

const count = { op: 'count', as: 'responses' }
const groupBy = [{ field: 'createdAt', bucket: 'month' }, { field: 'status' }]

test('parses a bounded aggregation with known results and a shared response filter', () => {
  expect(aggregateQuerySchema.parse({
    filter: { and: [{ field: 'status', op: 'eq', value: 'ready' }, { field: 'number', op: 'gte', value: 10 }] },
    groupBy, metrics: [count, { op: 'avg', field: 'values.amount', as: 'averageAmount' }],
    sort: [{ by: 'createdAt', dir: 'asc' }, { by: 'averageAmount', dir: 'desc' }],
  })).toMatchObject({ groupBy, limit: 100 })
  expect(aggregateQuerySchema.parse({ metrics: [count], limit: 1 })).toEqual({ metrics: [count], limit: 1 })
})

test('describes the model input with bounded arrays and resolved filter references', () => {
  const definition = toJSONSchema(aggregateQuerySchema)
  expect(definition).toMatchObject({ type: 'object', additionalProperties: false, properties: {
    groupBy: { maxItems: 2 }, metrics: { minItems: 1, maxItems: 8 }, limit: { minimum: 1, maximum: 100 },
  } })
  const json = JSON.stringify(definition)
  const references = [...json.matchAll(/"\$ref":"#\/\$defs\/([^"]+)"/gu)]
  expect(references.length).toBeGreaterThan(0)
  expect(references.every(([, key]) => key !== undefined && Object.hasOwn(definition.$defs ?? {}, key))).toBe(true)
})

test.each([
  { metrics: [] },
  { metrics: [{ op: 'avg', as: 'average' }] },
  { metrics: [count, count] },
  { metrics: [{ op: 'count', as: 'constructor' }] },
  { metrics: [count], groupBy: [groupBy[0], groupBy[0]] },
  { metrics: [count], groupBy: [...groupBy, { field: 'updatedAt', bucket: 'day' }] },
  { metrics: [{ op: 'count', as: 'status' }], groupBy },
  { metrics: [count], sort: [{ by: 'status', dir: 'desc' }] },
  { metrics: [count], sort: [{ by: 'responses', dir: 'desc' }, { by: 'responses', dir: 'asc' }] },
  { metrics: [count], limit: 101 },
  { metrics: [count], filter: { field: 'unknown', op: 'eq', value: 'ready' } },
])('rejects invalid grouping, metrics, sort, limits, and filters %#', input => {
  expect(aggregateQuerySchema.safeParse(input).success).toBe(false)
})
