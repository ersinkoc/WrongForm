import { expect, test } from 'vitest'
import { formatComputedDisplay } from './computed-format.js'

test('formats computed numbers and money without changing their precision', () => {
  expect(formatComputedDisplay(1234.125, 'number', 'tr')).toBe('1.234,125')
  expect(formatComputedDisplay({ amountMinor: Number.MAX_SAFE_INTEGER, currency: 'EUR' }, 'money', 'tr'))
    .toBe('90.071.992.547.409,91\u00a0EUR')
  expect(formatComputedDisplay({ amountMinor: Number.MIN_SAFE_INTEGER, currency: 'EUR' }, 'money', 'tr'))
    .toBe('-90.071.992.547.409,91\u00a0EUR')
  expect(formatComputedDisplay({ amountMinor: Number.MIN_SAFE_INTEGER - 1, currency: 'EUR' }, 'money', 'tr')).toBeUndefined()
  expect(formatComputedDisplay({ amountMinor: Number.MAX_SAFE_INTEGER + 1, currency: 'EUR' }, 'money', 'tr')).toBeUndefined()
  expect(formatComputedDisplay({ amountMinor: 10, currency: 'invalid' }, 'money', 'tr')).toBeUndefined()
  expect(formatComputedDisplay('Example', 'text', 'tr')).toBeUndefined()
})
