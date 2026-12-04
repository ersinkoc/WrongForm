import type { DocumentRevocationInput, ResponseDocument } from '@wrongform/sdk'
import { AlertDialog, Badge, Button, RadioGroup } from '@wrongform/ui'
import { FileIcon } from '@wrongform/ui/icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function DocumentsTab({ submissionId }: { readonly submissionId: string }) {
  const client = useApi()
  const { t } = useMessages()
  const create = useAction()
  const makeKey = useCreationKey()
  const [submitted, setSubmitted] = useState(0)
  const [job, setJob] = useState<{ id: string; status: 'queued' | 'ready' | 'failed' }>()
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

  function generatePdf() {
    void create.run(async () => {
      setPollError(null)
      setJob(await client.generateResponseDocument(submissionId, makeKey([submissionId, submitted])))
      setSubmitted(value => value + 1)
    })
  }

  if (result.kind === 'loading') return <p role="status" className="text-sm text-(--wf-color-muted)">{t('app.loading')}</p>
  if (result.kind === 'error') return <div className="grid justify-items-start gap-3">
    <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const { items, nextCursor, generationAvailable, revocationAvailable } = result.value
  return <div className="grid min-w-0 gap-4">
    {(generationAvailable || job) && <div className="flex flex-wrap items-center justify-between gap-3">
      {job && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t(job.status === 'queued' ? 'inbox.documentQueued'
        : job.status === 'ready' ? 'inbox.documentReady' : 'inbox.documentFailed')}</p>}
      {generationAvailable && <Button className="ms-auto" disabled={create.busy || pendingId !== undefined} onClick={generatePdf}>{t('inbox.generatePdf')}</Button>}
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
      onRevoked={() => setCursors(current => [...current])} />)}</ul>
    {(cursors.length > 1 || nextCursor) && <nav aria-label={t('inbox.documents')} className="flex justify-end gap-2">
      <Button variant="secondary" disabled={cursors.length < 2} onClick={() => { reload(); setCursors(value => value.slice(0, -1)) }}>{t('inbox.previous')}</Button>
      <Button variant="secondary" disabled={!nextCursor} onClick={() => {
        if (nextCursor) { reload(); setCursors(value => [...value, nextCursor]) }
      }}>{t('inbox.next')}</Button>
    </nav>}
  </div>
}

function DocumentRow({ item, canRevoke, onRevoked }: { readonly item: ResponseDocument; readonly canRevoke: boolean; readonly onRevoked: () => void }) {
  const client = useApi()
  const { t, locale } = useMessages()
  const download = useAction()
  const row = useRef<HTMLLIElement>(null)
  const [revoked, setRevoked] = useState(false)
  const isRevoked = revoked || item.revokedAt !== null
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.createdAt))
  function downloadPdf() {
    void download.run(async () => {
      const { url } = await client.responseDocumentLink(item.id)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = ''
      document.body.append(anchor)
      try { anchor.click() } finally { anchor.remove() }
    })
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
          ? <Button variant="secondary" disabled={download.busy} onClick={downloadPdf}>{t('inbox.downloadPdf')}</Button>
          : <Badge>{t(isRevoked ? 'inbox.documentRevoked' : 'inbox.documentUnavailable')}</Badge>}
        {canRevoke && !isRevoked && <RevokeDocumentButton id={item.id} onRestoreFocus={() => row.current?.focus()} onRevoked={() => {
          setRevoked(true)
          onRevoked()
        }} />}
      </div>
    </div>
    <RequestError error={download.error} />
  </li>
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
