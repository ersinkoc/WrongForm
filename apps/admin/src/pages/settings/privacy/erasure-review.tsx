import { WrongformApiError } from '@wrongform/sdk'
import type { PrivacyRequest } from '@wrongform/sdk'
import { AlertDialog, Button } from '@wrongform/ui'
import { useCallback, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'

export function ErasureReview({ id, approved, onRestoreFocus }: {
  readonly id: string
  readonly approved: (request: PrivacyRequest) => void
  readonly onRestoreFocus: () => void
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button ref={trigger} variant="secondary">{t('privacy.reviewErasure')}</Button></AlertDialog.Trigger>
    {open && <ErasureConfirmation id={id} approved={request => { setOpen(false); approved(request) }} onRestoreFocus={() => {
      if (trigger.current?.isConnected) trigger.current.focus()
      else onRestoreFocus()
    }} />}
  </AlertDialog.Root>
}

function ErasureConfirmation({ id, approved, onRestoreFocus }: {
  readonly id: string
  readonly approved: (request: PrivacyRequest) => void
  readonly onRestoreFocus: () => void
}) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.privacyErasureScope(id, signal), [client, id])
  const [scope, reload] = useResource(load)
  const { busy, error, run } = useAction()
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const current = scope.kind === 'ready' ? scope.value : null

  return <AlertDialog.Content portalContainer={document.body} className="grid min-w-0 gap-4" aria-busy={busy}
    onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onCloseAutoFocus={event => { event.preventDefault(); onRestoreFocus() }}>
    <header className="grid min-w-0 gap-2">
      <AlertDialog.Title>{t('privacy.reviewErasure')}</AlertDialog.Title>
      <AlertDialog.Description>
        {t(current?.value.resume ? 'privacy.erasureResumeDescription' : 'privacy.erasureDescription')}
      </AlertDialog.Description>
    </header>
    {scope.kind === 'loading' && <p className="m-0 text-sm text-(--wf-color-muted)" role="status">{t('app.loading')}</p>}
    {current && <p className="m-0 rounded-lg bg-(--wf-color-background) px-3 py-2 text-sm font-medium">
      {t('privacy.erasureCount', { count: current.value.count })}
    </p>}
    {scope.kind === 'error' && <RequestError error={scope.error} />}
    {stale ? <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('privacy.erasureStale')}</p> : <RequestError error={error} />}
    <footer className="flex flex-wrap justify-end gap-2">
      <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
      {stale || scope.kind === 'error' ? <Button disabled={busy} onClick={() => {
        void run(async () => reload())
      }}>{t('privacy.reloadErasure')}</Button> : <AlertDialog.Action asChild>
        <Button variant="danger" disabled={busy || current === null} onClick={event => {
          event.preventDefault()
          if (current) void run(async () => approved(await client.approvePrivacyErasure(id, current.etag)))
        }}>{t(current?.value.resume ? 'privacy.resumeErasure' : 'privacy.approveErasure')}</Button>
      </AlertDialog.Action>}
    </footer>
  </AlertDialog.Content>
}
