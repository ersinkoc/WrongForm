import { resolveText } from '@wrongform/plugin-sdk/client'
import type { Address, FieldRendererProps, RegisteredAddressMetadata } from '@wrongform/plugin-sdk/client'
import { Combobox, Field, formattingLocale, Input, Select } from '@wrongform/ui'
import { useMemo, useState } from 'react'
import { addressChoices, addressPart, availableAddresses, editAddress } from './types/address.js'
import type { AddressProps } from './types/address.js'

const autocomplete = {
  line1: 'address-line1', line2: 'address-line2', city: 'address-level2', region: 'address-level1', postalCode: 'postal-code',
} as const
const fullWidth: readonly string[] = ['line1', 'line2', 'neighborhood']
type AddressComponent = RegisteredAddressMetadata['fields'][number]

function localizedPart(part: AddressComponent, locale: string) {
  return resolveText(part.label, locale, 'en') || part.key
}

export function AddressControl({ props, value, mode, state, ids, locale, t, fieldData, control, onChange, onBlur }: FieldRendererProps<AddressProps, Address>) {
  const [picked, setPicked] = useState<string>()
  const formats = useMemo(() => availableAddresses(props, fieldData), [fieldData, props])
  const countryNames = useMemo(() => new Intl.DisplayNames(formattingLocale(locale), { type: 'region' }), [locale])
  const options = formats.map(format => ({ value: format.country, label: countryNames.of(format.country) ?? format.country }))
  const fallback = formats.length === 1 || mode === 'design' ? formats[0]?.country : undefined
  const requested = props.country ?? value?.country ?? picked ?? fallback
  const format = formats.find(option => option.country === requested) ?? formats.find(option => option.country === fallback)
  const country = format?.country
  const answer = value?.country === country ? value : null
  const countryLabel = options.find(option => option.value === country)?.label
  const writable = mode === 'fill' && state.enabled && !state.readonly
  const fixed = props.country !== undefined || formats.length === 1
  function changePart(key: string, nextValue: string) {
    if (!writable || !country || !format) return
    let next = editAddress(answer, country, key, nextValue)
    if (props.useAddressOptions && addressPart(answer, key) !== nextValue) {
      for (const part of format.fields) {
        if (part.choices?.kind !== 'dependent' || part.choices.parent !== key) continue
        const selected = addressPart(next, part.key)
        if (selected && !addressChoices(part.choices, next).some(option => option.value === selected)) {
          next = editAddress(next, country, part.key, '')
        }
      }
    }
    onChange(next)
  }
  if (mode === 'readonly') {
    if (!value) return <p className="m-0 text-sm text-(--wf-color-muted)">{t('form.noAddress')}</p>
    const body = (format?.printTemplate ?? '{line1}\n{line2}\n{city} {region} {postalCode}')
      .replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/gu, (_, key: string) => {
        if (key === 'country') return countryLabel ?? value.country
        const stored = addressPart(value, key)
        const choices = props.useAddressOptions ? format?.fields.find(part => part.key === key)?.choices : undefined
        if (!choices) return stored
        const selected = addressChoices(choices, value).find(option => option.value === stored)
        return selected ? resolveText(selected.label, locale, 'en') || stored : stored
      })
      .split('\n').map(line => line.trim()).filter(Boolean).join('\n')
    const label = countryLabel ?? value.country
    return <p className="m-0 whitespace-pre-line text-sm [overflow-wrap:anywhere]">{body}{!format?.printTemplate.includes('{country}') && `\n${label}`}</p>
  }
  if (!formats.length) return <p className="m-0 text-sm text-(--wf-color-muted)">{t('form.addressUnavailable')}</p>
  return <div role="group" aria-labelledby={ids.label} aria-describedby={control?.['aria-describedby']}
    className="@container grid min-w-0 gap-3">
    {fixed ? <p className="m-0 text-xs font-medium text-(--wf-color-muted)">{countryLabel}</p> :
      <Field id={ids.input} label={t('form.addressCountry')} required={state.required}>
        {trigger => <Select value={country ?? ''} options={options} disabled={!writable}
          triggerProps={{ ...trigger, 'aria-label': t('form.addressCountry') }} placeholder={t('form.chooseAddressCountry')}
          onValueChange={next => {
            setPicked(next)
            if (value) onChange(null)
          }} />}</Field>}
    {format && <div className="grid min-w-0 items-start gap-3 @min-[26rem]:grid-cols-2">
      {format.fields.map((part, index) => {
        const label = localizedPart(part, locale)
        const choices = props.useAddressOptions ? part.choices : undefined
        const parent = choices?.kind === 'dependent' && format.fields.find(component => component.key === choices.parent)
        const parentValue = parent ? addressPart(answer, parent.key) : undefined
        const unavailable = parent && !parentValue
        const description = unavailable ? t('form.addressChooseParent', { parent: localizedPart(parent, locale) }) : undefined
        const invalid = state.issues.some(issue => issue.path.at(-1) === part.key)
        const autoComplete = Object.hasOwn(autocomplete, part.key) ? autocomplete[part.key as keyof typeof autocomplete] : undefined
        const current = addressPart(answer, part.key)
        const key = `${format.country}:${part.key}:${parentValue ?? ''}`
        return <Field key={key} {...(fixed && index === 0 && { id: ids.input })} label={label} description={description} required={part.required}
          className={fullWidth.includes(part.key) ? '@min-[26rem]:col-span-2' : undefined}>
          {attrs => choices ? <Combobox {...attrs} aria-label={label} aria-invalid={invalid || undefined}
            value={current} locale={locale} placeholder={t('form.chooseOption')} listLabel={label} emptyMessage={t('form.noOptions')}
            options={addressChoices(choices, answer).map(({ label: text, value }) => ({ label: resolveText(text, locale, 'en') || value, value }))}
            disabled={!writable || Boolean(unavailable)} onValueChange={next => changePart(part.key, next)} onBlur={onBlur} />
            : <Input {...attrs} aria-label={label} aria-invalid={invalid || undefined} autoComplete={autoComplete}
              inputMode={part.key === 'postalCode' && country === 'TR' ? 'numeric' : undefined}
              value={current} disabled={!writable} onBlur={onBlur}
              onChange={event => changePart(part.key, event.currentTarget.value)} />}
        </Field>
      })}
    </div>}
  </div>
}
