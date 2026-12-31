import type { FormVersionSummary } from '@wrongform/sdk'
import { Badge } from '@wrongform/ui'
import { useCallback } from 'react'
import { useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PagedTable } from '../paged-table.js'
import { VersionCompare } from './version-compare.js'
import { VersionRestore } from './version-restore.js'

export function FormVersions({ formId, canRestore }: { readonly formId: string; readonly canRestore: boolean }) {
  const { t, locale } = useMessages()
  const api = useApi()
  const load = useCallback((cursor?: string | null, signal?: AbortSignal) => api.formVersions(formId, cursor, signal), [api, formId])
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <section aria-label={t('forms.versions')} className="grid min-w-0 gap-4">
    <PagedTable<FormVersionSummary> heading="h2" load={load} title={t('forms.versions')} empty={t('forms.noVersions')}
      action={<VersionCompare formId={formId} load={load} />} columns={[
      { id: 'version', header: t('forms.version'), rowHeader: true, cell: row => <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{t('forms.versionNumber', { version: row.version })}</span>
        {row.current && <Badge tone="success">{t('forms.currentVersion')}</Badge>}
      </div> },
      { id: 'publishedAt', header: t('forms.publishedAt'), cell: row => (
        <time dateTime={row.publishedAt}>{date.format(new Date(row.publishedAt))}</time>
      ) },
      { id: 'notes', header: t('forms.versionNotes'), cell: row => row.notes
        ? <p className="m-0 max-w-lg whitespace-pre-wrap [overflow-wrap:anywhere]">{row.notes}</p>
        : <span className="text-(--wf-color-muted)">{t('forms.noVersionNotes')}</span> },
      ...(canRestore ? [{ id: 'restore', header: t('forms.versionActions'), stack: 'plain' as const, cell: (row: FormVersionSummary) =>
        <VersionRestore formId={formId} version={row} /> }] : []),
    ]} />
  </section>
}
