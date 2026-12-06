import { formattingLocale, moneySchema } from '@wrongform/plugin-sdk/client'
import { moneyText } from './types/money.js'
import type { ComputedProps } from './types/computed.js'

export function formatComputedDisplay(value: unknown, display: ComputedProps['display'], locale: string): string | undefined {
  const languages = [formattingLocale(locale), 'en']
  if (display === 'number' && typeof value === 'number' && Number.isFinite(value)) {
    return new Intl.NumberFormat(languages, { maximumSignificantDigits: 21 }).format(value)
  }
  if (display === 'money') {
    const money = moneySchema.safeParse(value).data
    if (money && Number.isSafeInteger(money.amountMinor) && /^[A-Z]{3}$/u.test(money.currency)) {
      return `${moneyText(languages, money.currency).format(money.amountMinor, true)}\u00a0${money.currency}`
    }
  }
}
