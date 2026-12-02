import { expect, test } from 'vitest'
import { completionRange, insertRuleReference } from './wfx-completion.js'

test('replaces only the selected text or the identifier at the caret', () => {
  const value = 'true and $for.locale == "tr"'
  const position = value.indexOf('.locale')
  const range = completionRange(value, position, position, true)
  expect(range.prefix).toBe('$for')
  expect(insertRuleReference(value, range, { kind: 'context', name: '$form.locale' })).toEqual({
    value: 'true and $form.locale == "tr"', caret: position + '.locale'.length + 1,
  })
  expect(insertRuleReference('true and false', completionRange('true and false', 9, 14, false), { kind: 'field', name: 'other', nodeId: 'nd_01' }))
    .toEqual({ value: 'true and other', caret: 14 })
})

test('places the caret inside new function arguments and preserves an existing call', () => {
  const fn = { kind: 'function', name: 'isFilled', signature: '(unknown) → boolean', takesArguments: true } as const
  expect(insertRuleReference('isF', completionRange('isF', 3, 3, true), fn)).toEqual({ value: 'isFilled()', caret: 9 })
  expect(insertRuleReference('isF(contact)', completionRange('isF(contact)', 3, 3, true), fn))
    .toEqual({ value: 'isFilled(contact)', caret: 8 })
})
