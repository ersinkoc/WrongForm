import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { RadioGroup } from '@wrongform/ui'
import type { RadioProps } from './types/radio.js'

export function RadioControl(field: FieldRendererProps<RadioProps, string>) {
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  const options = (field.state.options ?? field.props.options).map(({ label, value }) => ({
    value,
    label: (Object.hasOwn(label, field.locale) ? label[field.locale] : undefined) || label.en || Object.values(label).find(text => text.trim()) || value,
  }))
  return <RadioGroup {...field.control} id={field.ids.input} aria-labelledby={field.ids.label}
    disabled={!editable} value={field.value ?? ''} options={options} columns={field.props.columns}
    onValueChange={value => { if (editable) field.onChange(value) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} />
}
