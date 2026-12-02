import { currencyFractionDigits, moneySchema } from '@wrongform/schema'
import { roundHalfAway, shiftDecimal } from './math.js'
import { defineFunction, finiteNumber } from './types.js'
import type { ExprValue } from './types.js'

const CURRENCY_CODE = /^[A-Za-z]{3}$/

function money(amount: ExprValue | undefined, code: ExprValue | undefined): ExprValue {
  if (!finiteNumber(amount) || typeof code !== 'string' || !CURRENCY_CODE.test(code)) return null
  const currency = code.toUpperCase()
  const rounded = roundHalfAway(shiftDecimal(amount, currencyFractionDigits(currency)), 0)
  return rounded !== null && Number.isSafeInteger(rounded) ? { amountMinor: rounded, currency } : null
}

function amount(value: ExprValue | undefined): number | null {
  const result = moneySchema.safeParse(value)
  if (!result.success || !CURRENCY_CODE.test(result.data.currency) || !Number.isSafeInteger(result.data.amountMinor)) return null
  return shiftDecimal(result.data.amountMinor, -currencyFractionDigits(result.data.currency))
}

export const moneyFunctions = Object.freeze([
  defineFunction('money', { params: [{ type: 'number' }, { type: 'string' }], returns: 'money' }, ([value, currency]) => money(value, currency)),
  defineFunction('amount', { params: [{ type: 'money' }], returns: 'number' }, ([value]) => amount(value)),
])
