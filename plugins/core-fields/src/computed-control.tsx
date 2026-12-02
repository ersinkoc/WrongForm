import { moneySchema } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps, Value } from '@wrongform/plugin-sdk/client'
import { formattingLocale } from '@wrongform/ui'
import { moneyText } from './types/money.js'
import type { ComputedProps } from './types/computed.js'

function resultText(value: Value | null, display: ComputedProps['display'], locale: string) {
  const language = formattingLocale(locale)
  if (display === 'money') {
    const money = moneySchema.safeParse(value).data
    if (money) return `${moneyText(language, money.currency).format(money.amountMinor, true)}\u00a0${money.currency}`
  } else if (display === 'number' && typeof value === 'number') {
    return new Intl.NumberFormat(language, { maximumSignificantDigits: 21 }).format(value)
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return '—'
}

export function ComputedControl({ ids, control, value, locale, mode, props, t }: FieldRendererProps<ComputedProps, Value>) {
  const result = mode === 'design' && props.display === 'hidden'
    ? t('builder.option.hidden') : resultText(value, props.display, locale)
  return <output {...control} id={ids.input} aria-labelledby={ids.label}
    className="block rounded-lg border border-(--wf-color-border) bg-(--wf-color-background) px-3 py-2 font-medium tabular-nums [overflow-wrap:anywhere]">
    {result}
  </output>
}
