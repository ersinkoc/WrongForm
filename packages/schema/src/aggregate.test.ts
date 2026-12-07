import { toJSONSchema } from '@oxog/vld'
import { expect, test } from 'vitest'
import { aggregateQuerySchema, createAggregateModelQuerySchema } from './aggregate.js'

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

test('describes model filters, groups and measures using the permitted catalog and their field types', () => {
  const dates = ['createdAt'] as const
  const catalog = createAggregateModelQuerySchema({
    fields: ['createdAt', 'status', 'values.hours'], numbers: ['values.hours'], categories: ['status'], dates,
  })
  const shape = JSON.stringify(catalog.toJSONSchema())
  expect(shape).not.toMatch(/respondentEmail|meta\.source|values\\/)
  expect(shape).toContain('"values.hours"')
  const hours = { op: 'sum', field: 'values.hours', as: 'hours' }
  expect(catalog.safeParse({
    groupBy: [{ field: 'createdAt', bucket: 'month' }, { field: 'status' }],
    filter: { not: { field: 'status', op: 'eq', value: 'closed' } }, metrics: [hours],
  }).success).toBe(true)
  for (const input of [
    { groupBy: [{ field: 'createdAt' }], metrics: [hours] },
    { groupBy: [{ field: 'status', bucket: 'month' }], metrics: [hours] },
    { filter: { field: 'values.private', op: 'isNotEmpty' }, metrics: [hours] },
    { metrics: [{ ...hours, field: 'createdAt' }] },
  ]) expect(catalog.safeParse(input).success).toBe(false)
  const dateOnly = createAggregateModelQuerySchema({ fields: dates, dates })
  expect(dateOnly.safeParse({ metrics: [{ op: 'count', as: 'total' }] }).success).toBe(true)
  expect(dateOnly.safeParse({ metrics: [hours] }).success).toBe(false)
  const summary = createAggregateModelQuerySchema({ fields: dates, dates, layout: 'summary' })
  const breakdown = createAggregateModelQuerySchema({ fields: dates, dates, layout: 'breakdown' })
  const grouped = { metrics: [{ op: 'count', as: 'total' }], groupBy: [{ field: 'createdAt', bucket: 'month' }] }
  expect(summary.safeParse({ metrics: grouped.metrics }).success).toBe(true)
  expect(summary.safeParse(grouped).success).toBe(false)
  expect(breakdown.safeParse({ metrics: grouped.metrics }).success).toBe(false)
  expect(breakdown.safeParse({ ...grouped, groupBy: [] }).success).toBe(false)
  expect(breakdown.safeParse(grouped).success).toBe(true)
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

test('omits submitted dates from calendar filters while retaining date grouping and response counting', () => {
  const shape = createAggregateModelQuerySchema({
    fields: ['createdAt', 'status', 'values.hours'], filterFields: ['status', 'values.hours'],
    dates: ['createdAt'], numbers: ['values.hours'], categories: ['status'], countRowsOnly: true, layout: 'breakdown',
  })
  const plan = {
    groupBy: [{ field: 'createdAt', bucket: 'month' }],
    metrics: [{ op: 'count', as: 'total' }],
    filter: { not: { field: 'status', op: 'eq', value: 'closed' } },
  }
  expect(shape.safeParse(plan).success).toBe(true)
  expect(shape.safeParse({ ...plan, filter: { and: [plan.filter,
    { field: 'createdAt', op: 'eq', value: '2026-01-01T00:00:00Z' }],
  } }).success).toBe(false)
  expect(shape.safeParse({ ...plan, metrics: [{ op: 'count', field: 'status', as: 'total' }] }).success).toBe(false)
  expect(shape.safeParse({ ...plan, metrics: [{ op: 'avg', field: 'values.hours', as: 'hours' }] }).success).toBe(true)
})
