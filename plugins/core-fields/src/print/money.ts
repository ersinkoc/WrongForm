import { formattingLocale } from '@wrongform/plugin-sdk/client'
import { moneyField, moneyText } from '../types/money.js'
import type { MoneyProps } from '../types/money.js'

export function printMoney(value: unknown, props: MoneyProps, locale: string): string | undefined {
  const amount = moneyField.valueSchema(props).safeParse(value).data
  if (!amount || typeof amount === 'string') return
  const { currency, amountMinor } = amount
  return `${moneyText([formattingLocale(locale), 'en'], currency).format(amountMinor, true)}\u00a0${currency}`
}
