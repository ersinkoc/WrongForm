import { browserSupportsWebAuthn, startRegistration, WebAuthnError } from '@simplewebauthn/browser'
import { WrongformApiError } from '@wrongform/sdk'
import { AlertDialog, Button, Field, Input, Skeleton } from '@wrongform/ui'
import { useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { loginPath } from '../../router.js'

export function PasskeySettings() {
  const { t, locale } = useMessages()
  const client = useApi()
  const [resource, reload] = useResource(client.listPasskeys)
  const registration = useAction()
  const [label, setLabel] = useState('')
  const [message, setMessage] = useState('')
  const reauthenticate = registration.error instanceof WrongformApiError && registration.error.code === 'auth.passkey_reauthentication_required'
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  async function signInAgain() {
    await client.logout()
    window.location.assign(loginPath('/admin/account/security'))
  }
  return <section aria-labelledby="account-passkeys-title" className="grid gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 sm:p-6">
    <header className="grid gap-1">
      <h2 id="account-passkeys-title" className="m-0 text-lg font-semibold">{t('auth.passkeys')}</h2>
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('auth.passkeyHelp')}</p>
    </header>
    {resource.kind === 'loading' && <Skeleton className="h-16 rounded-xl" />}
    {resource.kind === 'error' && <div>
      <RequestError error={resource.error} />
      <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {resource.kind === 'ready' && <>
      {resource.value.keys.length > 0 && <ul className="m-0 grid list-none gap-2 p-0">
        {resource.value.keys.map(key => <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-(--wf-color-border) px-4 py-3">
          <div className="min-w-0">
            <p className="m-0 font-medium wrap-anywhere">{key.label}</p>
            <p className="m-0 text-sm text-(--wf-color-muted)">{key.lastUsedAt
              ? t('auth.passkeyLastUsed', { date: date.format(new Date(key.lastUsedAt)) })
              : t('auth.passkeyAdded', { date: date.format(new Date(key.createdAt)) })}</p>
          </div>
          {resource.value.origin === window.location.origin && <RevokePasskey label={key.label} revoke={() => client.revokePasskey(key.id)} signInAgain={signInAgain}
            onRevoked={() => { setMessage(t('auth.passkeyRevoked')); reload() }} />}
        </li>)}
      </ul>}
      {resource.value.origin === window.location.origin && browserSupportsWebAuthn()
        ? <form className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]" aria-busy={registration.busy} onSubmit={event => {
          event.preventDefault()
          if (!label.trim()) return
          setMessage('')
          void registration.run(async () => {
            const { challenge, options } = await client.beginPasskeyRegistration()
            const response = await startRegistration({ optionsJSON: options })
            await client.registerPasskey({ challenge, label: label.trim(), response })
            setLabel('')
            setMessage(t('auth.passkeyRegistered'))
            reload()
          })
        }}>
          <Field label={t('auth.passkeyName')} required>{control =>
            <Input {...control} value={label} maxLength={80} onChange={event => setLabel(event.currentTarget.value)} />
          }</Field>
          <Button type="submit" disabled={registration.busy || !label.trim()}>{t('auth.addPasskey')}</Button>
        </form>
        : <p className="m-0 text-sm text-(--wf-color-muted)">{t('auth.passkeyUnavailable')}</p>}
    </>}
    {message && <p className="m-0 text-sm" role="status">{message}</p>}
    {registration.error instanceof WebAuthnError
      ? <p className="m-0 text-sm text-(--wf-color-danger)" role="alert">{t('auth.passkeyDeviceError')}</p>
      : <RequestError error={registration.error} />}
    {reauthenticate && <div>
      <Button variant="secondary" disabled={registration.busy} onClick={() => void registration.run(signInAgain)}>{t('auth.passkeySignInAgain')}</Button>
    </div>}
  </section>
}

function RevokePasskey({ label, revoke, signInAgain, onRevoked }: {
  readonly label: string
  readonly revoke: () => Promise<void>
  readonly signInAgain: () => Promise<void>
  readonly onRevoked: () => void
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const action = useAction()
  const reauthenticate = action.error instanceof WrongformApiError && action.error.code === 'auth.passkey_reauthentication_required'
  return <AlertDialog.Root open={open} onOpenChange={value => { if (!action.busy) setOpen(value) }}>
    <AlertDialog.Trigger asChild><Button variant="ghost">{t('auth.revokePasskey')}</Button></AlertDialog.Trigger>
    {open && <AlertDialog.Content className="grid gap-4" aria-busy={action.busy}
      onEscapeKeyDown={event => { if (action.busy) event.preventDefault() }}>
      <AlertDialog.Title>{t('auth.revokePasskey')}</AlertDialog.Title>
      <AlertDialog.Description>{t('auth.revokePasskeyHelp', { label })}</AlertDialog.Description>
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        <AlertDialog.Cancel asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
        {reauthenticate ? <Button disabled={action.busy} onClick={() => void action.run(signInAgain)}>{t('auth.passkeySignInAgain')}</Button>
          : <Button variant="danger" disabled={action.busy} onClick={() => void action.run(async () => {
            await revoke()
            setOpen(false)
            onRevoked()
          })}>{t('auth.revokePasskey')}</Button>}
      </div>
    </AlertDialog.Content>}
  </AlertDialog.Root>
}
