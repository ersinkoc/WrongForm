import { expect, test } from 'vitest'
import { changeMoneyCurrency, moneyField, moneyText } from './money.js'

test('parses localized amounts into safe minor units and displays them without rounding', () => {
  const lira = moneyText('tr', 'TRY')
  expect(lira.parse('  1234,05  ')).toEqual({ amountMinor: 123405, currency: 'TRY' })
  expect(lira.parse('-4,5')).toEqual({ amountMinor: -450, currency: 'TRY' })
  expect(lira.parse('0')).toEqual({ amountMinor: 0, currency: 'TRY' })
  expect(lira.parse(' ')).toBeNull()
  expect(lira.parse('1,001')).toBe('1,001')
  expect(lira.parse('1.234')).toBe('1.234')
  expect(lira.parse('90071992547409,92')).toBe('90071992547409,92')
  const maximum = lira.parse('90071992547409,91')
  expect(maximum).toEqual({ amountMinor: Number.MAX_SAFE_INTEGER, currency: 'TRY' })
  expect(lira.format(Number.MAX_SAFE_INTEGER, true)).toBe('90.071.992.547.409,91')
  expect(lira.format(-Number.MAX_SAFE_INTEGER, false)).toBe('-90071992547409,91')
  expect(moneyText('ar-EG', 'USD').parse('؜-١٢٫٣٠')).toEqual({ amountMinor: -1230, currency: 'USD' })
  expect(moneyText('en', 'JPY').parse('12.0')).toBe('12.0')
  expect(moneyText('en', 'KWD').parse('.001')).toEqual({ amountMinor: 1, currency: 'KWD' })
})

test('the shared field rejects malformed amounts and exports exact decimals with their code', () => {
  const props = moneyField.propsSchema.parse({ currency: ' kwd ' })
  expect(props).toEqual({ currency: 'KWD', currencies: [] })
  expect(moneyField.propsSchema.toJSONSchema()).toMatchObject({
    properties: {
      currency: { type: 'string', pattern: '^[A-Za-z]{3}$', default: 'TRY' },
      currencies: { type: 'array', 'x-wrongform-ui': 'currency-list', default: [] },
      min: { type: 'string', 'x-wrongform-ui': 'decimal' },
      max: { type: 'string', 'x-wrongform-ui': 'decimal' },
    },
  })
  expect(moneyField.propsSchema.safeParse({ currency: 'KWD1' }).success).toBe(false)
  const schema = moneyField.valueSchema?.(props)
  const value = { amountMinor: Number.MAX_SAFE_INTEGER, currency: 'KWD' }
  expect(schema?.safeParse(value).success).toBe(true)
  expect(schema?.safeParse({ ...value, amountMinor: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false)
  expect(schema?.safeParse({ ...value, amountMinor: 1.5 }).success).toBe(false)
  expect(schema?.safeParse({ ...value, currency: 'TRY' }).success).toBe(false)
  expect(schema?.safeParse('4.0.5').success).toBe(false)
  expect(moneyField.export?.cells(value, props, 'tr')).toEqual(['9007199254740.991', 'KWD'])
  expect(moneyField.export?.cells(undefined, props, 'tr')).toEqual([null, 'KWD'])
})

test('validates allowed currencies and exact inclusive limits in their major units', () => {
  const limits = moneyField.propsSchema.parse({ currency: 'try', currencies: ['JPY', 'KWD'], min: '-1,25', max: '2.105' })
  const schema = moneyField.valueSchema?.(limits)
  expect(schema?.safeParse({ amountMinor: 2105, currency: 'KWD' }).success).toBe(true)
  expect(schema?.safeParse({ amountMinor: 2, currency: 'JPY' }).success).toBe(true)
  expect(schema?.safeParse({ amountMinor: 210, currency: 'USD' }).success).toBe(false)
  expect(moneyField.propsSchema.safeParse({ min: '1,5', max: '1.49' }).success).toBe(false)
  expect(moneyField.propsSchema.safeParse({ min: '1,5', max: 'invalid' }).success).toBe(false)
  expect(moneyField.propsSchema.safeParse({ currencies: ['jpy', 'JPY'] }).success).toBe(false)
  const validate = (amountMinor: number, currency: string) => moneyField.validate?.(
    { amountMinor, currency }, limits, { locale: 'en', now: '2026-03-16T12:15:00Z', path: [], expressionProps: {} },
  )
  expect(validate(-125, 'TRY')).toEqual([])
  expect(validate(-126, 'TRY')).toMatchObject([{ code: 'core-fields.money_below_minimum' }])
  expect(validate(2105, 'KWD')).toEqual([])
  expect(validate(2106, 'KWD')).toMatchObject([{ code: 'core-fields.money_above_maximum' }])
  expect(validate(2, 'JPY')).toEqual([])
  expect(validate(3, 'JPY')).toMatchObject([{ code: 'core-fields.money_above_maximum' }])
  expect(moneyField.export?.cells({ amountMinor: 2105, currency: 'KWD' }, limits, 'tr')).toEqual(['2.105', 'KWD'])
})

test('re-expresses the same nominal amount only when there is no rounding', () => {
  expect(changeMoneyCurrency({ amountMinor: 1200, currency: 'TRY' }, 'JPY')).toEqual({ amountMinor: 12, currency: 'JPY' })
  expect(changeMoneyCurrency({ amountMinor: -12, currency: 'JPY' }, 'KWD')).toEqual({ amountMinor: -12000, currency: 'KWD' })
  expect(changeMoneyCurrency({ amountMinor: 1205, currency: 'TRY' }, 'JPY')).toBeUndefined()
  expect(changeMoneyCurrency({ amountMinor: Number.MAX_SAFE_INTEGER, currency: 'JPY' }, 'KWD')).toBeUndefined()
})
