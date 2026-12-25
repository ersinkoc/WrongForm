import { choiceListSchema, cropRatioSchema, inputRowsSchema, paletteLabel, textSchema } from '@wrongform/builder-core'
import type { BuilderProperty, Node, NodeDefinition, Op, Option, Text } from '@wrongform/builder-core'
import { addressMetadata, checkoutFieldMappingSchema, fileRefSchema, phoneMetadata, scoreQuestionsSchema } from '@wrongform/plugin-sdk/client'
import type { FieldData, FileRef, ScoreQuestion } from '@wrongform/plugin-sdk/client'
import type { FormViewProps } from '@wrongform/renderer'
import { AddIcon, Button, Checkbox, CloseIcon, Combobox, Field, formattingLocale, IconButton, Input, Select, Switch, Textarea, TrashIcon } from '@wrongform/ui'
import type { ChoiceOption } from '@wrongform/ui'
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { InputRowsControl, isInputRows } from './input-rows.js'
import type { InputRow } from './input-rows.js'
import { MediaPicker, type BuilderMediaLibrary } from './media-picker.js'
import { ScoreQuestionsControl } from './score-questions.js'
import type { ScoreSourceOption } from './score-questions.js'
import { WfxField } from './wfx-field.js'
import type { WfxReferenceProps } from './wfx-field.js'

type Translate = FormViewProps['t']
type PropertyValue = string | number | boolean | string[] | Option[] | Record<string, unknown>[] | ScoreQuestion[] | Text | FileRef | { aspect?: number | undefined }
const noField = 'unassigned'
const rowItems: Readonly<Record<string, 'Column' | 'Option' | 'Range'>> = { thresholds: 'Range', columns: 'Column', firstColumns: 'Column', secondColumns: 'Column', choices: 'Option' }
export type Edit = string | boolean | string[] | Option[] | InputRow[] | ScoreQuestion[] | Text

export function optionLabel(field: BuilderProperty, t: Translate) {
  if (field.title) return t(field.title)
  const typedKey = `builder.property.${field.kind}.${field.name}`
  const typedLabel = t(typedKey)
  if (typedLabel !== typedKey) return typedLabel
  const key = `builder.property.${field.name}`
  const translated = t(key)
  if (translated !== key) return translated
  return field.name.replace(/([a-z0-9])([A-Z])/gu, '$1 $2').replace(/[_-]+/gu, ' ').replace(/^./u, letter => letter.toUpperCase())
}

export function initialValue(field: BuilderProperty, props: Node['props']): Edit {
  const stored = Object.hasOwn(props, field.name) ? props[field.name] : undefined
  const value = stored ?? (field.required ? field.defaultValue : undefined)
  if (field.kind === 'string-list') return Array.isArray(value) ? value.filter(item => typeof item === 'string').join(', ') : ''
  if (field.kind === 'choices') return choiceListSchema.safeParse(value).data ?? []
  if (field.kind === 'input-rows') return (inputRowsSchema.safeParse(value).data ?? []).map(({ value: key, label, ...options }) => ({
    value: key, label, options: { ...options, ...Object.fromEntries((field.columns ?? []).map(column => [column.name, initialValue(column, options)])) },
  }))
  if (field.kind === 'score-questions') return scoreQuestionsSchema.safeParse(value).data ?? []
  if (field.kind === 'crop-ratio') {
    const crop = cropRatioSchema.safeParse(value).data
    return crop ? crop.aspect !== undefined ? String(crop.aspect) : 'original' : ''
  }
  if (field.kind === 'file-reference') {
    const file = fileRefSchema.safeParse(value).data
    return file ? { ...file, size: String(file.size) } : ''
  }
  if (field.kind === 'field-mapping') return checkoutFieldMappingSchema.safeParse(value).data ?? {}
  if (field.kind === 'localizedText') return textSchema.safeParse(value).data ?? {}
  if (field.kind === 'enumList' || field.kind === 'currency-list' || field.kind === 'phone-country-list' || field.kind === 'address-country-list') {
    return Array.isArray(value) ? value.filter(item => typeof item === 'string') : []
  }
  if (field.kind === 'boolean' || field.kind === 'validation-predicate') return typeof value === 'boolean' ? value : ''
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

const hexColor = /^#[0-9a-f]{6}$/u

export function readOption(field: BuilderProperty, input: Edit): PropertyValue | undefined {
  if (field.kind === 'field-mapping') {
    const values = checkoutFieldMappingSchema.safeParse(input).data
    return values && Object.fromEntries((field.slots ?? []).flatMap(({ key }) =>
      Object.hasOwn(values, key) && values[key] ? [[key, values[key]]] : []))
  }
  if (field.kind === 'string-list') return typeof input === 'string' ? input.split(',').map(value => value.trim()).filter(Boolean) : undefined
  if (field.kind === 'crop-ratio') {
    if (!input || typeof input !== 'string') return
    return cropRatioSchema.safeParse(input === 'original' ? {} : { aspect: Number(input) }).data
  }
  if (field.kind === 'color') {
    const color = typeof input === 'string' ? input.trim().toLowerCase() : ''
    return hexColor.test(color) ? color : undefined
  }
  if (field.kind === 'file-reference') {
    const file = fileReferenceEdit(input)
    if (!/^[A-Za-z0-9_-]{1,128}$/u.test(file.fileId) || !file.name.trim() || !file.mime.trim() || !/^[0-9]+$/u.test(file.size)) return
    const size = Number(file.size)
    return Number.isSafeInteger(size) ? fileRefSchema.safeParse({ ...file, size }).data : undefined
  }
  if (field.kind === 'localizedText') {
    const text = textSchema.safeParse(input).data
    return text && !field.required ? Object.fromEntries(Object.entries(text).filter(([, value]) => value !== '')) : text
  }
  if (field.kind === 'input-rows') {
    if (!isInputRows(input) || input.length < (field.minItems ?? 0) || input.length > (field.maxItems ?? Infinity)) return
    const rows = []
    for (const { value, label, options } of input) {
      const row: Record<string, unknown> = { value, label, ...options }
      for (const column of field.columns ?? []) {
        delete row[column.name]
        const edited = (options[column.name] ?? '') as Edit
        const option = readOption(column, edited)
        if (option === undefined && (edited !== '' || column.required)) return
        if (option === undefined || column.kind === 'localizedText' && !column.required && !Object.keys(option).length) continue
        row[column.name] = option
      }
      rows.push(row)
    }
    return rows
  }
  if (field.kind === 'score-questions') return scoreQuestionsSchema.safeParse(input).data
  if (field.kind === 'choices') {
    const options = choiceListSchema.safeParse(input).data
    return options && options.length >= (field.minItems ?? 0) ? options : undefined
  }
  if (field.kind === 'currency-list' || field.kind === 'phone-country-list' || field.kind === 'address-country-list') {
    return Array.isArray(input) && input.every((item): item is string => typeof item === 'string') ? input : undefined
  }
  if (field.kind === 'enumList') {
    if (!Array.isArray(input) || input.length < (field.minItems ?? 0) || input.length > (field.maxItems ?? Infinity)
      || !input.every((item): item is string => typeof item === 'string' && Boolean(field.options?.includes(item)))) return undefined
    return input
  }
  if (field.kind === 'boolean' || field.kind === 'validation-predicate') return typeof input === 'boolean' ? input : undefined
  if (typeof input !== 'string' || !input.length && !field.required) return undefined
  if (field.kind === 'enum') return field.options?.includes(input) ? input : undefined
  if (field.kind === 'string' || field.kind === 'expression' || field.kind === 'timezone' || field.kind === 'decimal' || field.kind === 'phone-country' || field.kind === 'address-country' || field.kind === 'calendar-date') return input
  if (!input.trim()) return undefined
  const value = Number(input)
  return Number.isFinite(value) && (field.kind !== 'integer' || Number.isInteger(value)) ? value : undefined
}

const fileReferenceFields = ['fileId', 'name', 'mime', 'size'] as const

function fileReferenceEdit(value: Edit): Record<typeof fileReferenceFields[number], string> {
  const fields: Readonly<Record<string, unknown>> = typeof value === 'object' && !Array.isArray(value) ? value : {}
  const get = (name: string) => {
    const input = fields[name]
    return typeof input === 'string' ? input : ''
  }
  return { fileId: get('fileId'), name: get('name'), mime: get('mime'), size: get('size') }
}

function FileReferenceControl({ field, value, change, t }: {
  readonly field: BuilderProperty
  readonly value: Edit
  readonly change: (value: Edit) => void
  readonly t: Translate
}) {
  const reference = fileReferenceEdit(value)
  return <fieldset className="min-w-0 rounded-xl border border-(--wf-color-border) px-3 pb-3">
    <legend className="px-1 text-sm font-medium">{optionLabel(field, t)}</legend>
    <div className="grid min-w-0 gap-3">
      {fileReferenceFields.map(name => <Field key={name} label={t(`builder.fileReference.${name}`)}>{control =>
        <Input {...control} value={reference[name]} {...(name === 'size' && { inputMode: 'numeric' })}
          onChange={event => change({ ...reference, [name]: event.currentTarget.value })} />
      }</Field>)}
      {value !== '' && !field.required && <Button variant="ghost" className="justify-self-start" onClick={() => change('')}>
        <TrashIcon width={16} height={16} />{t('builder.fileReference.clear')}
      </Button>}
    </div>
  </fieldset>
}

function ChoicesControl({ field, options, locale, change, media, pinnable, t }: {
  readonly field: BuilderProperty
  readonly options: Option[]
  readonly locale: string
  readonly change: (options: Option[]) => void
  /** Given when the field shows a picture for each option. */
  readonly media: BuilderMediaLibrary | undefined
  /** The options are shown in random order, so some can be kept in place. */
  readonly pinnable: boolean
  readonly t: Translate
}) {
  const controls = useRef<HTMLFieldSetElement>(null)
  const pendingFocus = useRef<string | null | undefined>(undefined)
  useLayoutEffect(() => {
    const value = pendingFocus.current
    if (value === undefined) return
    pendingFocus.current = undefined
    const selector = value === null ? '[data-add-choice]' : `[data-choice-label="${CSS.escape(value)}"]`
    controls.current?.querySelector<HTMLElement>(selector)?.focus()
  }, [options])

  function add() {
    const option = { value: `option-${crypto.randomUUID()}`, label: { [locale]: t('builder.choiceNumber', { number: options.length + 1 }) } }
    pendingFocus.current = option.value
    change([...options, option])
  }

  function remove(index: number) {
    const remaining = options.toSpliced(index, 1)
    pendingFocus.current = (remaining[index] ?? remaining.at(-1))?.value ?? null
    change(remaining)
  }

  return <fieldset className="grid min-w-0 gap-3 border-0 p-0" ref={controls}>
    <legend className="mb-1 text-sm font-medium">{optionLabel(field, t)}</legend>
    {options.map((option, index) => <div key={option.value} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
      <Field label={t('builder.choiceNumber', { number: index + 1 })} required>{control =>
        <Input {...control} data-choice-label={option.value} value={option.label[locale] ?? paletteLabel(option.label, locale)} onChange={event => {
          change(options.with(index, { ...option, label: { ...option.label, [locale]: event.currentTarget.value } }))
        }} />
      }</Field>
      <IconButton label={t('builder.removeChoice', { number: index + 1 })} onClick={() => remove(index)}>
        <TrashIcon width={16} height={16} />
      </IconButton>
      {pinnable && <label className="col-span-full flex items-center gap-2 text-sm">
        <Checkbox aria-label={t('builder.pinChoice', { number: index + 1 })} checked={option.pinned === true} onCheckedChange={checked => {
          const next = { ...option }
          if (checked === true) next.pinned = true
          else delete next.pinned
          change(options.with(index, next))
        }} />
        {t('builder.property.pinned')}
      </label>}
      {media && <div className="col-span-full grid min-w-0 gap-2">
        <MediaPicker media={media} currentId={option.image || undefined} label={t('builder.choiceImage', { number: index + 1 })} t={t}
          change={file => {
            const next = { ...option }
            if (file) next.image = file.fileId
            else delete next.image
            change(options.with(index, next))
          }} />
        {option.image && <Field label={t('builder.choiceAlt', { number: index + 1 })} description={t('builder.choiceAltHelp')} required>{control =>
          <Input {...control} value={option.alt?.[locale] ?? paletteLabel(option.alt ?? {}, locale)} onChange={event => {
            change(options.with(index, { ...option, alt: { ...option.alt, [locale]: event.currentTarget.value } }))
          }} />
        }</Field>}
      </div>}
    </div>)}
    <Button className="justify-self-start" variant="secondary" data-add-choice onClick={add}>
      <AddIcon width={16} height={16} />{t('builder.addChoice')}
    </Button>
  </fieldset>
}

function choiceLabel(item: string, t: Translate) {
  const key = `builder.option.${item}`
  const translated = t(key)
  return translated === key ? item : translated
}

function EnumListControl({ field, value, change, t }: {
  readonly field: BuilderProperty
  readonly value: string[]
  readonly change: (value: string[]) => void
  readonly t: Translate
}) {
  const group = useId()
  return <fieldset className="grid min-w-0 gap-2 border-0 p-0" aria-describedby={field.description ? `${group}-description` : undefined}>
    <legend className="mb-1 text-sm font-medium">{optionLabel(field, t)}</legend>
    {field.description && <p id={`${group}-description`} className="text-sm text-(--wf-color-muted)">{field.description}</p>}
    {field.options?.map((item, index) => {
      const id = `${group}-${index}`
      return <div key={item} className="flex items-center gap-2 text-sm">
        <Checkbox id={id} checked={value.includes(item)} onCheckedChange={checked => {
          change(checked === true ? [...value, item] : value.filter(selected => selected !== item))
        }} />
        <label htmlFor={id}>{choiceLabel(item, t)}</label>
      </div>
    })}
  </fieldset>
}

const currencyLabels = { remove: 'builder.removeCurrency', search: 'builder.searchCurrencies',
  options: 'builder.currencyList', empty: 'builder.currencyEmpty' } as const
const phoneCountryLabels = { remove: 'builder.removePhoneCountry', search: 'builder.searchPhoneCountries',
  options: 'builder.phoneCountryList', empty: 'builder.phoneCountryEmpty' } as const
const addressCountryLabels = { remove: 'builder.removeAddressCountry', search: 'builder.searchAddressCountries',
  options: 'builder.addressCountryList', empty: 'builder.addressCountryEmpty' } as const

function SearchList({ field, value, locale, change, t, options, labels }: {
  readonly field: BuilderProperty
  readonly value: string[]
  readonly locale: string
  readonly change: (value: string[]) => void
  readonly t: Translate
  readonly options: readonly ChoiceOption[]
  readonly labels: typeof currencyLabels | typeof phoneCountryLabels | typeof addressCountryLabels
}) {
  const language = formattingLocale(locale)
  const input = useRef<HTMLInputElement>(null)
  const selected = new Set(value)
  const choices = options.filter(code => !selected.has(code.value))
  return <div className="grid min-w-0 gap-2">
    {value.length > 0 && <ul aria-label={optionLabel(field, t)} className="m-0 flex list-none flex-wrap gap-1 p-0">
      {value.map(code => <li key={code} className="flex items-center rounded-full border border-(--wf-color-border) pl-3 text-sm font-medium">
        <span>{code}</span>
        <IconButton label={t(labels.remove, { currency: code, country: code })} onClick={() => {
          change(value.filter(currency => currency !== code))
          input.current?.focus()
        }}><CloseIcon width={14} height={14} /></IconButton>
      </li>)}
    </ul>}
    <Field label={optionLabel(field, t)}>{control =>
      <Combobox {...control} ref={input} options={choices} value="" locale={language} onValueChange={currency => change([...value, currency])}
        placeholder={t(labels.search)} listLabel={t(labels.options)} emptyMessage={t(labels.empty)} />
    }</Field>
  </div>
}

function CurrencyList({ locale, ...props }: Omit<Parameters<typeof SearchList>[0], 'labels' | 'options'>) {
  const options = useMemo(() => {
    const names = new Intl.DisplayNames(formattingLocale(locale), { type: 'currency' })
    return Intl.supportedValuesOf('currency').map(code => ({ value: code, label: `${code} · ${names.of(code) ?? code}` }))
  }, [locale])
  return <SearchList {...props} locale={locale} options={options} labels={currencyLabels} />
}

function TimeZoneOption({ field, value, locale, change, t }: {
  readonly field: BuilderProperty
  readonly value: string
  readonly locale: string
  readonly change: (value: string) => void
  readonly t: Translate
}) {
  const zones = useMemo(() => Array.from(new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])), [])
  const selected = value || 'respondent'
  const current = selected !== 'respondent' && !zones.includes(selected) ? [selected, ...zones] : zones
  const options = [{ value: 'respondent', label: t('builder.timeZoneRespondent') },
    ...current.map(zone => ({ value: zone, label: zone }))]
  return <Field label={optionLabel(field, t)} required={field.required}>{control =>
    <Combobox {...control} options={options} value={selected} locale={formattingLocale(locale)} onValueChange={change}
      listLabel={t('builder.timeZoneList')} emptyMessage={t('builder.timeZoneEmpty')} />
  }</Field>
}

const cropPresets = [{ value: '1', label: '1:1' }, { value: String(4 / 3), label: '4:3' }, { value: String(16 / 9), label: '16:9' }]

function CropRatioOption({ field, value, change, t }: {
  readonly field: BuilderProperty
  readonly value: string
  readonly change: (value: string) => void
  readonly t: Translate
}) {
  const [custom, setCustom] = useState(false)
  const choices = [{ value: 'off', label: t('builder.cropDisabled') }, { value: 'original', label: t('builder.cropOriginal') },
    ...cropPresets, { value: 'custom', label: t('builder.cropCustom') }]
  const selected = choices.some(option => option.value === value) ? value : value ? 'custom' : 'off'
  const active = custom ? 'custom' : selected
  return <div className="grid min-w-0 gap-3">
    <Field label={optionLabel(field, t)}>{control => <Select value={active} triggerProps={control} options={choices}
      onValueChange={choice => {
        setCustom(choice === 'custom')
        change(choice === 'off' ? '' : choice)
      }} />}</Field>
    {active === 'custom' && <Field label={t('builder.cropCustomRatio')} description={t('builder.cropRatioDescription')}>
      {control => <Input {...control} type="number" min={0.1} max={10} step="any" value={value === 'custom' ? '' : value}
        onChange={event => change(event.currentTarget.value || 'custom')} />}
    </Field>}
  </div>
}

export function PropertyControl({ field, value, locale, change, countries, references, highlightReference, count, optionMedia, pinnable = false, t }: WfxReferenceProps & {
  readonly field: BuilderProperty
  readonly value: Edit
  readonly optionMedia?: BuilderMediaLibrary | undefined
  readonly pinnable?: boolean
  readonly change: (value: Edit) => void
  readonly countries: readonly ChoiceOption[]
  readonly count: boolean
}) {
  if (field.kind === 'currency-list' || field.kind === 'phone-country-list' || field.kind === 'address-country-list') {
    const selected = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
    return field.kind === 'currency-list'
      ? <CurrencyList field={field} value={selected} locale={locale} change={change} t={t} />
      : <SearchList field={field} value={selected} locale={locale} change={change} t={t} options={countries} labels={field.kind === 'address-country-list' ? addressCountryLabels : phoneCountryLabels} />
  }
  if (field.kind === 'phone-country' || field.kind === 'address-country') {
    const current = String(value)
    const none = 'unset'
    const choices = [{ value: none, label: t(field.kind === 'address-country' ? 'builder.noFixedAddressCountry' : 'builder.noPhoneDefault') }, ...countries]
    if (current && !countries.some(option => option.value === current)) choices.push({ value: current, label: current })
    return <Field label={optionLabel(field, t)}>{control =>
      <Select value={current || none} triggerProps={control} options={choices} onValueChange={next => change(next === none ? '' : next)} />
    }</Field>
  }
  if (field.kind === 'timezone') return <TimeZoneOption field={field} value={String(value)} locale={locale} change={change} t={t} />
  if (field.kind === 'crop-ratio') return <CropRatioOption field={field} value={String(value)} change={change} t={t} />
  if (field.kind === 'color') {
    const color = String(value).trim().toLowerCase()
    return <Field label={optionLabel(field, t)} required={field.required}>{control => <div className="flex min-w-0 items-center gap-2">
      <Input {...control} className="min-w-0 flex-1" value={String(value)} placeholder="#17223a" maxLength={7}
        spellCheck={false} onChange={event => change(event.currentTarget.value)} />
      <Input type="color" aria-label={t('builder.pickColor')} className="w-12! shrink-0 cursor-pointer p-1!"
        value={hexColor.test(color) ? color : '#17223a'} onChange={event => change(event.currentTarget.value)} />
    </div>}</Field>
  }
  if (field.kind === 'file-reference') return <FileReferenceControl field={field} value={value} change={change} t={t} />
  if (field.kind === 'localizedText') {
    const text = textSchema.safeParse(value).data ?? {}
    return <Field label={optionLabel(field, t)} required={field.required} {...(field.description && { description: field.description })}>
      {control => <Textarea {...control} rows={3} value={text[locale] ?? paletteLabel(text, locale)}
        onChange={event => change({ ...text, [locale]: event.currentTarget.value })} />}
    </Field>
  }
  if (field.kind === 'choices') {
    return <ChoicesControl field={field} options={choiceListSchema.safeParse(value).data ?? []} locale={locale} change={change} media={optionMedia} pinnable={pinnable} t={t} />
  }
  if (field.kind === 'input-rows') return <InputRowsControl title={optionLabel(field, t)} item={rowItems[field.name] ?? 'Row'} rows={isInputRows(value) ? value : []}
    columns={field.columns ?? []} scales={field.scales === true} locale={locale} maximum={field.maxItems} change={change} t={t}
    renderOption={(column, row, update) => <PropertyControl field={column} value={(row.options[column.name] ?? '') as Edit} locale={locale}
      change={update} countries={countries} references={references} highlightReference={highlightReference} count={false} t={t} />} />
  if (field.kind === 'expression') return <WfxField label={optionLabel(field, t)} required={field.required} rows={2}
    allowEmpty={!field.required} description={t(count ? 'builder.repeatCountHelp' : 'builder.expressionOptionHelp')}
    locale={locale} t={t} value={String(value)} change={change} references={references} highlightReference={highlightReference} />
  if (field.kind === 'enumList') {
    const items = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
    return <EnumListControl field={field} value={items} change={change} t={t} />
  }
  const description = field.kind === 'decimal' ? t('builder.decimalLimitHelp')
    : field.kind === 'string-list' ? t('builder.listSeparatorHelp') : field.description
  return <Field label={optionLabel(field, t)} required={field.required && field.kind !== 'boolean' && field.kind !== 'validation-predicate'}
    {...(description && { description })}>
    {control => {
      if (field.kind === 'boolean' || field.kind === 'validation-predicate') {
        return field.required ? <Switch {...control} checked={value === true} onCheckedChange={change} />
          : <Select value={String(value) || 'default'} triggerProps={control} options={[
            { value: 'default', label: t('builder.optionDefault') },
            { value: 'true', label: t('builder.optionYes') }, { value: 'false', label: t('builder.optionNo') },
          ]} onValueChange={item => change(item === 'default' ? '' : item === 'true')} />
      }
      if (field.kind === 'enum') {
        const values = field.options ?? []
        const choices = values.map((item, index) => ({ value: String(index), label: choiceLabel(item, t) }))
        if (!field.required) choices.unshift({ value: 'default', label: t('builder.optionDefault') })
        const index = typeof value === 'string' ? values.indexOf(value) : -1
        return <Select value={index >= 0 ? String(index) : field.required ? '' : 'default'} triggerProps={control}
          options={choices} onValueChange={item => change(values[Number(item)] ?? '')} />
      }
      const numeric = field.kind === 'integer' || field.kind === 'number'
      return <Input {...control} value={String(value)} type={numeric ? 'number' : field.kind === 'calendar-date' ? 'date' : 'text'}
        inputMode={field.kind === 'decimal' ? 'decimal' : undefined}
        {...(numeric ? { step: field.kind === 'integer' ? 1 : 'any', min: field.minimum, max: field.maximum }
          : { minLength: field.minLength, maxLength: field.maxLength })} onChange={event => change(event.currentTarget.value)} />
    }}
  </Field>
}

function FieldMappingControl({ field, value, options, locale, change, t }: {
  readonly field: BuilderProperty
  readonly value: Edit
  readonly options: readonly ChoiceOption[]
  readonly locale: string
  readonly change: (value: Edit) => void
  readonly t: Translate
}) {
  const descriptionId = useId()
  const values = checkoutFieldMappingSchema.safeParse(value).data ?? {}
  return <fieldset className="grid min-w-0 gap-3 rounded-xl border border-(--wf-color-border) px-3 pb-3"
    aria-describedby={field.description ? descriptionId : undefined}>
    <legend className="px-1 text-sm font-medium">{optionLabel(field, t)}</legend>
    {field.description && <p id={descriptionId} className="text-sm text-(--wf-color-muted)">{t(field.description)}</p>}
    {options.length === 0 && <p className="text-sm text-(--wf-color-muted)">{t('builder.checkoutFieldMappingEmpty')}</p>}
    {field.slots?.map(({ key, label }) => {
      const current = Object.hasOwn(values, key) && values[key] ? values[key] : noField
      const unavailable = current !== noField && !options.some(option => option.value === current)
      return <Field key={key} label={paletteLabel(label, locale)}>{control =>
        <Select value={current} triggerProps={control} options={[
          { value: noField, label: t('builder.chooseRuleField') },
          ...(unavailable ? [{ value: current, label: t('builder.checkoutFieldMappingUnavailable'), disabled: true }] : []),
          ...options,
        ]} onValueChange={selected => change(selected === noField
          ? Object.fromEntries(Object.entries(values).filter(([slot]) => slot !== key))
          : { ...values, [key]: selected })} />
      }</Field>
    })}
  </fieldset>
}

function sameValue(previous: unknown, value: PropertyValue) {
  return typeof value === 'object' ? JSON.stringify(value) === JSON.stringify(previous) : previous === value
}

export function FieldOptions({ node, properties, definition, locale, fieldData, references, highlightReference, planOptions, save, media, sensitiveFieldOptions = [], scoreSources = [], t }: WfxReferenceProps & {
  readonly node: Node
  readonly properties: readonly BuilderProperty[]
  readonly definition: NodeDefinition
  readonly fieldData: FieldData | undefined
  readonly media?: BuilderMediaLibrary
  readonly sensitiveFieldOptions?: readonly ChoiceOption[] | undefined
  readonly scoreSources?: readonly ScoreSourceOption[] | undefined
  readonly planOptions: (props: Node['props']) => { readonly ops: readonly Op[] } | { readonly error: string }
  readonly save: (ops: readonly Op[], label: string) => void
}) {
  const [values, setValues] = useState<Readonly<Record<string, Edit>>>({})
  const [error, setError] = useState<string | null>(null)
  const countries = useMemo(() => {
    const needsPhone = properties.some(field => field.kind === 'phone-country' || field.kind === 'phone-country-list')
    const needsAddress = properties.some(field => field.kind === 'address-country' || field.kind === 'address-country-list')
    if (!needsPhone && !needsAddress) return { phone: [], address: [] }
    const names = new Intl.DisplayNames(formattingLocale(locale), { type: 'region' })
    return {
      phone: needsPhone ? Object.values(phoneMetadata(fieldData)).map(({ country, callingCode }) => ({
        value: country, label: `${names.of(country) ?? country} ${callingCode} · ${country}`,
      })) : [],
      address: needsAddress ? Object.values(addressMetadata(fieldData)).filter(item => item.country !== 'ZZ').map(({ country }) => ({
        value: country, label: names.of(country) ?? country,
      })) : [],
    }
  }, [fieldData, locale, properties])
  return <form className="grid gap-3" noValidate onSubmit={event => {
    event.preventDefault()
    const next = new Map(Object.entries(node.props))
    let changed = false
    for (const field of properties) {
      if (!Object.hasOwn(values, field.name)) continue
      const input = values[field.name]!
      const value = readOption(field, input)
      if (field.kind === 'field-mapping' && Object.values(checkoutFieldMappingSchema.safeParse(value).data ?? {})
        .some(id => !sensitiveFieldOptions.some(option => option.value === id))) {
        setError(t('builder.invalidOption', { field: optionLabel(field, t) }))
        return
      }
      if (value === undefined) {
        if (input !== '' || field.required) {
          setError(t('builder.invalidOption', { field: optionLabel(field, t) }))
          return
        }
        changed = next.delete(field.name) || changed
      } else if (!sameValue(next.get(field.name), value)) {
        next.set(field.name, value)
        changed = true
      }
    }
    const props = Object.fromEntries(next)
    const result = definition.propsSchema.safeParse(props)
    if (!result.success) {
      const issue = result.error.issues[0]
      const field = properties.find(item => item.name === issue?.path[0])
      setError(field ? t('builder.invalidOption', { field: optionLabel(field, t) }) : issue?.message ?? t('builder.invalidOptions'))
      return
    }
    if (changed) {
      const plan = planOptions(props)
      if ('error' in plan) {
        const field = properties.find(item => item.name === plan.error)
        setError(t('builder.invalidOption', { field: field ? optionLabel(field, t) : plan.error }))
        return
      }
      save(plan.ops, t('builder.applyOptions'))
    }
    setValues({})
    setError(null)
  }}>
    {properties.map(field => {
      const value = Object.hasOwn(values, field.name) ? values[field.name]! : initialValue(field, node.props)
      const change = (next: Edit) => { setError(null); setValues(current => ({ ...current, [field.name]: next })) }
      if (field.kind === 'field-mapping') return <FieldMappingControl key={field.name} field={field} value={value}
        options={sensitiveFieldOptions} locale={locale} change={change} t={t} />
      if (field.kind === 'score-questions') return <ScoreQuestionsControl key={field.name} title={optionLabel(field, t)}
        questions={scoreQuestionsSchema.safeParse(value).data ?? []} sources={scoreSources} locale={locale} change={change} t={t} />
      const drawing = node.type === 'core-fields/drawing' && field.name === 'background' && field.kind === 'file-reference'
      const illustration = node.type === 'core-display/image' && field.name === 'fileId'
      if (media && (drawing || illustration)) {
        const existing = drawing ? fileReferenceEdit(value) : undefined
        const currentId = existing?.fileId || (typeof value === 'string' ? value : '')
        return <MediaPicker key={field.name} media={media} currentId={currentId || undefined}
          {...(existing?.name && { currentName: existing.name })} label={drawing ? optionLabel(field, t) : t('builder.media.figure')}
          change={file => change(file ? (drawing ? { ...file, size: String(file.size) } : file.fileId) : '')} t={t} />
      }
      return <PropertyControl key={field.name} field={field} locale={locale}
        countries={field.kind === 'address-country' || field.kind === 'address-country-list' ? countries.address : countries.phone} t={t}
        count={node.kind === 'repeat' && field.name === 'count'} references={references} highlightReference={highlightReference}
        optionMedia={(values.variant ?? node.props.variant) === 'images' ? media : undefined} pinnable={(values.shuffle ?? node.props.shuffle) === true} value={value} change={change} />
    })}
    {error && <p role="alert" className="text-sm text-(--wf-color-danger)">{error}</p>}
    <Button className="justify-self-start" variant="secondary" type="submit" disabled={!Object.keys(values).length}>
      {t('builder.applyOptions')}
    </Button>
  </form>
}
