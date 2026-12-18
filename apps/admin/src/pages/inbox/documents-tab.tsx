import type { DocumentRenderStatus, DocumentRevocationInput, ResponseDocument } from '@wrongform/sdk'
import { AlertDialog, Badge, Button, Dialog, LocalImagePreview, RadioGroup, Skeleton } from '@wrongform/ui'
import { FileIcon } from '@wrongform/ui/icons'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { RequestError, useAction, useActiveTenantId, useApi, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { downloadPrivateContent } from '../../private-download.js'

const jobStatusLabels = {
  queued: 'inbox.documentQueued', ready: 'inbox.documentReady', failed: 'inbox.documentFailed',
} as const

export function DocumentsTab({ submissionId, canRegenerate }: { readonly submissionId: string; readonly canRegenerate: boolean }) {
  const client = useApi()
  const { t } = useMessages()
  const create = useAction()
  const makeKey = useCreationKey()
  const [submitted, setSubmitted] = useState(0)
  const [job, setJob] = useState<DocumentRenderStatus>()
  const [pollError, setPollError] = useState<unknown>(null)
  const [retry, setRetry] = useState(0)
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const load = useCallback((signal: AbortSignal) => client.responseDocuments(submissionId, cursors.at(-1), signal), [client, submissionId, cursors])
  const [result, reload] = useResource(load)
  const pendingId = job?.status === 'queued' ? job.id : undefined

  useEffect(() => {
    if (!pendingId) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function poll(id: string) {
      try {
        const status = await client.responseDocumentJob(id, controller.signal)
        if (controller.signal.aborted) return
        if (status.status === 'queued') timer = setTimeout(() => { void poll(id) }, 1000)
        else {
          setJob(status)
          if (status.status === 'ready') setCursors([null])
        }
      } catch (error) {
        if (!controller.signal.aborted) setPollError(error)
      }
    }
    void poll(pendingId)
    return () => { controller.abort(); clearTimeout(timer) }
  }, [client, pendingId, retry])

  function generatePdf(documentId?: string) {
    void create.run(async () => {
      setPollError(null)
      const key = makeKey([submissionId, documentId ?? null, submitted])
      setJob(documentId ? await client.regenerateResponseDocument(documentId, key) : await client.generateResponseDocument(submissionId, key))
      setSubmitted(value => value + 1)
    })
  }

  if (result.kind === 'loading') return <p role="status" className="text-sm text-(--wf-color-muted)">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid justify-items-start gap-3">
    <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const { items, nextCursor, generationAvailable, revocationAvailable } = result.value
  const jobMessage = job?.status === 'failed' && job.failureCode === 'signing_identity_unavailable'
    ? 'inbox.documentSigningIdentityUnavailable'
    : job && jobStatusLabels[job.status]
  return <div className="grid min-w-0 gap-4">
    {(generationAvailable || job) && <div className="flex flex-wrap items-center justify-between gap-3">
      {jobMessage && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t(jobMessage)}</p>}
      {generationAvailable && <Button className="ms-auto" disabled={create.busy || pendingId !== undefined} onClick={() => generatePdf()}>{t('inbox.generatePdf')}</Button>}
    </div>}
    <RequestError error={create.error} />
    {pollError != null && <div className="grid justify-items-start gap-2">
      <RequestError error={pollError} />
      <Button variant="secondary" onClick={() => { setPollError(null); setRetry(current => current + 1) }}>{t('app.retry')}</Button>
    </div>}
    {items.length === 0 && cursors.length === 1 && <p className="m-0 rounded-xl border border-dashed border-(--wf-color-border) p-5 text-sm text-(--wf-color-muted)">
      {t('inbox.noDocuments')}
    </p>}
    <ul className="m-0 grid list-none gap-2 p-0">{items.map(item => <DocumentRow key={item.id} item={item} canRevoke={revocationAvailable}
      {...(canRegenerate && { onRegenerate: () => generatePdf(item.id) })} generationBusy={create.busy || pendingId !== undefined}
      onRevoked={() => setCursors(current => [...current])} />)}</ul>
    {(cursors.length > 1 || nextCursor) && <nav aria-label={t('inbox.documents')} className="flex justify-end gap-2">
      <Button variant="secondary" disabled={cursors.length < 2} onClick={() => { reload(); setCursors(value => value.slice(0, -1)) }}>{t('inbox.previous')}</Button>
      <Button variant="secondary" disabled={!nextCursor} onClick={() => {
        if (nextCursor) { reload(); setCursors(value => [...value, nextCursor]) }
      }}>{t('inbox.next')}</Button>
    </nav>}
  </div>
}

function DocumentRow({ item, canRevoke, onRevoked, onRegenerate, generationBusy }: {
  readonly item: ResponseDocument; readonly canRevoke: boolean; readonly onRevoked: () => void
  readonly onRegenerate?: () => void; readonly generationBusy: boolean
}) {
  const { t, locale } = useMessages()
  const tenantId = useActiveTenantId()
  const download = useAction()
  const row = useRef<HTMLLIElement>(null)
  const [revoked, setRevoked] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const isRevoked = revoked || item.revokedAt !== null
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.createdAt))
  function downloadPdf() {
    void download.run(() => downloadPrivateContent(`/api/v1/documents/${encodeURIComponent(item.id)}/content`, tenantId))
  }
  return <li ref={row} tabIndex={-1} className="grid min-w-0 gap-2 rounded-xl border border-(--wf-color-border) p-3">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--wf-color-primary)/8 text-(--wf-color-primary)" aria-hidden="true"><FileIcon width={18} height={18} /></span>
        <div className="grid min-w-0 gap-0.5">
          <strong className="text-sm wrap-anywhere">{item.templateName}</strong>
          <span className="text-xs text-(--wf-color-muted)"><time dateTime={item.createdAt}>{date}</time> · {t('forms.versionNumber', { version: item.templateVersion })}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {item.downloadable && !isRevoked
          ? <>
            <Dialog.Root open={previewOpen} onOpenChange={setPreviewOpen}>
              <Dialog.Trigger asChild><Button variant="ghost">{t('inbox.previewPdf')}</Button></Dialog.Trigger>
              {previewOpen && <DocumentPreview id={item.id} download={downloadPdf} downloading={download.busy} downloadError={download.error} />}
            </Dialog.Root>
            <Button variant="secondary" disabled={download.busy} onClick={downloadPdf}>{t('inbox.downloadPdf')}</Button>
          </>
          : <Badge>{t(isRevoked ? 'inbox.documentRevoked' : 'inbox.documentUnavailable')}</Badge>}
        {onRegenerate && <Button variant="ghost" disabled={generationBusy} onClick={onRegenerate}>{t('inbox.regeneratePdf')}</Button>}
        {canRevoke && !isRevoked && <RevokeDocumentButton id={item.id} onRestoreFocus={() => row.current?.focus()} onRevoked={() => {
          setRevoked(true)
          onRevoked()
        }} />}
      </div>
    </div>
    <RequestError error={download.error} />
  </li>
}

function DocumentPreview({ id, download, downloading, downloadError }: {
  readonly id: string; readonly download: () => void; readonly downloading: boolean; readonly downloadError: unknown
}) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.responseDocumentPreview(id, signal), [client, id])
  const [preview, retry] = useResource(load)
  const [page, setPage] = useState(0)
  const pages = preview.kind === 'ready' ? preview.value.pages : undefined
  const image = pages?.[page]
  const blob = useMemo(() => image ? new Blob([Uint8Array.from(atob(image.png), value => value.charCodeAt(0))], { type: 'image/png' }) : undefined,
    [image])
  return <Dialog.Content portalContainer={document.body} aria-describedby={undefined}
    className="grid max-h-[92dvh] w-[calc(100%-1rem)] max-w-4xl grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden sm:w-[calc(100%-2rem)]">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <Dialog.Title>{t('inbox.documentPreview')}</Dialog.Title>
      {pages && <nav aria-label={t('inbox.documentPreview')} className="flex items-center gap-2">
        <Button variant="secondary" aria-label={t('inbox.documentPreviousPage')} disabled={page === 0} onClick={() => setPage(current => current - 1)}>‹</Button>
        <span aria-live="polite" className="min-w-12 text-center text-sm tabular-nums">{page + 1} / {pages.length}</span>
        <Button variant="secondary" aria-label={t('inbox.documentNextPage')} disabled={page >= pages.length - 1} onClick={() => setPage(current => current + 1)}>›</Button>
      </nav>}
    </header>
    <div className="min-h-36 overflow-auto rounded-xl bg-slate-100 p-3 dark:bg-slate-950 sm:p-5">
      {preview.kind === 'loading' && <Skeleton aria-label={t('app.loading')} className="mx-auto aspect-[210/297] w-full max-w-sm rounded-sm" />}
      {preview.kind === 'error' && <div className="grid justify-items-start gap-2">
        <RequestError error={preview.error} /><Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
      </div>}
      {image && blob && <LocalImagePreview blob={blob} label={t('inbox.documentPage', { number: image.page })}
        className="mx-auto block h-auto max-w-full rounded-sm bg-white shadow-sm" />}
    </div>
    <footer className="flex flex-wrap justify-end gap-2">
      <RequestError error={downloadError} />
      <Button variant="secondary" disabled={downloading} onClick={download}>{t('inbox.downloadPdf')}</Button>
      <Dialog.Close asChild><Button variant="ghost">{t('inbox.close')}</Button></Dialog.Close>
    </footer>
  </Dialog.Content>
}

const reasons = ['incorrect', 'superseded', 'duplicate', 'other'] as const satisfies readonly DocumentRevocationInput['reason'][]

function RevokeDocumentButton({ id, onRevoked, onRestoreFocus }: { readonly id: string; readonly onRevoked: () => void; readonly onRestoreFocus: () => void }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button variant="ghost">{t('inbox.revokeDocument')}</Button></AlertDialog.Trigger>
    {open && <RevokeDocumentConfirmation id={id} onRestoreFocus={onRestoreFocus} onRevoked={() => { setOpen(false); onRevoked() }} />}
  </AlertDialog.Root>
}

function RevokeDocumentConfirmation({ id, onRevoked, onRestoreFocus }: { readonly id: string; readonly onRevoked: () => void; readonly onRestoreFocus: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const action = useAction()
  const [reason, setReason] = useState<DocumentRevocationInput['reason']>()
  return <AlertDialog.Content portalContainer={document.body} className="grid gap-4" aria-busy={action.busy}
    onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}
    onCloseAutoFocus={event => { event.preventDefault(); onRestoreFocus() }}>
    <header className="grid gap-2">
      <AlertDialog.Title>{t('inbox.revokeDocumentTitle')}</AlertDialog.Title>
      <AlertDialog.Description>{t('inbox.revokeDocumentDescription')}</AlertDialog.Description>
    </header>
    <RadioGroup aria-label={t('inbox.documentRevocationReason')} value={reason ?? ''} disabled={action.busy}
      options={reasons.map(value => ({ value, label: t(`inbox.documentReason.${value}`) }))}
      onValueChange={value => setReason(reasons.find(option => option === value))} />
    <RequestError error={action.error} />
    <footer className="flex flex-wrap justify-end gap-2">
      <AlertDialog.Cancel asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
      <AlertDialog.Action asChild><Button variant="danger" disabled={!reason || action.busy} onClick={event => {
        event.preventDefault()
        if (reason) void action.run(async () => { await client.revokeResponseDocument(id, { reason }); onRevoked() })
      }}>{t('inbox.revokeDocument')}</Button></AlertDialog.Action>
    </footer>
  </AlertDialog.Content>
}
