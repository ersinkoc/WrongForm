import { expect, test } from 'vitest'
import { currencyFractionDigits } from './money.js'

test('reports the minor unit precision of a currency', () => {
  expect(currencyFractionDigits('USD')).toBe(2)
  expect(currencyFractionDigits('EUR')).toBe(2)
  expect(currencyFractionDigits('JPY')).toBe(0)
  expect(currencyFractionDigits('KWD')).toBe(3)
  expect(currencyFractionDigits('BHD')).toBe(3)
})

test('reports two minor units for an unknown but well formed code', () => {
  expect(currencyFractionDigits('XYZ')).toBe(2)
})

test('rejects a code that is not a three letter currency code', () => {
  expect(() => currencyFractionDigits('XX')).toThrow(RangeError)
  expect(() => currencyFractionDigits('US')).toThrow(RangeError)
  expect(() => currencyFractionDigits('')).toThrow(RangeError)
})
