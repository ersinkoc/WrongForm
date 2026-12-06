import { expect, test } from 'vitest'
import { moneyField } from '../types/money.js'
import { printMoney } from './money.js'

const props = moneyField.propsSchema.parse({ currency: 'TRY', currencies: ['EUR', 'JPY', 'KWD'] })

test('uses the recorded currency and local separators without rounding safe minor units', () => {
  expect(printMoney({ amountMinor: Number.MAX_SAFE_INTEGER, currency: 'TRY' }, props, 'tr')).toBe('90.071.992.547.409,91\u00a0TRY')
  expect(printMoney({ amountMinor: -5325, currency: 'KWD' }, props, 'en-US')).toBe('-5.325\u00a0KWD')
  expect(printMoney({ amountMinor: 123450, currency: 'JPY' }, props, 'x-kiosk')).toBe('123,450\u00a0JPY')
  expect(printMoney({ amountMinor: 0, currency: 'EUR' }, props, 'tr')).toBe('0,00\u00a0EUR')
})

test('falls back for absent or invalid money and preserves the exact export cells', () => {
  const value = { amountMinor: Number.MAX_SAFE_INTEGER, currency: 'TRY' }
  expect(moneyField.export?.cells(value, props, 'tr')).toEqual(['90071992547409.91', 'TRY'])
  expect(printMoney(undefined, props, 'tr')).toBeUndefined()
  expect(printMoney({ amountMinor: Number.MAX_SAFE_INTEGER + 1, currency: 'TRY' }, props, 'tr')).toBeUndefined()
  expect(printMoney({ amountMinor: 1, currency: 'USD' }, props, 'tr')).toBeUndefined()
})
