import { v } from '@oxog/vld'
import type { FormFilter, FormListRecord, FormMetadata } from '@wrongform/sdk'
import { Button, ChevronEndIcon, Field, FileIcon, Input, SearchIcon, Select } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { useActiveTenantId, useApi, useCurrentUserId, useWorkspacePermission } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { formBuilderPath, formDetailsPath, Link, useRoute } from '../../router.js'
import { PagedTable } from '../paged-table.js'
import { CreateFormDialog } from './create-dialog.js'
import { FormStatusBadge, statusLabels } from './status.js'
import { FormWorkspaceFilter } from './workspace-filter.js'
import styles from './list.module.css'

const statuses = ['draft', 'published', 'closed', 'archived'] as const
const historyEntry = v.object({ formLibrary: v.object({
  scope: v.string(),
  filters: v.object({
    q: v.string().min(1).max(200).exactOptional(),
    status: v.enum(statuses).exactOptional(),
    workspaceId: v.string().regex(/^ws_[0-9A-HJKMNP-TV-Z]{26}$/u).exactOptional(),
  }),
}) })

function restoreFilters(scope: string): FormFilter {
  const saved = historyEntry.safeParse(window.history.state)
  if (!saved.success || saved.data.formLibrary.scope !== scope) return {}
  const { q, status, workspaceId } = saved.data.formLibrary.filters
  return { ...(q && { q }), ...(status && { status }), ...(workspaceId && { workspaceId }) }
}

function EditorLink({ form }: { readonly form: FormMetadata }) {
  const { t } = useMessages()
  const read = useWorkspacePermission('forms:read', form.workspaceId)
  const edit = useWorkspacePermission('forms:edit', form.workspaceId)
  return read ? <a href={formBuilderPath(form.id)} className={styles.editorLink}>
    {t(edit ? 'builder.open' : 'builder.view')}<ChevronEndIcon width={14} height={14} />
  </a> : null
}

export default function FormList() {
  const scope = JSON.stringify([useActiveTenantId(), useCurrentUserId()])
  return <FormLibrary key={scope} scope={scope} />
}

function FormLibrary({ scope }: { readonly scope: string }) {
  const { t, locale } = useMessages()
  const { searchParams } = useRoute()
  const client = useApi()
  const canRead = useWorkspacePermission('forms:read')
  const canCreate = useWorkspacePermission('forms:create')
  const [filters, setFilters] = useState(() => restoreFilters(scope))
  const [query, setQuery] = useState(filters.q ?? '')
  const [status, setStatus] = useState<string>(filters.status ?? 'all')
  const [created, setCreated] = useState<FormMetadata | null>(null)
  const workspace = filters.workspaceId ?? ''
  const load = useCallback((cursor?: string | null, signal?: AbortSignal) => client.forms(cursor, signal, filters), [client, filters])
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' })
  const title = t('navigation.forms')
  function applyFilters(next: FormFilter) {
    window.history.replaceState({ formLibrary: { scope, filters: next } }, '')
    setFilters(next)
  }

  return <>
    <div className={styles.heading}>
      <PageHeading>{title}</PageHeading>
      {canCreate && <CreateFormDialog {...(workspace && { suggestedWorkspace: workspace })} onCreated={form => {
        setCreated(form)
        setQuery('')
        setStatus('all')
        applyFilters(workspace === form.workspaceId ? { workspaceId: workspace } : {})
      }} />}
    </div>
    {searchParams.get('archived') === '1' && <p className={styles.created} role="status">{t('forms.archiveDone')}</p>}
    {created && <div className={styles.created}>
      <p role="status">{t('forms.created', { title: created.title })}</p>
      <EditorLink form={created} />
    </div>}
    {canRead && <div className={styles.workspaceLayout}>
      <FormWorkspaceFilter value={workspace} select={workspaceId => {
        const { q, status: appliedStatus } = filters
        applyFilters({ ...(q && { q }), ...(appliedStatus && { status: appliedStatus }), ...(workspaceId && { workspaceId }) })
      }} />
      <section className={styles.results} aria-label={title}>
        <form className={styles.filters} role="search" onSubmit={event => {
          event.preventDefault()
          const q = query.trim()
          const chosen = statuses.find(value => value === status)
          applyFilters({ ...(q && { q }), ...(chosen && { status: chosen }), ...(workspace && { workspaceId: workspace }) })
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
            applyFilters(workspace ? { workspaceId: workspace } : {})
          }}>{t('forms.clear')}</Button>}
        </form>
        <PagedTable<FormListRecord> key={JSON.stringify([filters.q, filters.status, workspace, created?.id])} heading={false} title={title}
          empty={workspace || filters.q || filters.status ? t('forms.noMatches') : t('forms.empty')} load={load} columns={[
            { id: 'name', header: t('forms.name'), rowHeader: true, cell: form => <div className={styles.identity}>
              <span className={styles.symbol}><FileIcon width={20} height={20} /></span>
              <div className="grid min-w-0 gap-1">
                <Link className={styles.formTitle} href={formDetailsPath(form.id)}>{form.title}</Link>
                <span className="text-xs font-normal text-(--wf-color-muted)">{form.slug}</span>
                <time dateTime={form.updatedAt} className={styles.mobileUpdated} title={time.format(new Date(form.updatedAt))}>
                  {date.format(new Date(form.updatedAt))}
                </time>
                <EditorLink form={form} />
              </div>
            </div> },
            { id: 'status', header: t('forms.status'), stack: 'end', cell: form => <div className="grid justify-items-end gap-1 sm:justify-items-start">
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
