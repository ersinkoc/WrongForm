import { expect, test } from 'vitest'
import { computedField } from './computed.js'

test('preserves computed answer shape across presentation choices', () => {
  if (computedField.kind !== 'field') expect.unreachable('Expected a computed answer field')
  const amount = { amountMinor: 12505, currency: 'TRY' }
  for (const display of ['text', 'number', 'money', 'hidden'] as const) {
    const props = computedField.propsSchema.parse({ display })
    expect(computedField.valueSchema(props).safeParse(amount)).toMatchObject({ success: true, data: amount })
    expect(computedField.designOnly?.(props)).toBe(display === 'hidden')
  }
  expect(computedField.defaultValueExpression).toBe('null')
})
