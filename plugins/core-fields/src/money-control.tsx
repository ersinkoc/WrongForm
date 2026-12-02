import { moneySchema } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { formattingLocale, Input } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import { moneyText } from './types/money.js'
import type { MoneyProps, MoneyValue } from './types/money.js'

export function MoneyControl(field: FieldRendererProps<MoneyProps, MoneyValue>) {
  const { ids, locale, props, state } = field
  const { currency } = props
  const amount = useMemo(() => moneyText(formattingLocale(locale), currency), [locale, currency])
  const [draft, setDraft] = useState<string | null>(null)
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const saved = moneySchema.safeParse(field.value).data
  const minor = saved?.currency === currency && Number.isSafeInteger(saved.amountMinor) ? saved.amountMinor : undefined
  const invalidText = typeof field.value === 'string' ? field.value : ''
  const currencyId = `${ids.input}-currency`
  const description = [field.control?.['aria-describedby'], currencyId].filter(Boolean).join(' ')
  const display = minor === undefined ? invalidText : amount.format(minor, true)

  return <div style={{ position: 'relative', minInlineSize: 0 }}>
    <Input {...field.control} id={ids.input} aria-labelledby={ids.label} aria-describedby={description}
      lang={locale} type="text" inputMode="decimal" value={(editable ? draft : null) ?? display}
      placeholder={field.placeholder ?? amount.format(0, false)} autoComplete="off"
      style={{ paddingInlineEnd: '4.25rem', fontVariantNumeric: 'tabular-nums' }}
      disabled={!state.enabled} readOnly={!editable}
      onFocus={() => { if (editable) setDraft(minor === undefined ? invalidText : amount.format(minor, false)) }}
      onChange={event => {
        if (!editable) return
        const text = event.currentTarget.value
        setDraft(text)
        field.onChange(amount.parse(text))
      }}
      onBlur={() => {
        setDraft(null)
        if (editable) field.onBlur()
      }} />
    <span id={currencyId} style={{
      position: 'absolute', insetInlineEnd: 'var(--wf-space-3)', top: '50%', transform: 'translateY(-50%)',
      pointerEvents: 'none', color: 'var(--wf-color-muted)', fontSize: 'var(--wf-font-size-small)',
      fontWeight: 'var(--wf-font-weight-medium)',
    }}>{currency}</span>
  </div>
}
