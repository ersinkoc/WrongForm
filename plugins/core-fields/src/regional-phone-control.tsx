import type { FieldRendererProps, RegisteredPhoneMetadata } from '@wrongform/plugin-sdk/client'
import { formattingLocale, Input, Select } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import { normalizePhone, phoneMatchesPlan } from './types/phone.js'
import type { PhoneProps } from './types/phone.js'

function localNumber(value: string, plan: RegisteredPhoneMetadata): string {
  return value.startsWith(plan.callingCode) ? value.slice(plan.callingCode.length) : value
}

export function RegionalPhoneControl({ field, plans, defaultPlan }: {
  readonly field: FieldRendererProps<PhoneProps, string>
  readonly plans: readonly RegisteredPhoneMetadata[]
  readonly defaultPlan: RegisteredPhoneMetadata
}) {
  const { ids, state, locale, t } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const [picked, setPicked] = useState(defaultPlan.country)
  const [draft, setDraft] = useState<string | null>(null)
  const preferred = plans.find(plan => plan.country === picked) ?? defaultPlan
  const saved = typeof field.value === 'string' ? field.value : ''
  const plan = draft !== null || phoneMatchesPlan(saved, preferred) ? preferred
    : plans.find(option => phoneMatchesPlan(saved, option)) ?? preferred
  const display = editable ? localNumber(saved, plan) : saved
  const codeId = `${ids.input}-code`
  const countryId = `${ids.input}-country`
  const description = [field.control?.['aria-describedby'], editable ? codeId : undefined].filter(Boolean).join(' ')
  const names = useMemo(() => new Intl.DisplayNames(formattingLocale(locale), { type: 'region' }), [locale])
  const options = plans.map(({ country, callingCode }) => ({ value: country, label: `${names.of(country) ?? country} ${callingCode}` }))

  function choose(country: string) {
    const next = plans.find(option => option.country === country)
    if (!editable || !next) return
    setPicked(next.country)
    setDraft(null)
    if (saved) {
      field.onChange(normalizePhone(localNumber(saved, plan), next))
      field.onBlur()
    }
  }

  return <div style={{ display: 'grid', gap: 'var(--wf-space-1)' }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--wf-space-2)' }}>
      {editable && plans.length > 1 && <>
        <span id={countryId} hidden>{t('form.phoneCountry')}</span>
        <Select value={plan.country} options={options} onValueChange={choose}
          triggerProps={{ 'aria-labelledby': `${ids.label} ${countryId}` }} />
      </>}
      <div style={{ flex: '1 1 11rem', minInlineSize: 0 }}>
        <Input {...field.control} id={ids.input} aria-labelledby={ids.label} aria-describedby={description || undefined}
          type="tel" inputMode="tel" autoComplete="tel-national" value={(editable ? draft : null) ?? display}
          placeholder={field.placeholder ?? plan.example} disabled={!state.enabled} readOnly={!editable}
          onFocus={() => { if (editable) { setPicked(plan.country); setDraft(display) } }}
          onChange={event => {
            if (!editable) return
            const text = event.currentTarget.value
            setDraft(text)
            field.onChange(normalizePhone(text, plan))
          }}
          onBlur={() => {
            setDraft(null)
            if (editable) field.onBlur()
          }} />
      </div>
    </div>
    {editable && <small id={codeId} style={{ color: 'var(--wf-color-muted)' }}>{t('form.phonePlanCode', { code: plan.callingCode })}</small>}
  </div>
}
