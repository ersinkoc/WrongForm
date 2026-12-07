import type { AiUsageReport } from '@wrongform/sdk'
import { Card, Field, Input } from '@wrongform/ui'
import { useMessages } from '../i18n.js'

type UsageTotals = AiUsageReport['total']

export function formatAiUsageCost(micros: string, locale: string) {
  const amount = BigInt(micros)
  const fraction = (amount % 1_000_000n).toString().padStart(6, '0').replace(/0{1,4}$/u, '')
  const fractionFormat = new Intl.NumberFormat(locale, { useGrouping: false, minimumIntegerDigits: fraction.length })
  const currency = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
  return currency.formatToParts(amount / 1_000_000n)
    .map(part => part.type === 'fraction' ? fractionFormat.format(BigInt(fraction)) : part.value).join('')
}

export function AiUsageMonth({ period, onChange }: { readonly period: string; readonly onChange: (period: string) => void }) {
  const { t } = useMessages()
  return <Field label={t('ai.usageMonth')} className="min-w-0 max-w-full">{control => <Input {...control} type="month" value={period}
    onChange={event => {
      const value = event.currentTarget.value
      if (/^[0-9]{4}-(0[1-9]|1[0-2])$/u.test(value)) onChange(value)
    }} />}</Field>
}

export function AiUsageSummary({ total }: { readonly total: UsageTotals }) {
  const { t, locale } = useMessages()
  const numbers = new Intl.NumberFormat(locale)
  const count = (value: string) => numbers.format(BigInt(value))
  const summaries = [
    { label: t('ai.usageTokens'), value: numbers.format(BigInt(total.inputTokens) + BigInt(total.outputTokens)), detail: t('ai.usageTokenSplit', {
      input: count(total.inputTokens), output: count(total.outputTokens),
    }) },
    { label: t('ai.usageAttempts'), value: count(total.attempts), detail: t('ai.usageReported', { count: count(total.reportedAttempts) }) },
    { label: t('ai.usageCost'), value: total.pricedAttempts === '0' ? t('ai.usageNoPrice') : formatAiUsageCost(total.costMicros, locale),
      detail: t('ai.usagePriced', { count: count(total.pricedAttempts) }) },
  ]
  return <dl className="m-0 grid gap-3 sm:grid-cols-3">
    {summaries.map(({ label, value, detail }) => <Card key={label} className="grid min-w-0 gap-2">
      <dt className="text-sm font-medium text-(--wf-color-muted)">{label}</dt>
      <dd className="m-0 text-2xl font-semibold tabular-nums [overflow-wrap:anywhere]">{value}</dd>
      <dd className="m-0 text-sm text-(--wf-color-muted)">{detail}</dd>
    </Card>)}
  </dl>
}
