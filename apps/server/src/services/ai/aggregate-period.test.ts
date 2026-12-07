import { aggregateQuerySchema } from '@wrongform/builder-core/query'
import { expect, test } from 'vitest'
import { aggregatePeriodSchema, applyAggregatePeriod } from './aggregate-period.js'

const count = aggregateQuerySchema.parse({ metrics: [{ op: 'count', as: 'total' }] })

test('uses half-open UTC bounds for a leap month and preserves other conditions', () => {
  const status = { field: 'status', op: 'eq', value: 'closed' } as const
  const scoped = applyAggregatePeriod({ ...count, filter: status }, { kind: 'month', month: 2 }, 2024)
  expect(scoped?.filter).toEqual({ and: [
    { field: 'createdAt', op: 'gte', value: '2024-02-01T00:00:00.000Z' },
    { field: 'createdAt', op: 'lt', value: '2024-03-01T00:00:00.000Z' },
    status,
  ] })
  expect(applyAggregatePeriod(count, { kind: 'quarter', quarter: 4, year: 2034 }, 2024)?.filter).toEqual({ and: [
    { field: 'createdAt', op: 'gte', value: '2034-10-01T00:00:00.000Z' },
    { field: 'createdAt', op: 'lt', value: '2035-01-01T00:00:00.000Z' },
  ] })
})

test('rejects a second submission date filter and bounds the largest four-digit year', () => {
  const duplicate = aggregateQuerySchema.parse({ ...count, filter: { not: { field: 'createdAt', op: 'isEmpty' } } })
  expect(applyAggregatePeriod(duplicate, { kind: 'year' }, 2026)).toBeUndefined()
  expect(aggregatePeriodSchema.safeParse({ kind: 'month', month: 13 }).success).toBe(false)
  expect(applyAggregatePeriod(count, { kind: 'year', year: 9999 }, 2026)?.filter).toEqual({ and: [
    { field: 'createdAt', op: 'gte', value: '9999-01-01T00:00:00.000Z' },
    { field: 'createdAt', op: 'lte', value: '9999-12-31T23:59:59.999999Z' },
  ] })
})
