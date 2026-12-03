import { toJSONSchema } from '@oxog/vld'
import { expect, expectTypeOf, test } from 'vitest'
import type { Cond, Query, QueryField } from './query.js'
import { querySchema } from './query.js'

test('accepts a bounded condition with ordered columns and a repeat count', () => {
  const filter = { and: [
    { field: 'values.members.$count', op: 'between', value: [1, 3] },
    { or: [{ field: 'status', op: 'in', value: ['new', 'reviewing'] }, { field: 'assignee', op: 'isEmpty' }] },
    { not: { field: 'meta.locale', op: 'eq', value: 'tr' } },
    { field: 'values.location', op: 'eq', value: { country: 'TR', city: 'Ankara' } },
  ] }
  const input = { filter, columns: ['status', 'values.members.$count'], sort: [{ field: 'createdAt', dir: 'desc' }] }
  expect(querySchema.parse(input)).toEqual(input)
  expect(querySchema.parse({})).toEqual({})
})

test.each([
  { field: 'values.members.name', op: 'eq', value: 'Ada' },
  { field: 'meta.unavailable', op: 'eq', value: 'tr' },
  { field: 'values.1name', op: 'eq', value: 'Ada' },
  { field: 'assignee', op: 'isEmpty', value: '' },
  { field: 'status', op: 'eq' },
  { field: 'number', op: 'between', value: [10] },
  { field: 'number', op: 'between', value: [10, false] },
  { field: 'number', op: 'gt', value: true },
  { field: 'tags', op: 'in', value: [] },
  { field: 'tags', op: 'contains', value: ['operations'] },
  { and: [] },
  { and: [{ field: 'status', op: 'eq', value: 'new' }], or: [] },
])('rejects invalid condition %#', filter => {
  expect(querySchema.safeParse({ filter }).success).toBe(false)
})

test('applies total condition, nesting, selection and operand limits', () => {
  const leaf = { field: 'number', op: 'eq', value: 1 } as const
  const nested = (levels: number) => Array.from({ length: levels }).reduce<Cond>(condition => ({ not: condition }), leaf)
  expect(querySchema.safeParse({ filter: nested(8) }).success).toBe(true)
  expect(querySchema.safeParse({ filter: nested(9) }).success).toBe(false)
  expect(querySchema.safeParse({ filter: nested(10_000) }).success).toBe(false)
  const members = Array.from({ length: 16 }, () => ({ and: Array.from({ length: 16 }, () => leaf) }))
  expect(querySchema.safeParse({ filter: { and: members } }).success).toBe(false)
  expect(querySchema.safeParse({ columns: ['status', 'status'] }).success).toBe(false)
  expect(querySchema.safeParse({ sort: [{ field: 'status', dir: 'asc' }, { field: 'status', dir: 'desc' }] }).success).toBe(false)
  expect(querySchema.safeParse({ filter: { field: 'status', op: 'in', value: Array.from({ length: 201 }, () => 'new') } }).success).toBe(false)
})

test('serializes a compact JSON Schema with resolvable local references', () => {
  expectTypeOf<Query['filter']>().toEqualTypeOf<Cond | undefined>()
  expectTypeOf<Query['columns']>().toEqualTypeOf<QueryField[] | undefined>()
  expectTypeOf<Cond>().not.toBeAny()
  expectTypeOf<QueryField>().not.toBeAny()
  const definition = toJSONSchema(querySchema)
  const serialized = JSON.stringify(definition)
  expect(serialized.length).toBeLessThan(12_000)
  const references = serialized.matchAll(/"\$ref":"#\/\$defs\/([^"]+)"/g)
  const keys = [...references].map(match => match[1])
  expect(keys.length).toBeGreaterThan(0)
  expect(keys.every(key => key !== undefined && Object.hasOwn(definition.$defs ?? {}, key))).toBe(true)
})
