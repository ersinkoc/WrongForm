import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Checkbox } from '@wrongform/ui'
import { consentParts } from './consent-links.js'
import type { CheckboxProps } from './types/checkbox.js'

export function ConsentControl(field: FieldRendererProps<CheckboxProps, boolean>) {
  const { ids, props, state, locale } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const termsId = `${ids.input}-terms`
  const text = resolveText(props.text, locale, 'en') || Object.values(props.text).find(label => label.trim()) || ''
  const description = [field.control?.['aria-describedby'], termsId].filter(Boolean).join(' ')
  return <div style={{ display: 'flex', alignItems: 'start', gap: 'var(--wf-space-2)' }} onBlur={event => {
    if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
  }}>
    <Checkbox {...field.control} id={ids.input} aria-labelledby={ids.label} aria-describedby={description}
      checked={field.value === true} disabled={!editable} style={{ flex: 'none' }}
      onCheckedChange={value => { if (editable) field.onChange(value === true) }} />
    <label htmlFor={ids.input} id={termsId} style={{ overflowWrap: 'anywhere' }}>
      {consentParts(text).map(part => part.href
        ? <a key={part.offset} href={part.href} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--wf-color-primary)' }}>{part.text}</a>
        : <span key={part.offset}>{part.text}</span>)}
    </label>
  </div>
}
