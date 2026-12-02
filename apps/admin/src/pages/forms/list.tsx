import type { FormFilter, FormListRecord, FormMetadata } from '@wrongform/sdk'
import { Button, ChevronEndIcon, Field, FileIcon, Input, SearchIcon, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { useApi, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { formBuilderPath, formDetailsPath, Link, useRoute } from '../../router.js'
import { PagedTable } from '../paged-table.js'
import { CreateFormDialog } from './create-dialog.js'
import { FormStatusBadge, statusLabels } from './status.js'
import { FormWorkspaceFilter } from './workspace-filter.js'
import styles from './list.module.css'

const statuses = ['draft', 'published', 'closed', 'archived'] as const

function EditorLink({ form }: { readonly form: FormMetadata }) {
  const { t } = useMessages()
  const read = useWorkspacePermission('forms:read', form.workspaceId)
  const edit = useWorkspacePermission('forms:edit', form.workspaceId)
  return read ? <a href={formBuilderPath(form.id)} className={styles.editorLink}>
    {t(edit ? 'builder.open' : 'builder.view')}<ChevronEndIcon width={14} height={14} />
  </a> : null
}

export default function FormList() {
  const { t, locale } = useMessages()
  const { searchParams } = useRoute()
  const client = useApi()
  const canRead = useWorkspacePermission('forms:read')
  const canCreate = useWorkspacePermission('forms:create')
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [filters, setFilters] = useState<FormFilter>({})
  const [workspace, setWorkspace] = useState('')
  const [created, setCreated] = useState<FormMetadata | null>(null)
  const load = useCallback((cursor?: string | null, signal?: AbortSignal) => client.forms(cursor, signal,
    { ...filters, ...(workspace && { workspaceId: workspace }) }), [client, filters, workspace])
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' })
  const title = t('navigation.forms')

  return <>
    <div className={styles.heading}>
      <PageHeading>{title}</PageHeading>
      {canCreate && <CreateFormDialog {...(workspace && { suggestedWorkspace: workspace })} onCreated={form => {
        setCreated(form)
        setQuery('')
        setStatus('all')
        setFilters({})
      }} />}
    </div>
    {searchParams.get('archived') === '1' && <p className={styles.created} role="status">{t('forms.archiveDone')}</p>}
    {created && <div className={styles.created}>
      <p role="status">{t('forms.created', { title: created.title })}</p>
      <EditorLink form={created} />
    </div>}
    {canRead && <div className={styles.workspaceLayout}>
      <FormWorkspaceFilter value={workspace} select={setWorkspace} />
      <section className={styles.results} aria-label={title}>
        <form className={styles.filters} role="search" onSubmit={event => {
          event.preventDefault()
          const q = query.trim()
          const chosen = statuses.find(value => value === status)
          setFilters({ ...(q && { q }), ...(chosen && { status: chosen }) })
        }}>
          <Field label={t('forms.searchLabel')} className="min-w-0 grow basis-56">{control => <span className={styles.searchInput}>
            <SearchIcon width={16} height={16} />
            <Input {...control} type="search" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} />
          </span>}</Field>
          <Field label={t('forms.status')} className="min-w-36">{control => (
            <Select triggerProps={control} value={status} onValueChange={setStatus}
              options={[{ value: 'all', label: t('forms.allStatuses') }, ...statuses.map(value => ({ value, label: t(statusLabels[value]) }))]} />
          )}</Field>
          <Button type="submit">{t('forms.search')}</Button>
          {(query || status !== 'all' || filters.q || filters.status) && <Button type="button" variant="secondary" onClick={() => {
            setQuery('')
            setStatus('all')
            setFilters({})
          }}>{t('forms.clear')}</Button>}
        </form>
        <PagedTable<FormListRecord> key={JSON.stringify([workspace, filters, created?.id])} heading={false} title={title}
          empty={workspace || filters.q || filters.status ? t('forms.noMatches') : t('forms.empty')} load={load} columns={[
            { id: 'name', header: t('forms.name'), rowHeader: true, cell: form => <div className={styles.identity}>
              <span className={styles.symbol}><FileIcon width={20} height={20} /></span>
              <div className="grid min-w-0 gap-1">
                <Link className="w-fit break-words font-semibold" href={formDetailsPath(form.id)}>{form.title}</Link>
                <span className="text-xs text-(--wf-color-muted)">{form.slug}</span>
                <time dateTime={form.updatedAt} className={styles.mobileUpdated} title={time.format(new Date(form.updatedAt))}>
                  {date.format(new Date(form.updatedAt))}
                </time>
                <EditorLink form={form} />
              </div>
            </div> },
            { id: 'status', header: t('forms.status'), cell: form => <div className="grid justify-items-start gap-1">
              <FormStatusBadge status={form.status} />
              {form.currentVersion != null && <span className="text-xs text-(--wf-color-muted)">
                {t('forms.versionNumber', { version: form.currentVersion })}
              </span>}
            </div> },
            { id: 'updated', header: t('forms.updated'), cell: form => (
              <time dateTime={form.updatedAt} title={time.format(new Date(form.updatedAt))}>{date.format(new Date(form.updatedAt))}</time>
            ) },
          ]} />
      </section>
    </div>}
  </>
}
