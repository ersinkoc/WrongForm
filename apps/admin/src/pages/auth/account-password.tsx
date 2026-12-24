import { WrongformApiError } from '@wrongform/sdk'
import { Button, Checkbox, Dialog, Field, Input } from '@wrongform/ui'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { accountSecurityPath, loginPath } from '../../router.js'
import { maximumLocalPasswordLength } from './password-length.js'

export function AccountPassword({ onOtherSessionsEnded }: { readonly onOtherSessionsEnded: () => void }) {
  const { t } = useMessages()
  const client = useApi()
  const [status] = useResource(client.accountPassword)
  const [open, setOpen] = useState(false)
  const [changed, setChanged] = useState<'password' | 'sessions' | null>(null)
  const [created, setCreated] = useState(false)
  if (status.kind !== 'ready' || !(status.value.available || status.value.canCreate)) return null
  const creating = !status.value.available && !created
  return <section aria-labelledby="account-password-title" className="grid gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 sm:p-6">
    <h2 id="account-password-title" className="m-0 text-lg font-semibold">{t('auth.localPassword')}</h2>
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><Button variant="secondary" className="justify-self-start">{t(creating ? 'auth.createPassword' : 'auth.changePassword')}</Button></Dialog.Trigger>
      {open && <PasswordDialog creating={creating} minLength={status.value.minLength} done={otherSessionsEnded => {
        setOpen(false)
        if (creating) setCreated(true)
        setChanged(otherSessionsEnded ? 'sessions' : 'password')
        if (otherSessionsEnded) onOtherSessionsEnded()
      }} />}
    </Dialog.Root>
    {creating && <p className="m-0 text-sm text-(--wf-color-muted)">{t('auth.createPasswordHelp')}</p>}
    {changed && <p className="m-0 text-sm" role="status">{t(changed === 'sessions' ? 'auth.passwordChangedAndSessionsEnded' : 'auth.passwordChanged')}</p>}
  </section>
}

function PasswordDialog({ creating, minLength, done }: { readonly creating: boolean; readonly minLength: number; readonly done: (otherSessionsEnded: boolean) => void }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [invalid, setInvalid] = useState<'short' | 'long' | 'mismatch' | null>(null)
  const code = error instanceof WrongformApiError ? error.code : null
  const incorrect = code === 'validation.current_password'
  const needsSignIn = code === 'auth.session_reauthentication_required'
  const tooShort = code === 'validation.password_too_short'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const currentPassword = String(form.get('currentPassword') ?? '')
    const newPassword = String(form.get('newPassword') ?? '')
    const characters = [...newPassword].length
    if (characters < minLength) { setInvalid('short'); return }
    if (characters > maximumLocalPasswordLength) { setInvalid('long'); return }
    if (newPassword !== form.get('confirmation')) { setInvalid('mismatch'); return }
    setInvalid(null)
    const revokeOtherSessions = form.has('revokeOtherSessions')
    void run(async () => {
      const options = revokeOtherSessions ? { revokeOtherSessions } : undefined
      if (creating) await client.createAccountPassword(newPassword, options)
      else await client.changeAccountPassword(currentPassword, newPassword, options)
      done(revokeOtherSessions)
    })
  }

  const signInAgain = () => void run(async () => {
    await client.logout()
    window.location.replace(loginPath(accountSecurityPath))
  })

  const lengthError = invalid === 'long' ? t('auth.newPasswordTooLong', { maxLength: maximumLocalPasswordLength })
    : (invalid === 'short' || tooShort) && t('auth.newPasswordTooShort')

  return <Dialog.Content className="grid gap-4" onPointerDownOutside={event => event.preventDefault()}
    onEscapeKeyDown={event => { if (busy) event.preventDefault() }}>
    <Dialog.Title>{t(creating ? 'auth.createPassword' : 'auth.changePassword')}</Dialog.Title>
    <Dialog.Description>{t(creating ? 'auth.createPasswordHelp' : 'auth.changePasswordHelp')}</Dialog.Description>
    <form className="grid gap-4" onSubmit={submit} aria-busy={busy}>
      <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" disabled={busy}>
        {!creating && <Field label={t('auth.currentPassword')} required error={incorrect && t('auth.currentPasswordIncorrect')}>{control =>
          <Input {...control} name="currentPassword" type="password" autoComplete="current-password" />}
        </Field>}
        <Field label={t('auth.newPassword')} required description={t('auth.newPasswordMinimum', { minLength })}
          error={lengthError}>{control =>
          <Input {...control} name="newPassword" type="password" autoComplete="new-password" />}
        </Field>
        <Field label={t('auth.confirmNewPassword')} required error={invalid === 'mismatch' && t('auth.newPasswordMismatch')}>{control =>
          <Input {...control} name="confirmation" type="password" autoComplete="new-password" />}
        </Field>
        <Field label={t('auth.revokeOtherSessions')} className="grid-cols-[auto_1fr] items-center gap-x-3 [&>label]:col-start-2 [&>label]:row-start-1">
          {control => <Checkbox {...control} name="revokeOtherSessions" className="col-start-1 row-start-1" />}
        </Field>
      </fieldset>
      {code === 'validation.password_policy_unavailable' && <p role="alert" className="m-0 text-sm">{t('auth.passwordPolicyUnavailable')}</p>}
      {needsSignIn && <p role="alert" className="m-0 text-sm">{t('sessions.signInAgainHelp')}</p>}
      {!incorrect && !tooShort && !needsSignIn && code !== 'validation.password_policy_unavailable' && <RequestError error={error} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></Dialog.Close>
        {needsSignIn ? <Button disabled={busy} onClick={signInAgain}>{t('sessions.signInAgain')}</Button>
          : <Button type="submit" disabled={busy}>{t('auth.savePassword')}</Button>}
      </div>
    </form>
  </Dialog.Content>
}
