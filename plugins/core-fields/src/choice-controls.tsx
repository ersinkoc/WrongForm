import type { FieldRendererProps, Option } from '@wrongform/plugin-sdk/client'
import { CheckboxGroup, CloseIcon, Combobox, IconButton, Input, MultiSelect, RadioGroup, Select } from '@wrongform/ui'
import { useRef } from 'react'
import { optionPictures } from './option-picture.js'
import { localizedText } from './localized-text.js'
import { hasDynamicChoices } from './types/choice.js'
import type { OptionSearchProps } from './types/choice.js'
import type { CheckboxesProps } from './types/checkboxes.js'
import type { MultipleChoiceProps } from './types/multiple-choice.js'
import type { RadioProps } from './types/radio.js'
import type { SelectProps } from './types/select.js'

export function choices(options: readonly Pick<Option, 'value' | 'label'>[], locale: string) {
  return options.map(({ value, label }) => ({
    value,
    label: localizedText(label, locale) || value,
  }))
}

function currentChoices(field: Pick<FieldRendererProps<OptionSearchProps, unknown>, 'state' | 'props' | 'locale'>) {
  return choices(field.state.options ?? (hasDynamicChoices(field.props) ? [] : field.props.options), field.locale)
}

function DatasetSearch({ props, searchDatasetOptions, t }: Pick<FieldRendererProps<OptionSearchProps, unknown>, 'props' | 'searchDatasetOptions' | 't'>) {
  if (props.optionsSource?.kind !== 'dataset' || !searchDatasetOptions) return null
  const label = t('form.searchOptions')
  return <Input type="search" aria-label={label} placeholder={label} maxLength={100}
    onChange={event => searchDatasetOptions(event.currentTarget.value)} />
}

type VisibleChoiceProps = OptionSearchProps & { readonly variant: RadioProps['variant']; readonly columns?: number }

function choiceLook(field: Pick<FieldRendererProps<VisibleChoiceProps, unknown>, 'state' | 'props' | 'locale' | 'loadMedia'>) {
  const { variant, columns } = field.props
  if (variant !== 'buttons' && variant !== 'images') return { columns }
  return {
    appearance: variant,
    // One column is the setting for a plain list. Buttons and pictures fill the row instead.
    columns: columns === 1 ? undefined : columns,
    renderMedia: variant === 'images' ? optionPictures(field.state.options ?? field.props.options, field) : undefined,
  }
}

export function RadioControl(field: FieldRendererProps<RadioProps, string>) {
  return field.props.variant === 'dropdown'
    ? <SelectDropdown {...field} props={{ ...field.props, searchable: false }} /> : <RadioChoices {...field} />
}

function RadioChoices(field: FieldRendererProps<VisibleChoiceProps, string>) {
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  const options = currentChoices(field)
  return <><DatasetSearch {...field} /><RadioGroup {...field.control} id={field.ids.input} aria-labelledby={field.ids.label}
    disabled={!editable} value={field.value ?? ''} options={options} {...choiceLook(field)}
    onValueChange={value => { if (editable) field.onChange(value) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} /></>
}

export function CheckboxesControl(field: FieldRendererProps<CheckboxesProps, string[]>) {
  const { ids, props, state } = field
  if (props.variant === 'dropdown') return <MultiSelectControl {...field} />
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const selection = field.value ?? []
  const options = multipleChoices(currentChoices(field), selection, props.maxSelected, editable)
  return <><DatasetSearch {...field} /><CheckboxGroup id={ids.input} aria-labelledby={ids.label} aria-describedby={field.control?.['aria-describedby']}
    aria-invalid={field.control?.['aria-invalid']} options={options} value={selection} {...choiceLook(field)}
    onValueChange={value => { if (editable) field.onChange(value) }}
    onBlur={event => {
      if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
    }} /></>
}

export function multipleChoices(options: ReturnType<typeof choices>, value: string[], maximum: number | undefined, editable: boolean) {
  const capped = maximum !== undefined && value.length >= maximum
  return options.map(option => ({
    ...option, disabled: !editable || capped && !value.includes(option.value),
  }))
}

export function MultiSelectControl(field: FieldRendererProps<MultipleChoiceProps, string[]>) {
  const { ids, props, state, locale, t } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const value = field.value ?? []
  return <><DatasetSearch {...field} /><MultiSelect value={value} locale={locale} placeholder={field.placeholder ?? t('form.chooseOptions')}
    options={multipleChoices(currentChoices(field), value, props.maxSelected, editable)}
    triggerProps={{ ...field.control, id: ids.input, 'aria-labelledby': ids.label, disabled: !editable }}
    onValueChange={next => { if (editable) field.onChange(next) }} onClose={() => { if (editable) field.onBlur() }} /></>
}

export function SelectControl(field: FieldRendererProps<SelectProps, string>) {
  return field.props.variant === 'default' ? <SelectDropdown {...field} /> : <RadioChoices {...field} />
}

function SelectDropdown(field: FieldRendererProps<OptionSearchProps & Pick<SelectProps, 'searchable'>, string>) {
  const { ids, props, state, locale, t } = field
  const options = currentChoices(field)
  const dataset = props.optionsSource?.kind === 'dataset'
  const searchDataset = dataset ? field.searchDatasetOptions : undefined
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const value = field.value ?? ''
  const placeholder = field.placeholder ?? t(searchDataset ? 'form.searchOptions' : dataset ? 'form.datasetOptions' : 'form.chooseOption')
  const control = {
    ...field.control, id: ids.input, 'aria-labelledby': ids.label,
    onBlur: () => { if (editable) field.onBlur() },
  }
  const select = (next: string) => { if (editable) field.onChange(next) }
  return <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--wf-space-2, .5rem)' }}>
    <div style={{ flex: 1, minInlineSize: 0 }}>
      {(props.searchable || searchDataset)
        ? <Combobox {...control} ref={input} value={value} options={options} onValueChange={select}
          locale={locale} placeholder={placeholder} listLabel={t('form.choiceList')} emptyMessage={t('form.noOptions')}
          {...(searchDataset && { onQueryChange: searchDataset, maxLength: 100 })}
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
