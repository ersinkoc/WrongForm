import { expect, test } from 'vitest'
import { expression, maximum, maxLength, minimum, minLength, pattern } from './rules.js'

const context = { locale: 'tr', now: '2026-12-02T10:00:00Z', path: ['sample'], expressionProps: {} }

test('expects Unicode code points and validates configured lengths', () => {
  expect(minLength.paramsSchema.safeParse({ length: -1 }).success).toBe(false)
  expect(maxLength.paramsSchema.safeParse({ length: 1.5 }).success).toBe(false)
  expect(minLength.validate('A🙂', { length: 2 }, context)).toBeNull()
  expect(maxLength.validate('A🙂', { length: 2 }, context)).toBeNull()
  expect(minLength.validate('A🙂', { length: 3 }, context)).toMatchObject({
    code: 'core-validators.min-length', message: { tr: 'En az 3 karakter gir.' },
  })
  expect(maxLength.validate('A🙂', { length: 1 }, context)).toMatchObject({ code: 'core-validators.max-length' })
})

test('applies inclusive numeric limits without coercing other field types', () => {
  expect(minimum.paramsSchema.safeParse({ limit: '2' }).success).toBe(false)
  expect(minimum.validate(-2.5, { limit: -2.5 }, context)).toBeNull()
  expect(maximum.validate(10.75, { limit: 10.75 }, context)).toBeNull()
  expect(minimum.validate(-3, { limit: -2.5 }, context)).toMatchObject({ code: 'core-validators.min' })
  expect(maximum.validate(11, { limit: 10.75 }, context)).toMatchObject({ code: 'core-validators.max' })
  expect(minimum.validate('5', { limit: 6 }, context)).toBeNull()
})

test('accepts a supported literal pattern and rejects invalid syntax', () => {
  expect(pattern.paramsSchema.safeParse({ pattern: '[' }).success).toBe(false)
  expect(pattern.paramsSchema.safeParse({ pattern: { $expr: 'code' } }).success).toBe(false)
  const params = pattern.paramsSchema.parse({ pattern: '^WF-[0-9]+$' })
  expect(pattern.validate('WF-1234', params, context)).toBeNull()
  expect(pattern.validate('1234', params, context)).toMatchObject({ code: 'core-validators.pattern' })
})


test('requires a boolean predicate result and reports a useful default rejection', () => {
  expect(expression.paramsSchema.safeParse({ passes: 'true' }).success).toBe(false)
  expect(expression.validate('answer', { passes: true }, context)).toBeNull()
  expect(expression.validate('answer', { passes: false }, context)).toMatchObject({ code: 'core-validators.expr' })
})
