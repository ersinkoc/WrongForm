import { WrongformApiError } from '@wrongform/sdk'
import { AlertDialog, Button } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { RequestError, useAction } from '../../api.js'
import { useMessages } from '../../i18n.js'

export function RemovalButton({ label, title, description, disabled, onRemove, onRemoved, onReload, onRestoreFocus }: {
  readonly label: string
  readonly title: string
  readonly description: string
  readonly disabled?: boolean
  readonly onRemove: () => Promise<void>
  readonly onRemoved: () => void
  readonly onReload: () => void
  readonly onRestoreFocus: () => void
}) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button ref={trigger} variant="ghost" disabled={disabled}>{label}</Button></AlertDialog.Trigger>
    {open && <Confirmation label={label} title={title} description={description} onRemove={onRemove}
      onRemoved={() => { setOpen(false); onRemoved() }} onReload={() => { setOpen(false); onReload() }}
      onRestoreFocus={() => {
        if (trigger.current?.isConnected && !trigger.current.disabled) trigger.current.focus()
        else onRestoreFocus()
      }} />}
  </AlertDialog.Root>
}

function Confirmation({ label, title, description, onRemove, onRemoved, onReload, onRestoreFocus }: {
  readonly label: string
  readonly title: string
  readonly description: string
  readonly onRemove: () => Promise<void>
  readonly onRemoved: () => void
  readonly onReload: () => void
  readonly onRestoreFocus: () => void
}) {
  const { t } = useMessages()
  const { busy, error, run } = useAction()
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  return <AlertDialog.Content portalContainer={document.body} className="grid gap-4" aria-busy={busy}
    onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onCloseAutoFocus={event => { event.preventDefault(); onRestoreFocus() }}>
    <header className="grid min-w-0 gap-2">
      <AlertDialog.Title className="wrap-anywhere">{title}</AlertDialog.Title>
      <AlertDialog.Description>{description}</AlertDialog.Description>
    </header>
    {stale ? <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('inbox.removalStale')}</p> : <RequestError error={error} />}
    <footer className="flex flex-wrap justify-end gap-2">
      <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
      {stale ? <Button onClick={onReload}>{t('inbox.reloadRemoval')}</Button> : <AlertDialog.Action asChild>
        <Button variant="danger" disabled={busy} onClick={event => {
          event.preventDefault()
          void run(async () => { await onRemove(); onRemoved() })
        }}>{label}</Button>
      </AlertDialog.Action>}
    </footer>
  </AlertDialog.Content>
}
