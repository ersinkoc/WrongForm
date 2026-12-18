import { WrongformApiError } from '@wrongform/sdk'
import type { FormMetadata, Revision } from '@wrongform/sdk'
import { AlertDialog, Button, Card, Field, Input } from '@wrongform/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useResource, useWorkspacePermission } from '../../api.js'
import styles from '../../app.module.css'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { formAnalyticsPath, formBuilderPath, formDetailsPath, formDetailsPattern, formDocumentsPath, formInboxPath, formsPath, formWorkflowsPath, Link, matchPath, navigate, useRoute } from '../../router.js'
import { CreateFormDialog } from './create-dialog.js'
import { FormGoogleSheetsMapping } from './google-sheets-mapping.js'
import { FormShareDialog } from './share-dialog.js'
import { FormStatusBadge } from './status.js'
import { FormThemePicker } from './theme-picker.js'
import { FormVersions } from './versions.js'

export default function FormDetails() {
  const { pathname } = useRoute()
  const id = matchPath(formDetailsPattern, pathname)?.formId ?? ''
  return <FormDetailsRoute key={id} id={id} />
}

function FormDetailsRoute({ id }: { readonly id: string }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.form(id, signal), [client, id])
  const [result, reload] = useResource(load)
  return <>
    <Link href={formsPath}>{t('forms.back')}</Link>
    {result.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {result.kind === 'error' && <><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></>}
    {result.kind === 'ready' && <FormRecord initial={result.value} reload={reload} />}
  </>
}

function FormRecord({ initial, reload }: { readonly initial: Revision<FormMetadata>; readonly reload: () => void }) {
  const { t, locale } = useMessages()
  const [record, setRecord] = useState(initial)
  const { value: form } = record
  const canManageWorkflows = useWorkspacePermission('workflows:manage', form.workspaceId)
  const canManageDocuments = useWorkspacePermission('documents:manage', form.workspaceId)
  const canReadAnalytics = useWorkspacePermission('analytics:read', form.workspaceId)
  const canReadResponses = useWorkspacePermission('submissions:read', form.workspaceId)
  const canEdit = useWorkspacePermission('forms:edit', form.workspaceId)
  const canArchive = useWorkspacePermission('forms:delete', form.workspaceId)
  const canCreate = useWorkspacePermission('forms:create')
  const canManageLinks = useWorkspacePermission('links:manage', form.workspaceId)
  const [copy, setCopy] = useState<FormMetadata | null>(null)
  const canReadCopy = useWorkspacePermission('forms:read', copy?.workspaceId)
  const canEditCopy = useWorkspacePermission('forms:edit', copy?.workspaceId)
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useEffect(() => {
    if (!editing && restoreFocus.current) editButton.current?.focus()
    restoreFocus.current = false
  }, [editing])
  const updatedAt = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(form.updatedAt))

  return <>
    <div className="flex w-full flex-wrap items-center gap-3">
      <div className="min-w-0 [overflow-wrap:anywhere]"><PageHeading>{form.title}</PageHeading></div>
      <FormStatusBadge status={form.status} />
      <a href={formBuilderPath(form.id)} className={`${styles.primaryLink} ms-auto rounded-lg px-4 py-2 font-semibold`}>
        {t(canEdit ? 'builder.open' : 'builder.view')}
      </a>
      {canReadResponses && <Link href={formInboxPath(form.id)}
        className="rounded-lg border border-(--wf-color-border) px-3 py-2 text-sm font-semibold">{t('inbox.title')}</Link>}
      {canReadAnalytics && form.currentVersionId && <Link href={formAnalyticsPath(form.id)}
        className="rounded-lg border border-(--wf-color-border) px-3 py-2 text-sm font-semibold">{t('analytics.title')}</Link>}
      {canManageWorkflows && <Link href={formWorkflowsPath(form.id)}
        className="rounded-lg border border-(--wf-color-border) px-3 py-2 text-sm font-semibold">{t('workflows.title')}</Link>}
      {canManageDocuments && <Link href={formDocumentsPath(form.id)}
        className="rounded-lg border border-(--wf-color-border) px-3 py-2 text-sm font-semibold">
        {locale.startsWith('tr') ? 'PDF tasarımcısı' : 'PDF designer'}
      </Link>}
      {canManageLinks && <FormShareDialog form={form} />}
      {form.currentVersionId && <FormGoogleSheetsMapping formId={form.id} workspaceId={form.workspaceId} />}
      {canCreate && <CreateFormDialog duplicate={form} onCreated={setCopy} />}
    </div>
    {copy && <div className="flex flex-wrap items-center gap-3 text-sm">
      <p role="status">{t('forms.copyCreated', { title: copy.title })}</p>
      {canReadCopy && (canEditCopy
        ? <a href={formBuilderPath(copy.id)}>{t('forms.openCopy')}</a>
        : <Link href={formDetailsPath(copy.id)}>{t('forms.viewCopy')}</Link>)}
    </div>}
    <Card className="grid w-full max-w-2xl gap-5">
      <dl className="grid gap-4 sm:grid-cols-2">
        <div><dt className="text-sm text-(--wf-color-muted)">{t('forms.slug')}</dt>
          <dd className="m-0 break-all font-medium">{form.slug}</dd></div>
        <div><dt className="text-sm text-(--wf-color-muted)">{t('forms.updated')}</dt>
          <dd className="m-0 font-medium"><time dateTime={form.updatedAt}>{updatedAt}</time></dd></div>
      </dl>
      {!editing && (canEdit || canArchive) && <div className="flex flex-wrap gap-2">
        {canEdit && <Button ref={editButton} variant="secondary" onClick={() => {
          setSaved(false)
          setEditing(true)
        }}>{t('forms.rename')}</Button>}
        {canEdit && <FormThemePicker record={record} onChange={setRecord} reload={reload} />}
        {canArchive && <FormArchive record={record} reload={reload} />}
      </div>}
      {canEdit && editing && <FormRename record={record} update={setRecord} finish={renamed => {
        restoreFocus.current = true
        setSaved(renamed)
        setEditing(false)
      }} />}
      {saved && <p role="status">{t('forms.renamed')}</p>}
    </Card>
    <FormVersions formId={form.id} canRestore={canEdit} />
  </>
}

function FormRename({ record, update, finish }: {
  readonly record: Revision<FormMetadata>
  readonly update: (record: Revision<FormMetadata>) => void
  readonly finish: (renamed: boolean) => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const { value: form, etag } = record
  const [name, setName] = useState(form.title)
  const [conflict, setConflict] = useState<'stale' | 'review' | null>(null)
  const { busy, error, run } = useAction()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus() }, [])
  const title = name.trim()
  const canSave = !busy && conflict !== 'stale' && !!title && title !== form.title
  const renameConflict = error instanceof WrongformApiError && error.code === 'conflict.stale'

  return <form className="grid gap-3" aria-busy={busy} onSubmit={event => {
    event.preventDefault()
    if (!canSave) return
    void run(async () => {
      try {
        update(await client.renameForm(form.id, title, etag))
        finish(true)
      } catch (failure) {
        if (failure instanceof WrongformApiError && failure.code === 'conflict.stale') setConflict('stale')
        throw failure
      }
    })
  }}>
    <Field label={t('forms.title')} required description={conflict === 'review' && (
      <span role="status" className="[overflow-wrap:anywhere]">{t('forms.latestName', { title: form.title })}</span>
    )}>{control => <Input {...control} ref={input} value={name} onChange={event => setName(event.target.value)} maxLength={200} readOnly={busy} />}</Field>
    {renameConflict ? <p role="alert" className={styles.error}>{t('forms.renameConflict')}</p> : <RequestError error={error} />}
    <div className="flex flex-wrap gap-2">
      {conflict === 'stale' ? <Button disabled={busy} onClick={() => void run(async () => {
        update(await client.form(form.id))
        setConflict('review')
        input.current?.focus()
      })}>{t('forms.reload')}</Button> : <Button type="submit" disabled={!canSave}>{t('settings.save')}</Button>}
      <Button variant="secondary" disabled={busy} onClick={() => finish(false)}>{t('settings.cancel')}</Button>
    </div>
  </form>
}

function FormArchive({ record, reload }: { readonly record: Revision<FormMetadata>; readonly reload: () => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button variant="ghost">{t('settings.archive')}</Button></AlertDialog.Trigger>
    {open && <ArchiveConfirmation record={record} reload={() => { setOpen(false); reload() }} />}
  </AlertDialog.Root>
}

function ArchiveConfirmation({ record, reload }: { readonly record: Revision<FormMetadata>; readonly reload: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  return <AlertDialog.Content className="grid gap-4" aria-busy={busy} onEscapeKeyDown={event => {
    if (busy) event.preventDefault()
  }}>
    <header className="grid gap-2">
      <AlertDialog.Title>{t('forms.archiveTitle', { title: record.value.title })}</AlertDialog.Title>
      <AlertDialog.Description>{t('forms.archiveDescription')}</AlertDialog.Description>
    </header>
    {stale ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('forms.archiveStale')}</p> : <RequestError error={error} />}
    <footer className="flex flex-wrap justify-end gap-2">
      <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
      {stale ? <Button onClick={reload}>{t('forms.archiveReload')}</Button> : <AlertDialog.Action asChild>
        <Button variant="danger" disabled={busy} onClick={event => {
          event.preventDefault()
          void run(async () => {
            await client.archiveForm(record.value.id, record.etag)
            navigate(`${formsPath}?archived=1`, true)
          })
        }}>{t('settings.archive')}</Button>
      </AlertDialog.Action>}
    </footer>
  </AlertDialog.Content>
}
