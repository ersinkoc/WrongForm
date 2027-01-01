import type { QueryField, SubmissionQueryField, SubmissionsPage } from '@wrongform/sdk'
import { Badge } from '@wrongform/ui'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import styles from './list.module.css'

const fieldLabels = {
  number: 'inbox.number', status: 'inbox.status', createdAt: 'inbox.receivedAt', updatedAt: 'inbox.updatedAt',
  respondentEmail: 'inbox.email', assignee: 'inbox.assignee', tags: 'inbox.tags', version: 'inbox.version',
  'meta.locale': 'inbox.locale', 'meta.country': 'inbox.country', 'meta.device': 'inbox.device', 'meta.source': 'inbox.source',
  'meta.timeLimit': 'inbox.timeLimit',
} as const satisfies Record<string, Message>

export function useFieldLabel() {
  const { t, locale } = useMessages()
  return (field: QueryField, def?: SubmissionQueryField) => {
    if (Object.hasOwn(fieldLabels, field)) return t(fieldLabels[field as keyof typeof fieldLabels])
    if (def?.label) return def.label[locale] || Object.values(def.label)[0] || field
    return field
  }
}

export function ResponseStatus({ status, statuses }: { readonly status: string; readonly statuses: SubmissionsPage['form']['statuses'] }) {
  const { t, locale } = useMessages()
  const definition = statuses.find(item => item.key === status)
  return <Badge className={status === 'new' ? styles.newStatus : undefined} tone={definition?.final ? 'success' : 'neutral'}>
    {definition?.label[locale] || Object.values(definition?.label ?? {})[0] || (status === 'new' ? t('inbox.new') : status)}
  </Badge>
}

/** Shows the names of chosen options. Other values, such as a removed option or free text, stay as they are. */
export function answerText(value: unknown, def: SubmissionQueryField | undefined, locale: string): string {
  const named = (item: unknown) => {
    const option = def?.options?.find(({ value }) => value === item)
    return option ? optionText(option, locale) : item
  }
  return shortValue(Array.isArray(value) ? value.map(named) : named(value), locale)
}

export function optionText({ value, label }: NonNullable<SubmissionQueryField['options']>[number], locale: string): string {
  return label[locale] || Object.values(label)[0] || value
}

export function shortValue(value: unknown, locale: string): string {
  if (value === undefined || value === null || value === '') return '—'
  if (typeof value === 'string') return value
  // Without grouping, years and record numbers keep their usual look.
  if (typeof value === 'number') return new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 20 }).format(value)
  if (typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(item => shortValue(item, locale)).join(', ') || '—'
  if (typeof value === 'object' && 'name' in value && typeof value.name === 'string') return value.name
  if (typeof value === 'object' && 'latitude' in value && 'longitude' in value) return `${String(value.latitude)}, ${String(value.longitude)}`
  return JSON.stringify(value)
}
