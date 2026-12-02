import { v } from '@oxog/vld'
import { currencyFractionDigits, defineFieldType, moneySchema, resolveText } from '@wrongform/plugin-sdk/client'
import type { Money } from '@wrongform/plugin-sdk/client'

const currencyCode = v.string().trim().min(3).max(3).regex(/^[A-Za-z]{3}$/u).toUpperCase()
const propsSchema = v.strictObject({ currency: currencyCode.default('TRY') })

export type MoneyProps = v.infer<typeof propsSchema>
export type MoneyValue = Money | string

function decimalAmount(amountMinor: number, precision: number): `${number}` {
  const digits = String(Math.abs(amountMinor)).padStart(precision + 1, '0')
  const sign = amountMinor < 0 ? '-' : ''
  return precision === 0
    ? `${sign}${digits}` as `${number}`
    : `${sign}${digits.slice(0, -precision)}.${digits.slice(-precision)}` as `${number}`
}

export function moneyText(locale: string, currency: string) {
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

export const moneyField = defineFieldType<MoneyProps, MoneyValue>({
  name: 'money', version: 1, kind: 'field', category: 'basic', icon: 'number',
  label: { en: 'Amount of money', tr: 'Para tutarı' }, propsSchema, defaultProps: { currency: 'TRY' },
  exprType: 'money',
  valueSchema: props => moneySchema.refine(value => Number.isSafeInteger(value.amountMinor) && value.currency === props.currency,
    'Use a safe minor unit amount in the configured currency.').meta({ examples: [{ amountMinor: 0, currency: props.currency }] }),
  export: {
    columns: node => [
      { suffix: 'amount', label: node.label ?? { en: node.key } },
      { suffix: 'currency', label: {
        en: `${resolveText(node.label ?? {}, 'en', 'tr') || node.key} currency`,
        tr: `${resolveText(node.label ?? {}, 'tr', 'en') || node.key} para birimi`,
      } },
    ],
    cells: (value, { currency }) => [
      value && typeof value !== 'string' ? decimalAmount(value.amountMinor, currencyFractionDigits(currency)) : null, currency,
    ],
  },
  ai: { description: 'A money amount stored exactly in minor units.', propsHint: 'Set currency to a three-letter code such as TRY, EUR or JPY.' },
})
