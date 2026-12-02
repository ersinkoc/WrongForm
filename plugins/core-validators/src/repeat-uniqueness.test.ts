import { expect, test } from 'vitest'
import { uniqueInRepeat } from './repeat-uniqueness.js'

const context = { locale: 'tr', now: '2026-12-02T10:00:00Z', path: ['items', 'r_01', 'code'], expressionProps: {} }

test('matches sibling strings with configurable case sensitivity and compares numbers exactly', () => {
  const defaults = uniqueInRepeat.paramsSchema.parse({})
  const withSiblings = { ...context, siblingValues: () => ['ALFA', 3] }
  expect(defaults).toEqual({ matchCase: true })
  expect(uniqueInRepeat.validate('alfa', defaults, withSiblings)).toBeNull()
  expect(uniqueInRepeat.validate('ALFA', defaults, withSiblings)).toMatchObject({ code: 'core-validators.unique-in-repeat' })
  expect(uniqueInRepeat.validate('alfa', { matchCase: false }, withSiblings)).toMatchObject({ code: 'core-validators.unique-in-repeat' })
  expect(uniqueInRepeat.validate('3', defaults, withSiblings)).toBeNull()
  expect(uniqueInRepeat.validate(3, defaults, withSiblings)).toMatchObject({ code: 'core-validators.unique-in-repeat' })
  expect(uniqueInRepeat.validate(3, defaults, context)).toBeNull()
})
