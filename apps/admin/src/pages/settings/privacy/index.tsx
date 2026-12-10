import { WrongformApiError } from '@wrongform/sdk'
import type { CreatePrivacyRequest, PrivacyRequest, PrivacyRequestPage } from '@wrongform/sdk'
import { AddIcon, Badge, Button, Card, Dialog, EmptyState, Field, FileIcon, Input, Select, ShieldIcon, Skeleton } from '@wrongform/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchAdmin } from '../../../admin-session.js'
import { RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { ErasureReview } from './erasure-review.js'
import { LegalHolds } from './legal-holds.js'

const archiveLifetime = 7 * 86_400_000
const statusMessage = {
  recorded: 'privacy.recorded', processing: 'privacy.processing', completed: 'privacy.completed', failed: 'privacy.failed',
} as const

const erasureStatusMessage = {
  recorded: 'privacy.review', processing: 'privacy.erasureProcessing', completed: 'privacy.erasureCompleted', failed: 'privacy.failed',
} as const

function RequestForm({ saved }: { readonly saved: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const keyFor = useCreationKey()
  const action = useAction()
  const [kind, setKind] = useState<CreatePrivacyRequest['kind']>('export')
  const [email, setEmail] = useState('')
  function keepOpen(event: Event) {
    if (action.busy) event.preventDefault()
  }
  return <Dialog.Content className="grid gap-5" onEscapeKeyDown={keepOpen} onInteractOutside={keepOpen}>
    <div className="grid gap-1">
      <Dialog.Title>{t('privacy.dialogTitle')}</Dialog.Title>
      <Dialog.Description>{t('privacy.dialogHelp')}</Dialog.Description>
    </div>
    <form className="grid gap-5" onSubmit={event => {
      event.preventDefault()
      void action.run(async () => {
        const input = { kind, email: email.trim().toLowerCase() }
        await client.createPrivacyRequest(input, keyFor(input))
        saved()
      })
    }}>
      <Field label={t('privacy.type')} description={kind === 'erase' ? t('privacy.eraseHelp') : undefined}>
        {control => <Select value={kind} onValueChange={value => setKind(value === 'erase' ? 'erase' : 'export')} disabled={action.busy}
          triggerProps={control} options={[{ value: 'export', label: t('privacy.export') }, { value: 'erase', label: t('privacy.erase') }]} />}
      </Field>
      <Field label={t('privacy.email')} required>
        {control => <Input {...control} type="email" autoComplete="off" spellCheck={false} maxLength={254}
          value={email} onChange={event => setEmail(event.currentTarget.value)} disabled={action.busy} />}
      </Field>
      <RequestError error={action.error} />
      <footer className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button type="submit" disabled={action.busy}>{t('privacy.save')}</Button>
      </footer>
    </form>
  </Dialog.Content>
}

function NewRequest({ refresh }: { readonly refresh: () => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button><AddIcon width={16} height={16} />{t('privacy.new')}</Button></Dialog.Trigger>
    {open && <RequestForm saved={() => { setOpen(false); refresh() }} />}
  </Dialog.Root>
}

function RequestRow({ request, prepared, date }: {
  readonly request: PrivacyRequest
  readonly prepared: (value: PrivacyRequest) => void
  readonly date: Intl.DateTimeFormat
}) {
  const { t } = useMessages()
  const client = useApi()
  const action = useAction()
  const tenantId = useActiveTenantId()
  const archive = request.kind === 'export'
  const statusRef = useRef<HTMLSpanElement>(null)
  const expiresAt = archive && request.completedAt && request.status === 'completed'
    ? new Date(Date.parse(request.completedAt) + archiveLifetime) : null
  const expired = expiresAt !== null && expiresAt.getTime() <= Date.now()
  const status = archive ? (expired ? 'privacy.expired' : statusMessage[request.status]) : erasureStatusMessage[request.status]
  const tone = request.status === 'failed' ? 'danger' : request.status === 'completed' && !expired ? 'success' : 'neutral'
  const missingFile = action.error instanceof WrongformApiError && action.error.code === 'file.not_found'

  return <li className="grid min-w-0 gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] sm:items-center sm:px-5">
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-(--wf-color-background) text-(--wf-color-primary)">
        {archive ? <FileIcon width={18} height={18} /> : <ShieldIcon width={18} height={18} />}
      </span>
      <div className="grid min-w-0 gap-1">
        <strong className="text-sm font-semibold">{t(archive ? 'privacy.export' : 'privacy.erase')}</strong>
        <code className="wrap-anywhere text-xs text-(--wf-color-muted)">{request.id}</code>
      </div>
    </div>
    <div className="grid min-w-0 gap-0.5 text-xs text-(--wf-color-muted)">
      <time dateTime={request.createdAt}>{date.format(new Date(request.createdAt))}</time>
      {expiresAt && !expired && <span>{t('privacy.availableUntil', { date: date.format(expiresAt) })}</span>}
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
      <Badge ref={statusRef} tabIndex={-1} tone={tone} role="status">{t(status)}</Badge>
      {!archive && (request.status === 'recorded' || request.status === 'failed') &&
        <ErasureReview id={request.id} approved={prepared} onRestoreFocus={() => statusRef.current?.focus()} />}
      {archive && request.status === 'recorded' && <Button variant="secondary" disabled={action.busy} onClick={() =>
        void action.run(async () => prepared(await client.preparePrivacyExport(request.id)))}>{t('privacy.prepare')}</Button>}
      {archive && request.status === 'completed' && !expired && <Button variant="secondary" disabled={action.busy} onClick={() =>
        void action.run(async () => {
          if (!tenantId) throw new WrongformApiError(403, 'auth.forbidden')
          const url = `/api/v1/gdpr-requests/${encodeURIComponent(request.id)}/content?${new URLSearchParams({ tenant: tenantId })}`
          const response = await fetchAdmin(url, { method: 'HEAD', headers: { 'X-WF-Tenant': tenantId },
            credentials: 'same-origin', cache: 'no-store', redirect: 'error' })
          if (!response.ok) throw new WrongformApiError(response.status, response.status === 404 ? 'file.not_found' : 'http.failed')
          const download = document.createElement('a')
          download.href = url
          download.download = ''
          download.rel = 'noopener noreferrer'
          document.body.append(download)
          try { download.click() } finally { download.remove() }
        })}>{t('privacy.download')}</Button>}
    </div>
    {request.status === 'failed' && <p className="m-0 text-sm text-(--wf-color-muted) sm:col-span-full">{t(archive ? 'privacy.failedHelp' : 'privacy.erasureFailedHelp')}</p>}
    {missingFile ? <p className="m-0 text-sm text-(--wf-color-muted) sm:col-span-full" role="alert">{t('privacy.fileUnavailable')}</p>
      : action.error !== null && <div className="sm:col-span-full"><RequestError error={action.error} /></div>}
  </li>
}

interface PageNavigation {
  readonly cursor: string | null
  readonly hasPrevious: boolean
  readonly previous: () => void
  readonly next: (cursor: string) => void
}

function LoadedHistory({ initial, cursor, hasPrevious, next, previous, reload }: PageNavigation & {
  readonly initial: PrivacyRequestPage
  readonly reload: () => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [result, setResult] = useState(initial)
  const [error, setError] = useState<unknown>(null)
  const version = useRef(0)
  const processing = result.items.some(request => request.status === 'processing')
  const { nextCursor } = result
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })

  useEffect(() => {
    if (!processing) return
    const controller = new AbortController()
    let timer: number
    async function poll() {
      const currentVersion = version.current
      try {
        const updated = await client.privacyRequests(cursor, controller.signal)
        if (controller.signal.aborted) return
        if (currentVersion === version.current) setResult(updated)
        timer = window.setTimeout(() => void poll(), 2_500)
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure)
      }
    }
    timer = window.setTimeout(() => void poll(), 2_500)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [client, cursor, processing])

  function prepared(request: PrivacyRequest) {
    version.current++
    setResult(current => ({ ...current, items: current.items.map(item => item.id === request.id ? request : item) }))
  }

  return <>
    {result.items.length ? <ul className="m-0 min-w-0 list-none divide-y divide-(--wf-color-border) p-0">
      {result.items.map(request => <RequestRow key={request.id} request={request} prepared={prepared} date={date} />)}
    </ul> : <EmptyState title={t('privacy.empty')} />}
    {error !== null && <div className="flex flex-wrap items-center gap-2 border-t border-(--wf-color-border) p-4">
      <RequestError error={error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {(hasPrevious || nextCursor) && <nav aria-label={t('privacy.history')} className="flex flex-wrap justify-between gap-2 border-t border-(--wf-color-border) p-4">
      {hasPrevious && <Button variant="secondary" onClick={previous}>{t('privacy.previous')}</Button>}
      {nextCursor && <Button variant="secondary" className="ms-auto" onClick={() => next(nextCursor)}>
        {t('privacy.next')}
      </Button>}
    </nav>}
  </>
}

function History(navigation: PageNavigation) {
  const { t } = useMessages()
  const client = useApi()
  const { cursor, hasPrevious, previous } = navigation
  const fetchPage = useCallback((signal: AbortSignal) => client.privacyRequests(cursor, signal), [client, cursor])
  const [result, reload] = useResource(fetchPage)
  if (result.kind === 'loading') return <div className="grid gap-3 p-5" role="status" aria-label={t('app.loading')}>
    <Skeleton className="h-4 w-32" /><Skeleton className="h-5 w-full" /><Skeleton className="h-5 w-3/4" />
  </div>
  if (result.kind === 'error') return <div className="grid justify-items-start gap-3 p-5">
    <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    {hasPrevious && <Button variant="ghost" onClick={previous}>{t('privacy.previous')}</Button>}
  </div>
  return <LoadedHistory {...navigation} initial={result.value} reload={reload} />
}

function PrivacySettings() {
  const { t } = useMessages()
  const [trail, setTrail] = useState<readonly string[]>([])
  const [revision, refresh] = useState(0)
  const cursor = trail.at(-1) ?? null
  return <section className="grid min-w-0 gap-5" aria-label={t('navigation.privacy')}>
    <header className="flex min-w-0 flex-wrap items-start justify-between gap-4">
      <div className="grid min-w-0 gap-1">
        <PageHeading>{t('privacy.title')}</PageHeading>
        <p className="m-0 max-w-prose text-sm text-(--wf-color-muted)">{t('privacy.description')}</p>
      </div>
      <NewRequest refresh={() => { setTrail([]); refresh(value => value + 1) }} />
    </header>
    <Card className="min-w-0 overflow-hidden p-0!">
      <h2 className="m-0 border-b border-(--wf-color-border) px-4 py-3 text-sm font-semibold sm:px-5">{t('privacy.history')}</h2>
      <History key={`${revision}:${cursor ?? ''}`} cursor={cursor} hasPrevious={trail.length > 0}
        previous={() => setTrail(current => current.slice(0, -1))} next={value => setTrail(current => [...current, value])} />
    </Card>
    <LegalHolds />
  </section>
}

export default function Privacy() {
  const tenantId = useActiveTenantId()
  return <PrivacySettings key={tenantId} />
}
