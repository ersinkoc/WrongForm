import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Input } from '@wrongform/ui'
import { useState } from 'react'
import type { NumberProps } from './types/number.js'

function localizedNumber(value: number, locale: string): string {
  try { return new Intl.NumberFormat(locale, { maximumSignificantDigits: 21 }).format(value) } catch { return String(value) }
}

export function NumberControl(field: FieldRendererProps<NumberProps, number>) {
  const [focused, setFocused] = useState(false)
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  const { min, max, step, decimals, unit, thousandsSeparator } = field.props
  const grouped = thousandsSeparator && (!focused || !editable)
  const unitId = unit ? `${field.ids.input}-unit` : undefined
  const descriptions = [field.control?.['aria-describedby'], unitId].filter(Boolean).join(' ') || undefined
  const value = field.value === null ? '' : grouped ? localizedNumber(field.value, field.locale) : field.value
  return <div style={{ display: 'flex', alignItems: 'center', gap: '.5rem', minWidth: 0 }}>
    <Input {...field.control} id={field.ids.input} aria-labelledby={field.ids.label} aria-describedby={descriptions}
      aria-valuemin={min} aria-valuemax={max} aria-valuenow={field.value ?? undefined}
      type={grouped ? 'text' : 'number'} role={grouped ? 'spinbutton' : undefined} inputMode="decimal" value={value}
      min={min} max={max} step={step ?? (decimals === undefined ? 'any' : 10 ** -decimals)} placeholder={field.placeholder}
      style={{ minWidth: 0 }} disabled={!field.state.enabled} readOnly={!editable}
      onFocus={() => setFocused(editable)} onBlur={() => {
        setFocused(false)
        if (editable) field.onBlur()
      }} onChange={event => {
        if (!editable || event.currentTarget.validity.badInput) return
        const { value: text, valueAsNumber } = event.currentTarget
        if (!text) field.onChange(null)
        else if (Number.isFinite(valueAsNumber)) field.onChange(valueAsNumber)
      }} />
    {unit && <span id={unitId} style={{ flex: 'none', maxInlineSize: '40%', overflowWrap: 'anywhere' }}>{unit}</span>}
  </div>
}
