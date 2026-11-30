import { moneySchema } from '@wrongform/schema'
import { roundHalfAway, shiftDecimal } from './math.js'
import { defineFunction, finiteNumber } from './types.js'
import type { ExprValue } from './types.js'

const CURRENCY_CODE = /^[A-Za-z]{3}$/

function currencyExponent(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
}

function money(amount: ExprValue | undefined, code: ExprValue | undefined): ExprValue {
  if (!finiteNumber(amount) || typeof code !== 'string' || !CURRENCY_CODE.test(code)) return null
  const currency = code.toUpperCase()
  const rounded = roundHalfAway(shiftDecimal(amount, currencyExponent(currency)), 0)
  return rounded !== null && Number.isSafeInteger(rounded) ? { amountMinor: rounded, currency } : null
}

function amount(value: ExprValue | undefined): number | null {
  const result = moneySchema.safeParse(value)
  if (!result.success || !CURRENCY_CODE.test(result.data.currency) || !Number.isSafeInteger(result.data.amountMinor)) return null
  return shiftDecimal(result.data.amountMinor, -currencyExponent(result.data.currency))
}

export const moneyFunctions = Object.freeze([
  defineFunction('money', { params: [{ type: 'number' }, { type: 'string' }], returns: 'money' }, ([value, currency]) => money(value, currency)),
  defineFunction('amount', { params: [{ type: 'money' }], returns: 'number' }, ([value]) => amount(value)),
])
