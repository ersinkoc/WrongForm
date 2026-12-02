import { moneySchema } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { formattingLocale, Input, Select } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import { changeMoneyCurrency, configuredCurrencies, moneyText } from './types/money.js'
import type { MoneyProps, MoneyValue } from './types/money.js'

export function MoneyControl(field: FieldRendererProps<MoneyProps, MoneyValue>) {
  const { ids, locale, props, state, t } = field
  const allowed = configuredCurrencies(props)
  const [picked, setPicked] = useState(props.currency)
  const [draft, setDraft] = useState<string | null>(null)
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const parsed = moneySchema.safeParse(field.value).data
  const saved = parsed && allowed.includes(parsed.currency) && Number.isSafeInteger(parsed.amountMinor) ? parsed : undefined
  const currency = saved?.currency ?? (allowed.includes(picked) ? picked : props.currency)
  const formatLocale = formattingLocale(locale)
  const amount = useMemo(() => moneyText(formatLocale, currency), [formatLocale, currency])
  const invalidText = typeof field.value === 'string' ? field.value : ''
  const currencyId = `${ids.input}-currency`
  const currencyLabelId = `${currencyId}-label`
  const description = [field.control?.['aria-describedby'], currencyId].filter(Boolean).join(' ')
  const display = saved ? amount.format(saved.amountMinor, true) : invalidText
  const hasChoice = editable && allowed.length > 1

  function selectCurrency(next: string) {
    if (!editable || !allowed.includes(next)) return
    setPicked(next)
    setDraft(null)
    if (saved) {
      field.onChange(changeMoneyCurrency(saved, next) ?? amount.format(saved.amountMinor, false))
    } else if (invalidText) {
      field.onChange(moneyText(formatLocale, next).parse(invalidText))
    }
    field.onBlur()
  }

  return <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--wf-space-2)' }}>
    <div style={{ position: 'relative', flex: '1 1 8rem', minInlineSize: 0 }}>
      <Input {...field.control} id={ids.input} aria-labelledby={ids.label} aria-describedby={description}
        lang={locale} type="text" inputMode="decimal" value={(editable ? draft : null) ?? display}
        placeholder={field.placeholder ?? amount.format(0, false)} autoComplete="off"
        style={{ paddingInlineEnd: hasChoice ? undefined : '4.25rem', fontVariantNumeric: 'tabular-nums' }}
        disabled={!state.enabled} readOnly={!editable}
        onFocus={() => { if (editable) setDraft(saved ? amount.format(saved.amountMinor, false) : invalidText) }}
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
      <span id={currencyId} style={hasChoice ? {
        position: 'absolute', inlineSize: '1px', blockSize: '1px', overflow: 'hidden', clipPath: 'inset(50%)',
      } : {
        position: 'absolute', insetInlineEnd: 'var(--wf-space-3)', top: '50%', transform: 'translateY(-50%)',
        pointerEvents: 'none', color: 'var(--wf-color-muted)', fontSize: 'var(--wf-font-size-small)',
        fontWeight: 'var(--wf-font-weight-medium)',
      }}>{currency}</span>
    </div>
    {hasChoice && <>
      <span id={currencyLabelId} hidden>{t('form.moneyCurrency')}</span>
      <Select value={currency} onValueChange={selectCurrency} triggerProps={{ 'aria-labelledby': `${ids.label} ${currencyLabelId}` }}
        options={allowed.map(value => ({ value, label: value }))} />
    </>}
  </div>
}
