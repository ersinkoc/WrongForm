import { defineRuntime } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { Button, DatePicker, DateRangePicker, Input, Skeleton, Switch, Textarea } from '@wrongform/ui'
import { lazy, Suspense, useRef, useState } from 'react'
import { NumberControl } from './number-control.js'
import { ComputedControl } from './computed-control.js'
import { DrawingControl } from './drawing-control.js'
import { FileControl } from './file-control.js'
import { HiddenControl } from './hidden-control.js'
import { ImageControl } from './image-control.js'
import { AddressControl } from './address-control.js'
import { CheckboxesControl, MultiSelectControl, RadioControl, SelectControl } from './choice-controls.js'
import { CheckboxesCommentControl, RadioCommentControl } from './commented-choice-control.js'
import { ConsentControl } from './consent-control.js'
import { DateTimeControl } from './date-time-control.js'
import { LocationControl } from './location-control.js'
import { MatrixDualControl, MatrixNumberControl, MatrixTextControl } from './matrix-cells-control.js'
import { MatrixControl } from './matrix-control.js'
import { MoneyControl } from './money-control.js'
import { MultipleNumberControl, MultipleTextControl } from './multiple-input-control.js'
import { RankingControl } from './ranking-control.js'
import { RegionalPhoneControl } from './regional-phone-control.js'
import { ScoreControl } from './score-control.js'
import { DeviceControl, LanguageControl } from './session-info-control.js'
import { registerCoreFields } from './register.js'
import { RatingControl, ScaleControl } from './score-controls.js'
import { SignatureControl } from './signature-control.js'
import { dateBounds } from './types/date.js'
import type { DateProps } from './types/date.js'
import type { DateRangeProps, DateRangeValue } from './types/daterange.js'
import type { EmailProps } from './types/email.js'
import { phonePlans } from './types/phone.js'
import type { PhoneProps } from './types/phone.js'
import type { RichDoc, RichTextProps } from './types/richtext.js'
import type { ShortTextProps } from './types/text.js'
import type { LongTextProps } from './types/textarea.js'
import type { TimeProps } from './types/time.js'
import type { ToggleProps } from './types/toggle.js'
import type { UrlProps } from './types/url.js'

const RichTextControl = lazy(() => import('./rich-text-control.js').then(module => ({ default: module.RichTextControl })))

function RichTextInput(field: FieldRendererProps<RichTextProps, RichDoc>) {
  return <Suspense fallback={<Skeleton style={{ minBlockSize: '7rem' }} />}><RichTextControl {...field} /></Suspense>
}

function useTextControl<Props>(field: FieldRendererProps<Props, string>) {
  const [draft, setDraft] = useState<string | null>(null)
  const editable = field.mode === 'fill' && field.state.enabled && !field.state.readonly
  return {
    ...field.control,
    id: field.ids.input,
    'aria-labelledby': field.ids.label,
    placeholder: field.placeholder,
    disabled: !field.state.enabled,
    readOnly: !editable,
    value: (editable ? draft : null) ?? field.value ?? '',
    onChange(event: { readonly currentTarget: { readonly value: string } }) {
      if (!editable) return
      const { value } = event.currentTarget
      setDraft(value)
      field.onChange(value)
    },
    onBlur() {
      setDraft(null)
      if (editable) field.onBlur()
    },
  }
}

export function ShortText(field: FieldRendererProps<ShortTextProps, string>) {
  const control = useTextControl(field)
  const { maxLength, inputMode, autocomplete } = field.props
  return <Input {...control} type="text" maxLength={maxLength} inputMode={inputMode} autoComplete={autocomplete} />
}

export function LongText(field: FieldRendererProps<LongTextProps, string>) {
  const control = useTextControl(field)
  const { rows, maxLength, autoGrow } = field.props
  return <Textarea {...control} rows={rows} maxLength={maxLength} style={autoGrow
    ? { fieldSizing: 'content', minBlockSize: `calc(${rows} * 1.5em + 1rem + 2px)` } : undefined} />
}

function TimeInput(field: FieldRendererProps<TimeProps, string>) {
  const control = useTextControl(field)
  const { min, max, stepMinutes } = field.props
  return <Input {...control} type="time" min={min} max={max} step={stepMinutes * 60} lang={field.locale} />
}

function calendarNavigation(t: FieldRendererProps<DateProps, string>['t']) {
  return { previousMonth: t('form.previousMonth'), nextMonth: t('form.nextMonth'), year: t('form.dateYear') }
}

function DateInput(field: FieldRendererProps<DateProps, string>) {
  const { t, ids, state } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const bounds = dateBounds(state.expressionProps)
  const reversed = bounds.min && bounds.max && bounds.min > bounds.max
  const invalid = field.value !== null && (reversed || bounds.min && field.value < bounds.min || bounds.max && field.value > bounds.max)
  const rangeMessage = reversed ? `${ids.input}-date-range` : undefined
  const description = [field.control?.['aria-describedby'], rangeMessage].filter(Boolean).join(' ')
  return <div style={{ display: 'grid', gap: 'var(--wf-space-1)' }}>
    <DatePicker value={field.value} locale={field.locale} disableWeekends={field.props.disableWeekends} clearable={!state.required}
      {...bounds} {...(field.placeholder !== undefined && { placeholder: field.placeholder })}
      label={{ ...calendarNavigation(t), calendar: t('form.chooseDate'), clear: t('form.clearDate') }}
      triggerProps={{ ...field.control, id: ids.input, 'aria-labelledby': ids.label, disabled: !editable,
        'aria-describedby': description || undefined, 'aria-invalid': invalid || field.control?.['aria-invalid'] }}
      onValueChange={date => { if (editable) field.onChange(date) }} onClose={() => { if (editable) field.onBlur() }} />
    {rangeMessage && <small id={rangeMessage} style={{ color: 'var(--wf-color-muted)' }}>{t('form.dateRangeUnavailable')}</small>}
  </div>
}

function DateRangeInput(field: FieldRendererProps<DateRangeProps, DateRangeValue>) {
  const { t, ids, state } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  return <DateRangePicker value={field.value} locale={field.locale} clearable
    {...(field.placeholder !== undefined && { placeholder: field.placeholder })}
    label={{ ...calendarNavigation(t), calendar: t('form.chooseDateRange'), clear: t('form.clearDateRange'),
      chooseStart: t('form.chooseStartDate'), chooseEnd: t('form.chooseEndDate') }}
    triggerProps={{ ...field.control, id: ids.input, 'aria-labelledby': ids.label, disabled: !editable }}
    onValueChange={range => { if (editable) field.onChange(range) }} onClose={() => { if (editable) field.onBlur() }} />
}

function UrlInput(field: FieldRendererProps<UrlProps, string>) {
  const control = useTextControl(field)
  return <Input {...control} type="url" inputMode="url" autoComplete="url" />
}

function EmailInput(field: FieldRendererProps<EmailProps, string>) {
  const control = useTextControl(field)
  return <Input {...control} type="email" inputMode="email" autoComplete="email" />
}

function PhoneInput(field: FieldRendererProps<PhoneProps, string>) {
  const plans = phonePlans(field.props, field.fieldData)
  const first = plans[0]
  return first ? <RegionalPhoneControl field={field} plans={plans} defaultPlan={first} /> : <InternationalPhoneInput {...field} />
}

function InternationalPhoneInput(field: FieldRendererProps<PhoneProps, string>) {
  const control = useTextControl(field)
  const hint = !control.disabled && !control.readOnly ? `${field.ids.input}-country-code` : undefined
  const description = [control['aria-describedby'], hint].filter(Boolean).join(' ')
  return <div style={{ display: 'grid', gap: 'var(--wf-space-1)' }}>
    <Input {...control} type="tel" inputMode="tel" autoComplete="tel"
      placeholder={control.placeholder ?? field.t('form.phoneExample')} aria-describedby={description || undefined} />
    {hint && <small id={hint} style={{ color: 'var(--wf-color-muted)' }}>{field.t('form.phoneCountryCode')}</small>}
  </div>
}

function ToggleInput(field: FieldRendererProps<ToggleProps, boolean>) {
  const { ids, value, props, state } = field
  const control = useRef<HTMLButtonElement>(null)
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const status = value === null ? undefined : value ? props.onLabel : props.offLabel
  const statusId = status ? `${ids.input}-state` : undefined
  const description = [field.control?.['aria-describedby'], statusId].filter(Boolean).join(' ')
  return <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--wf-space-2)' }} onBlur={event => {
    if (editable && !event.currentTarget.contains(event.relatedTarget)) field.onBlur()
  }}>
    <Switch ref={control} id={ids.input} aria-labelledby={ids.label} aria-describedby={description || undefined}
      aria-invalid={field.control?.['aria-invalid']} checked={value === true} disabled={!editable}
      onCheckedChange={next => { if (editable) field.onChange(next) }} />
    {status && <span id={statusId}>{status}</span>}
    {editable && state.required && value === null && <Button variant="ghost" onClick={() => {
      field.onChange(false)
      control.current?.focus()
      field.onBlur()
    }}>{field.t('form.keepSwitchOff')}</Button>}
  </div>
}

export default defineRuntime(ctx => {
  registerCoreFields(ctx)
  ctx.fields.registerRenderer('text', ShortText)
  ctx.fields.registerRenderer('textarea', LongText)
  ctx.fields.registerRenderer('richtext', RichTextInput)
  ctx.fields.registerRenderer('number', NumberControl)
  ctx.fields.registerRenderer('multiple-text', MultipleTextControl)
  ctx.fields.registerRenderer('multiple-number', MultipleNumberControl)
  ctx.fields.registerRenderer('computed', ComputedControl)
  ctx.fields.registerRenderer('score', ScoreControl)
  ctx.fields.registerRenderer('hidden', HiddenControl)
  ctx.fields.registerRenderer('language', LanguageControl)
  ctx.fields.registerRenderer('device', DeviceControl)
  ctx.fields.registerRenderer('money', MoneyControl)
  ctx.fields.registerRenderer('rating', RatingControl)
  ctx.fields.registerRenderer('radio', RadioControl)
  ctx.fields.registerRenderer('radio-comment', RadioCommentControl)
  ctx.fields.registerRenderer('checkboxes-comment', CheckboxesCommentControl)
  ctx.fields.registerRenderer('select', SelectControl)
  ctx.fields.registerRenderer('checkboxes', CheckboxesControl)
  ctx.fields.registerRenderer('multiselect', MultiSelectControl)
  ctx.fields.registerRenderer('matrix', MatrixControl)
  ctx.fields.registerRenderer('matrix-text', MatrixTextControl)
  ctx.fields.registerRenderer('matrix-number', MatrixNumberControl)
  ctx.fields.registerRenderer('matrix-dual', MatrixDualControl)
  ctx.fields.registerRenderer('scale', ScaleControl)
  ctx.fields.registerRenderer('ranking', RankingControl)
  ctx.fields.registerRenderer('time', TimeInput)
  ctx.fields.registerRenderer('date', DateInput)
  ctx.fields.registerRenderer('datetime', DateTimeControl)
  ctx.fields.registerRenderer('daterange', DateRangeInput)
  ctx.fields.registerRenderer('url', UrlInput)
  ctx.fields.registerRenderer('email', EmailInput)
  ctx.fields.registerRenderer('file', FileControl)
  ctx.fields.registerRenderer('image', ImageControl)
  ctx.fields.registerRenderer('signature', SignatureControl)
  ctx.fields.registerRenderer('drawing', DrawingControl)
  ctx.fields.registerRenderer('address', AddressControl)
  ctx.fields.registerRenderer('location', LocationControl)
  ctx.fields.registerRenderer('phone', PhoneInput)
  ctx.fields.registerRenderer('toggle', ToggleInput)
  ctx.fields.registerRenderer('checkbox', ConsentControl)
})
