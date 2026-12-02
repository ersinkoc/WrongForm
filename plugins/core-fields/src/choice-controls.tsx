import type { FieldRendererProps, Option } from '@wrongform/plugin-sdk/client'
import { CheckboxGroup, CloseIcon, Combobox, IconButton, MultiSelect, RadioGroup, Select } from '@wrongform/ui'
import { useRef } from 'react'
import type { CheckboxesProps } from './types/checkboxes.js'
import type { MultipleChoiceProps } from './types/multiple-choice.js'
import type { RadioProps } from './types/radio.js'
import type { SelectProps } from './types/select.js'

function choices(options: readonly Option[], locale: string) {
  return options.map(({ value, label }) => ({
    value,
    label: (Object.hasOwn(label, locale) ? label[locale] : undefined) || label.en || Object.values(label).find(text => text.trim()) || value,
  }))
}

export function RadioControl(field: FieldRendererProps<RadioProps, string>) {
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  const options = choices(field.state.options ?? field.props.options, field.locale)
  return <RadioGroup {...field.control} id={field.ids.input} aria-labelledby={field.ids.label}
    disabled={!editable} value={field.value ?? ''} options={options} columns={field.props.columns}
    onValueChange={value => { if (editable) field.onChange(value) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} />
}

export function CheckboxesControl(field: FieldRendererProps<CheckboxesProps, string[]>) {
  const { ids, props, state, locale } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const selection = field.value ?? []
  const options = multipleChoices(state.options ?? props.options, locale, selection, props.maxSelected, editable)
  return <CheckboxGroup id={ids.input} aria-labelledby={ids.label} aria-describedby={field.control?.['aria-describedby']}
    aria-invalid={field.control?.['aria-invalid']} options={options} value={selection} columns={props.columns}
    onValueChange={value => { if (editable) field.onChange(value) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} />
}

function multipleChoices(options: readonly Option[], locale: string, value: string[], maximum: number | undefined, editable: boolean) {
  const capped = maximum !== undefined && value.length >= maximum
  return choices(options, locale).map(option => ({
    ...option, disabled: !editable || capped && !value.includes(option.value),
  }))
}

export function MultiSelectControl(field: FieldRendererProps<MultipleChoiceProps, string[]>) {
  const { ids, props, state, locale, t } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const value = field.value ?? []
  return <MultiSelect value={value} locale={locale} placeholder={field.placeholder ?? t('form.chooseOptions')}
    options={multipleChoices(state.options ?? props.options, locale, value, props.maxSelected, editable)}
    triggerProps={{ ...field.control, id: ids.input, 'aria-labelledby': ids.label, disabled: !editable }}
    onValueChange={next => { if (editable) field.onChange(next) }} onClose={() => { if (editable) field.onBlur() }} />
}

export function SelectControl(field: FieldRendererProps<SelectProps, string>) {
  const { ids, props, state, locale, t } = field
  const options = choices(state.options ?? props.options, locale)
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const value = field.value ?? ''
  const placeholder = field.placeholder ?? t('form.chooseOption')
  const control = {
    ...field.control, id: ids.input, 'aria-labelledby': ids.label,
    onBlur: () => { if (editable) field.onBlur() },
  }
  const select = (next: string) => { if (editable) field.onChange(next) }
  return <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--wf-space-2, .5rem)' }}>
    <div style={{ flex: 1, minInlineSize: 0 }}>
      {props.searchable
        ? <Combobox {...control} ref={input} value={value} options={options} onValueChange={select}
          locale={locale} placeholder={placeholder} listLabel={t('form.choiceList')} emptyMessage={t('form.noOptions')}
          disabled={!state.enabled} readOnly={!editable} />
        : <Select value={value} options={options} onValueChange={select} disabled={!editable} placeholder={placeholder}
          triggerProps={{ ...control, ref: trigger }} />}
    </div>
    {editable && !state.required && field.value !== null && <IconButton label={t('form.clearChoice')} onClick={() => {
      field.onChange(null)
      const target = input.current ?? trigger.current
      target?.focus()
    }}><CloseIcon width={16} height={16} /></IconButton>}
  </div>
}
