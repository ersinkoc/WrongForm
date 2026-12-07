import { v } from '@oxog/vld'
import { currencyFractionDigits, moneySchema, resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldTypeDef, Money } from '@wrongform/plugin-sdk/client'

const currencyCode = v.string().trim().min(3).max(3).regex(/^[A-Za-z]{3}$/u).toUpperCase()
const decimalLimit = v.string().trim().max(64).regex(/^-?\d+(?:[.,]\d+)?$/u, 'Use an ungrouped decimal amount.')
  .meta({ 'x-wrongform-ui': 'decimal' }).exactOptional()
const additionalCurrencies = v.array(currencyCode)
  .refine(values => new Set(values).size === values.length, 'Select each currency once.')
  .meta({ 'x-wrongform-ui': 'currency-list' }).default([])
const propsSchema = v.strictObject({
  currency: currencyCode.default('TRY'), currencies: additionalCurrencies, min: decimalLimit, max: decimalLimit,
}).refine(({ min, max }) => min === undefined || max === undefined || compareDecimal(min, max) <= 0, 'Minimum must be at most maximum.')

export type MoneyProps = v.infer<typeof propsSchema>
export type MoneyValue = Money | string

function decimalAmount(amountMinor: number, precision: number): `${number}` {
  const digits = String(Math.abs(amountMinor)).padStart(precision + 1, '0')
  const sign = amountMinor < 0 ? '-' : ''
  return precision === 0
    ? `${sign}${digits}` as `${number}`
    : `${sign}${digits.slice(0, -precision)}.${digits.slice(-precision)}` as `${number}`
}

function decimalParts(value: string) {
  const [whole = '0', fraction = ''] = value.split(/[.,]/u)
  return { whole, fraction }
}

function compareDecimal(first: string, second: string): number {
  const left = decimalParts(first)
  const right = decimalParts(second)
  const precision = Math.max(left.fraction.length, right.fraction.length)
  const scaledLeft = BigInt(left.whole + left.fraction.padEnd(precision, '0'))
  const scaledRight = BigInt(right.whole + right.fraction.padEnd(precision, '0'))
  return scaledLeft === scaledRight ? 0 : scaledLeft < scaledRight ? -1 : 1
}

export function configuredCurrencies({ currency, currencies }: MoneyProps): string[] {
  return [...new Set([currency, ...currencies])]
}

export function changeMoneyCurrency(value: Money, currency: string): Money | undefined {
  const difference = currencyFractionDigits(currency) - currencyFractionDigits(value.currency)
  const amount = BigInt(value.amountMinor)
  const scale = 10n ** BigInt(Math.abs(difference))
  if (difference < 0 && amount % scale !== 0n) return
  const minor = Number(difference < 0 ? amount / scale : amount * scale)
  if (Number.isSafeInteger(minor)) return { amountMinor: minor, currency }
}

export function moneyText(locale: Intl.LocalesArgument, currency: string) {
  const precision = currencyFractionDigits(currency)
  const fraction = { minimumFractionDigits: precision, maximumFractionDigits: precision }
  const grouped = new Intl.NumberFormat(locale, fraction)
  const plain = new Intl.NumberFormat(locale, { ...fraction, useGrouping: false })
  const integers = new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 0 })
  const digits = Array.from({ length: 10 }, (_, digit) => integers.format(digit))
  const separator = grouped.formatToParts(1.1).find(part => part.type === 'decimal')?.value
  const minus = integers.formatToParts(-1).find(part => part.type === 'minusSign')?.value ?? '-'

  return {
    format(amountMinor: number, useGrouping: boolean) {
      return (useGrouping ? grouped : plain).format(decimalAmount(amountMinor, precision))
    },
    parse(text: string): MoneyValue | null {
      const input = text.trim()
      if (!input) return null
      let candidate = input.replace(/[\u061c\u200e\u200f]/gu, '')
      digits.forEach((digit, index) => { if (digit !== String(index)) candidate = candidate.replaceAll(digit, String(index)) })
      if (minus !== '-') candidate = candidate.replaceAll(minus, '-')
      const parts = separator === undefined ? [candidate] : candidate.split(separator)
      const [whole = '', fractional = ''] = parts
      if (parts.length > 2 || !/^-?\d*$/u.test(whole) || !/^\d*$/u.test(fractional)
        || fractional.length > precision || !/\d/u.test(whole + fractional)) return input
      const negative = whole.startsWith('-')
      const magnitude = Number((negative ? whole.slice(1) : whole) + fractional.padEnd(precision, '0'))
      if (!Number.isSafeInteger(magnitude)) return input
      return { amountMinor: negative && magnitude !== 0 ? -magnitude : magnitude, currency }
    },
  }
}

export const moneyField: Extract<FieldTypeDef<MoneyProps, MoneyValue>, { kind: 'field' }> = {
  name: 'money', version: 1, kind: 'field', category: 'basic', icon: 'number',
  label: { en: 'Amount of money', tr: 'Para tutarı' }, propsSchema, defaultProps: { currency: 'TRY', currencies: [] },
  exprType: 'money',
  valueSchema(props) {
    const allowed = new Set(configuredCurrencies(props))
    return moneySchema.refine(value => Number.isSafeInteger(value.amountMinor) && allowed.has(value.currency),
      'Use a safe minor unit amount in an allowed currency.').meta({ examples: [{ amountMinor: 0, currency: props.currency }] })
  },
  validate(value, { min, max }) {
    if (typeof value === 'string') return []
    const amount = decimalAmount(value.amountMinor, currencyFractionDigits(value.currency))
    if (min !== undefined && compareDecimal(amount, min) < 0) return [{
      code: 'core-fields.money_below_minimum',
      message: { en: `Enter at least ${min} ${value.currency}.`, tr: `En az ${min} ${value.currency} gir.` },
    }]
    if (max !== undefined && compareDecimal(amount, max) > 0) return [{
      code: 'core-fields.money_above_maximum',
      message: { en: `Enter at most ${max} ${value.currency}.`, tr: `En fazla ${max} ${value.currency} gir.` },
    }]
    return []
  },
  export: {
    columns: node => [
      { suffix: 'amount', label: node.label ?? { en: node.key } },
      { suffix: 'currency', label: {
        en: `${resolveText(node.label ?? {}, 'en', 'tr') || node.key} currency`,
        tr: `${resolveText(node.label ?? {}, 'tr', 'en') || node.key} para birimi`,
      } },
    ],
    cells: (value, { currency }) => value && typeof value !== 'string'
      ? [decimalAmount(value.amountMinor, currencyFractionDigits(value.currency)), value.currency] : [null, currency],
  },
  ai: { digitize: { type: 'money' }, description: 'A money amount stored exactly in minor units.', propsHint: 'Set currency to a three-letter code such as TRY, EUR or JPY.' },
}
