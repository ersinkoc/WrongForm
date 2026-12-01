import type { FormFilter, FormMetadata, FormStatus } from '@wrongform/sdk'
import { Badge, Button, Field, Input, SearchIcon, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import type { Message } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { PagedTable } from '../paged-table.js'

const labels: Readonly<Record<FormStatus, Message>> = {
  draft: 'forms.draft', published: 'forms.published', closed: 'forms.closed', archived: 'forms.archived',
}
const statuses = ['draft', 'published', 'closed', 'archived'] as const

export default function FormList() {
  const { t, locale } = useMessages()
  const client = useApi()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [filters, setFilters] = useState<FormFilter>({})
  const load = useCallback((cursor?: string | null, signal?: AbortSignal) => client.forms(cursor, signal, filters), [client, filters])
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' })
  const title = t('navigation.forms')

  return <>
    <PageHeading>{title}</PageHeading>
    <form className="flex w-full flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault()
      const q = query.trim()
      const chosen = statuses.find(value => value === status)
      setFilters({ ...(q && { q }), ...(chosen && { status: chosen }) })
    }}>
      <Field label={t('forms.searchLabel')} className="min-w-0 grow basis-56">{control => (
        <Input {...control} type="search" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} />
      )}</Field>
      <Field label={t('forms.status')} className="min-w-36">{control => (
        <Select triggerProps={control} value={status} onValueChange={setStatus}
          options={[{ value: 'all', label: t('forms.allStatuses') }, ...statuses.map(value => ({ value, label: t(labels[value]) }))]} />
      )}</Field>
      <Button type="submit"><SearchIcon width={16} height={16} />{t('forms.search')}</Button>
      {(query || status !== 'all' || filters.q || filters.status) && <Button type="button" variant="secondary" onClick={() => {
        setQuery('')
        setStatus('all')
        setFilters({})
      }}>{t('forms.clear')}</Button>}
    </form>
    <PagedTable<FormMetadata> key={JSON.stringify(filters)} heading={false} title={title}
      empty={filters.q || filters.status ? t('forms.noMatches') : t('forms.empty')} load={load} columns={[
        { id: 'name', header: t('forms.name'), rowHeader: true, cell: form => <div className="grid min-w-0 gap-1 py-1">
          <strong className="break-words">{form.title}</strong>
          <span className="text-xs text-(--wf-color-muted)">{form.slug}</span>
        </div> },
        { id: 'status', header: t('forms.status'), cell: form => <Badge tone={form.status === 'published' ? 'success' : 'neutral'}>{t(labels[form.status])}</Badge> },
        { id: 'updated', header: t('forms.updated'), cell: form => (
          <time dateTime={form.updatedAt} title={time.format(new Date(form.updatedAt))}>{date.format(new Date(form.updatedAt))}</time>
        ) },
      ]} />
  </>
}
