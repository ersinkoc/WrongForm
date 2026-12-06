import { v } from '@oxog/vld'
import type { FieldTypeDef } from '@wrongform/plugin-sdk/client'
import { textValue } from './text-value.js'

function supportedTimeZone(timezone: string): boolean {
  if (!/^[A-Za-z][A-Za-z0-9._+/-]*$/u.test(timezone)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone })
    return true
  } catch {
    return false
  }
}

const propsSchema = v.strictObject({
  timezone: v.string().min(1).max(100).refine(value => value === 'respondent' || supportedTimeZone(value), 'Choose a time zone.')
    .meta({ 'x-wrongform-ui': 'timezone' }).default('respondent'),
})
export const instantSchema = v.iso.datetime({ precision: 0 }).meta({ examples: ['2026-03-16T12:15:00Z'] })

export type DateTimeProps = v.infer<typeof propsSchema>

export function resolveTimeZone(timezone: string): string {
  return timezone === 'respondent' ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' : timezone
}

export const dateTimeField: Extract<FieldTypeDef<DateTimeProps, string>, { kind: 'field' }> = {
  isEmpty: textValue.isEmpty, export: textValue.export,
  name: 'datetime', version: 1, kind: 'field', category: 'date', icon: 'calendar',
  label: { en: 'Date and time', tr: 'Tarih ve saat' }, propsSchema, defaultProps: { timezone: 'respondent' },
  exprType: 'datetime', valueSchema: () => instantSchema,
  normalize: raw => typeof raw === 'string' ? raw.trim() : null,
  ai: { description: 'A date and time saved as a UTC instant.', propsHint: 'Use respondent or an IANA zone such as Europe/Istanbul.' },
}
