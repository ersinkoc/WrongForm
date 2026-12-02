import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { DatePicker, Field, Input, Select } from '@wrongform/ui'
import { dateTimeChoices, readWallTime } from './date-time-value.js'
import { resolveTimeZone } from './types/datetime.js'
import type { DateTimeProps } from './types/datetime.js'

export function DateTimeControl(field: FieldRendererProps<DateTimeProps, string>) {
  const { t, ids, state, value, locale } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const timezone = resolveTimeZone(field.props.timezone)
  const { date, time, offset } = readWallTime(value, timezone)
  const choices = dateTimeChoices(date, time, timezone)
  const showOffsets = editable && choices.length > 1
  const gap = Boolean(date && time && choices.length === 0)
  const dayLabel = `${ids.input}-day-label`
  const zoneId = `${ids.input}-zone`
  const gapId = gap ? `${ids.input}-gap` : undefined
  const descriptions = [field.control?.['aria-describedby'], zoneId, gapId].filter(Boolean).join(' ')
  const invalid = gap || field.control?.['aria-invalid']

  function update(day: string | null, clock: string) {
    if (!editable) return
    if (!day && !clock) { field.onChange(null); return }
    const local = dateTimeChoices(day, clock, timezone)
    const single = local.length === 1 ? local[0] : undefined
    const retained = local.find(candidate => candidate.value === value)
    field.onChange((single ?? retained)?.value ?? `${day ?? ''}T${clock}`)
  }

  return <div role="group" aria-labelledby={ids.label} style={{ display: 'grid', gap: 'var(--wf-space-2)', minInlineSize: 0 }}>
    <div style={{ display: 'grid', gap: 'var(--wf-space-2)', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 10rem), 1fr))' }}>
      <Field id={ids.input} label={<span id={dayLabel}>{t('form.datetimeDay')}</span>}>{control =>
        <DatePicker value={date} locale={locale} clearable={editable && !state.required}
          label={{ calendar: t('form.chooseDate'), clear: t('form.clearDate'), previousMonth: t('form.previousMonth'),
            nextMonth: t('form.nextMonth'), year: t('form.dateYear') }}
          triggerProps={{ ...control, 'aria-labelledby': dayLabel, 'aria-describedby': descriptions, 'aria-invalid': invalid, disabled: !editable }}
          onValueChange={day => update(day, time)} onClose={() => { if (editable) field.onBlur() }} />
      }</Field>
      <Field id={`${ids.input}-time`} label={t('form.datetimeTime')}>{control =>
        <Input {...control} type="time" step={60} lang={locale} value={time} aria-describedby={descriptions} aria-invalid={invalid}
          disabled={!state.enabled} readOnly={!editable} onChange={event => update(date, event.currentTarget.value)}
          onBlur={() => { if (editable) field.onBlur() }} />
      }</Field>
    </div>
    <small id={zoneId} style={{ color: 'var(--wf-color-muted)' }}>{t('form.datetimeZone', { timezone: offset ? `${timezone} (UTC${offset})` : timezone })}</small>
    {gapId && <small id={gapId} role="status" style={{ color: 'var(--wf-color-danger)' }}>{t('form.datetimeGap')}</small>}
    {showOffsets && <Field label={t('form.datetimeOffset')} required>{control =>
      <Select value={choices.find(choice => choice.offset === offset)?.value ?? ''} triggerProps={control} placeholder={t('form.datetimeChooseOffset')}
        options={choices.map((choice, index) => ({
          label: t(index === 0 ? 'form.datetimeFirstOccurrence' : 'form.datetimeSecondOccurrence', { time, offset: choice.offset }),
          value: choice.value,
        }))} onValueChange={instant => {
          field.onChange(instant)
          field.onBlur()
        }} />
    }</Field>}
  </div>
}
