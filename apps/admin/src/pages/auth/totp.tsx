import { browserSupportsWebAuthn, startAuthentication, WebAuthnError } from '@simplewebauthn/browser'
import { WrongformApiError } from '@wrongform/sdk'
import type { TotpEnrollment } from '@wrongform/sdk'
import { Button, createQrMatrix, Field, Input, QrCode } from '@wrongform/ui'
import { useCallback, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { homePath, loginPath } from '../../router.js'
import styles from '../../app.module.css'
import { PageHeading } from '../../page-heading.js'
import { AccountSessions } from './account-sessions.js'
import { AccountPassword } from './account-password.js'
import { PasskeySettings } from './passkeys.js'

function inputCode(event: FormEvent<HTMLFormElement>): string {
  event.preventDefault()
  return String(new FormData(event.currentTarget).get('code') ?? '').trim()
}

function Recovery({ codes, complete }: { readonly codes: readonly string[]; readonly complete: () => void }) {
  const { t } = useMessages()
  return <>
    <PageHeading>{t('auth.recovery')}</PageHeading>
    <p>{t('auth.recoveryHelp', { codes: codes.length })}</p>
    <ul className={styles.codes}>{codes.map(code => <li key={code}><code>{code}</code></li>)}</ul>
    <Button onClick={complete}>{t('app.continue')}</Button>
  </>
}

function SetupForm({ enrollment, onConfirmed }: { readonly enrollment: TotpEnrollment; readonly onConfirmed: (codes: string[]) => void }) {
  const client = useApi()
  const { t } = useMessages()
  const { busy, error, run } = useAction()
  const matrix = useMemo(() => createQrMatrix(enrollment.uri), [enrollment.uri])
  const submit = (event: FormEvent<HTMLFormElement>) => {
    const code = inputCode(event)
    void run(async () => { onConfirmed((await client.confirmTotp(code)).recoveryCodes) })
  }
  return <>
    <PageHeading>{t('auth.setup')}</PageHeading>
    <p>{t(matrix ? 'auth.setupQrHelp' : 'auth.setupHelp')}</p>
    {matrix && <QrCode matrix={matrix} label={t('auth.setupQr')} className={styles.authQr} />}
    <a className={styles.secondaryLink} href={enrollment.uri}>{t('auth.setupAction')}</a>
    <Field label={t('auth.setupKey')}>{control => <Input {...control} value={enrollment.secret} readOnly className={styles.mono} />}</Field>
    <form onSubmit={submit} aria-busy={busy} className={styles.form}>
      <Field label={t('auth.code')} required>{control => <Input {...control} name="code" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" />}</Field>
      <RequestError error={error} />
      <Button type="submit" disabled={busy}>{t('auth.confirm')}</Button>
    </form>
  </>
}

/** The authenticator's card on the account page. */
function TotpSection({ children }: { readonly children: ReactNode }) {
  const { t } = useMessages()
  return <section aria-labelledby="account-totp-title" className="grid gap-3 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 sm:p-6">
    <h2 id="account-totp-title" className="m-0 text-lg font-semibold">{t('auth.totp')}</h2>
    {children}
  </section>
}

function AccountSecurity({ challengeId, destination = homePath }: { readonly challengeId?: string; readonly destination?: string }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [enrollment, setEnrollment] = useState<TotpEnrollment | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const loadPasskey = useCallback((signal: AbortSignal) =>
    challengeId && browserSupportsWebAuthn() ? client.passkeyMfaStatus(challengeId, signal) : Promise.resolve({ available: false }),
  [challengeId, client])
  const [passkey] = useResource(loadPasskey)
  if (codes) return <Recovery codes={codes} complete={() => window.location.replace(destination)} />
  if (enrollment) return <SetupForm enrollment={enrollment} onConfirmed={setCodes} />

  function submit(event: FormEvent<HTMLFormElement>) {
    const code = inputCode(event)
    if (!challengeId) return
    void run(async () => { await client.verifyTotp(challengeId, code); window.location.replace(destination) })
  }

  function switchAccount() {
    void run(async () => {
      try { await client.logout() } catch (failure) {
        if (!(failure instanceof WrongformApiError) || failure.code !== 'auth.unauthenticated') throw failure
      }
      window.location.replace(loginPath(destination))
    })
  }

  const actions = <>
    {error instanceof WebAuthnError ? <p className={styles.error} role="alert">{t('auth.passkeyDeviceError')}</p> : <RequestError error={error} />}
    <div className={styles.actions}>
      {challengeId && passkey.kind === 'ready' && passkey.value.available && <Button variant="secondary" disabled={busy}
        onClick={() => void run(async () => {
          const { challenge, options } = await client.beginPasskeyMfa(challengeId)
          const response = await startAuthentication({ optionsJSON: options })
          await client.verifyPasskeyMfa({ challengeId, challenge, response })
          window.location.replace(destination)
        })}>{t('auth.usePasskeyFactor')}</Button>}
      <Button variant={challengeId ? 'secondary' : 'primary'} disabled={busy}
        onClick={() => void run(async () => { setEnrollment(await client.beginTotp()) })}>{t('auth.setup')}</Button>
      {challengeId && <Button variant="ghost" disabled={busy} onClick={switchAccount}>{t('auth.changeAccount')}</Button>}
    </div>
  </>
  return <>
    <PageHeading>{t(challengeId ? 'auth.verify' : 'navigation.security')}</PageHeading>
    {challengeId && <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <Field label={t('auth.code')} description={t('auth.verifyHelp')} required>{control =>
        <Input {...control} name="code" autoComplete="one-time-code" maxLength={22} />}</Field>
      <Button type="submit" disabled={busy}>{t('auth.verifyAction')}</Button>
    </form>}
    {challengeId ? actions : <TotpSection>
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('auth.totpHelp')}</p>
      {actions}
    </TotpSection>}
  </>
}

export function TotpChallenge({ challengeId, destination }: { readonly challengeId: string; readonly destination: string }) {
  return <AccountSecurity key={challengeId} challengeId={challengeId} destination={destination} />
}

function RemoveTotpForm() {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()

  function submit(event: FormEvent<HTMLFormElement>) {
    const code = inputCode(event)
    void run(async () => {
      await client.removeTotp(code)
      window.location.replace(loginPath())
    })
  }

  return <form className={styles.form} onSubmit={submit} aria-busy={busy}>
    <Field label={t('auth.code')} description={t('auth.totpRemovalHelp')} required>{control =>
      <Input {...control} name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} autoComplete="one-time-code" />}</Field>
    <RequestError error={error} />
    <Button type="submit" variant="danger" disabled={busy}>{t('auth.removeTotp')}</Button>
  </form>
}

export default function TotpSettings() {
  const { t } = useMessages()
  const client = useApi()
  const [status, retry] = useResource(client.totpStatus)
  const [sessionsRevision, setSessionsRevision] = useState(0)
  const refreshSessions = () => setSessionsRevision(revision => revision + 1)
  const canEnroll = status.kind === 'ready' && status.value.available && !status.value.enrolled
  return <>
    {canEnroll ? <AccountSecurity /> : <>
      <PageHeading>{t('navigation.security')}</PageHeading>
      <TotpSection>
        {status.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
        {status.kind === 'error' && <>
          <RequestError error={status.error} />
          <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
        </>}
        {status.kind === 'ready' && <p className="m-0">{t(status.value.enrolled ? 'auth.totpEnrolled' : 'auth.totpUnavailable')}</p>}
        {status.kind === 'ready' && status.value.removable === true && <RemoveTotpForm />}
      </TotpSection>
    </>}
    <AccountPassword onOtherSessionsEnded={refreshSessions} />
    <PasskeySettings />
    <AccountSessions key={sessionsRevision} />
  </>
}
