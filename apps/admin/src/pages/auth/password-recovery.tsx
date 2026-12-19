import { browserSupportsWebAuthn, startAuthentication, WebAuthnError } from '@simplewebauthn/browser'
import { WrongformApiError } from '@wrongform/sdk'
import { Button, Field, Input } from '@wrongform/ui'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import styles from '../../app.module.css'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'
import { afterLogin, Link, loginPath, organizationSignInMode, organizationSlug } from '../../router.js'
import { maximumLocalPasswordLength, minimumLocalPasswordLength } from './password-length.js'

type RecoveryProof = { readonly method: 'email' | 'passkey'; readonly challenge: string; readonly passkey?: object }

function emailProof(fragment: string | null): RecoveryProof | null {
  const challenge = fragment?.slice(1) ?? ''
  return /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u.test(challenge)
    ? { method: 'email', challenge } : null
}

export function PasswordRecovery({ url }: { readonly url: URL }) {
  const incoming = url.searchParams.get('recovery') === 'email' ? url.hash || null : null
  const [binding, setBinding] = useState({ incoming, fragment: incoming })
  if (binding.incoming !== incoming) {
    setBinding({ incoming, fragment: incoming ?? binding.fragment })
  }
  useEffect(() => {
    function discardProof() {
      if (!window.location.hash) setBinding(current => current.fragment === null ? current : { ...current, fragment: null })
    }
    window.addEventListener('popstate', discardProof)
    return () => window.removeEventListener('popstate', discardProof)
  }, [])
  useEffect(() => {
    if (incoming && window.location.hash === incoming) {
      window.history.replaceState(window.history.state, '', url.pathname + url.search)
    }
  }, [incoming, url.pathname, url.search])
  const proof = emailProof(binding.fragment)
  return <PasswordRecoveryForm key={proof?.challenge ?? ''} url={url} initialProof={proof} />
}

function isCurrentRecoveryProof(proof: RecoveryProof) {
  return proof.method !== 'email' || !window.location.hash || window.location.hash === '#' + proof.challenge
}

function PasswordRecoveryForm({ url, initialProof }: { readonly url: URL; readonly initialProof: RecoveryProof | null }) {
  const client = useApi()
  const { t } = useMessages()
  const { busy, error, run } = useAction()
  const [discovery, retryDiscovery] = useResource(client.authProviders)
  const [proof, setProof] = useState(initialProof)
  const [sent, setSent] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [inputError, setInputError] = useState<'short' | 'long' | 'mismatch' | null>(null)
  const destination = afterLogin(url)
  const tenant = organizationSlug(url.searchParams.get('tenant') ?? '')
  const continuation = organizationSignInMode(url)
  const signInOptions = { ...(tenant && { tenant }), ...(continuation && { [continuation]: '1' }) }
  const signIn = loginPath(destination, signInOptions)
  const start = loginPath(destination, { ...signInOptions, recovery: 'start' })
  const supported = browserSupportsWebAuthn()
  const secure = url.protocol === 'https:' || url.hostname === 'localhost'
  const providers = discovery.kind === 'ready' ? discovery.value.providers : []
  const emailAvailable = secure && providers.includes('password') && providers.includes('magic-link')
  const passkeyAvailable = secure && providers.includes('password') && providers.includes('passkey') && supported &&
    discovery.kind === 'ready' && discovery.value.passkeyOrigin === url.origin

  function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const method = 'submitter' in event.nativeEvent && event.nativeEvent.submitter instanceof HTMLButtonElement
      ? event.nativeEvent.submitter.value : 'email'
    const address = String(data.get('email') ?? '')
    void run(async () => {
      if (method === 'passkey') {
        const { challenge, options } = await client.beginPasswordRecoveryPasskey(address)
        const passkey = await startAuthentication({ optionsJSON: options })
        setProof({ method, challenge, passkey })
      } else {
        await client.requestPasswordRecoveryEmail(address)
        setSent(true)
      }
    })
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!proof || !isCurrentRecoveryProof(proof)) return
    const data = new FormData(event.currentTarget)
    const newPassword = String(data.get('password') ?? '')
    const length = [...newPassword].length
    if (length < minimumLocalPasswordLength) { setInputError('short'); return }
    if (length > maximumLocalPasswordLength) { setInputError('long'); return }
    if (newPassword !== data.get('confirm')) { setInputError('mismatch'); return }
    setInputError(null)
    const totp = String(data.get('totp') ?? '').trim()
    void run(async () => {
      await client.completePasswordRecovery({ ...proof, newPassword, ...(totp && { totp }) })
      setProof(null)
      setCompleted(true)
    })
  }

  const invalid = error instanceof WrongformApiError && error.code === 'auth.invalid_credentials'
  const validation = error instanceof WrongformApiError && error.code === 'validation.password_too_short'
  const lengthError = inputError === 'short' ? t('auth.newPasswordMinimum', { minLength: minimumLocalPasswordLength })
    : inputError === 'long' && t('auth.newPasswordTooLong', { maxLength: maximumLocalPasswordLength })
  return <>
    <PageHeading>{t(completed ? 'auth.passwordRecoveryDone' : proof ? 'auth.resetPassword' : 'auth.forgotPassword')}</PageHeading>
    {completed ? <p className={styles.success} role="status">{t('auth.passwordRecoveryDoneHelp')}</p>
      : proof ? <form className={styles.form} onSubmit={submit} aria-busy={busy}>
        <p>{t(proof.method === 'passkey' ? 'auth.passwordRecoveryVerifyPasskeyHelp' : 'auth.passwordRecoveryVerifyHelp')}</p>
        <Field label={t('auth.newPassword')} error={lengthError} required>{control => <Input {...control} name="password" type="password"
          autoComplete="new-password" readOnly={busy} />}</Field>
        <Field label={t('auth.confirmNewPassword')} required error={inputError === 'mismatch' && t('auth.newPasswordMismatch')}>{control =>
          <Input {...control} name="confirm" type="password" autoComplete="new-password" readOnly={busy} />}</Field>
        <Field label={t('auth.passwordRecoveryAuthenticator')}>{control => <Input {...control} name="totp" autoComplete="one-time-code"
          inputMode="numeric" pattern="[0-9]{6}" maxLength={6} readOnly={busy} />}</Field>
        {proof.method === 'email' && supported && <Button type="button" variant="secondary" disabled={busy || Boolean(proof.passkey)}
          onClick={() => void run(async () => {
            if (!isCurrentRecoveryProof(proof)) return
            setInputError(null)
            const { options } = await client.beginPasswordRecoveryEmailMfa(proof.challenge)
            const passkey = await startAuthentication({ optionsJSON: options })
            setProof({ ...proof, passkey })
          })}>{t(proof.passkey ? 'auth.passwordRecoveryPasskeyVerified' : 'auth.passwordRecoveryUsePasskey')}</Button>}
        <Button type="submit" disabled={busy}>{t('auth.resetPassword')}</Button>
      </form>
      : sent ? <p role="status" className={styles.success}>{t('auth.passwordRecoveryEmailSent')}</p>
      : discovery.kind === 'error' ? <>
        <RequestError error={discovery.error} />
        <Button type="button" variant="secondary" onClick={retryDiscovery}>{t('app.retry')}</Button>
      </>
      : (emailAvailable || passkeyAvailable) ? <form className={styles.form} onSubmit={begin} aria-busy={busy}>
        <p>{t('auth.passwordRecoveryStartHelp')}</p>
        <Field label={t('auth.email')} required>{control => <Input {...control} name="email" type="email" maxLength={254}
          autoComplete="username" readOnly={busy} />}</Field>
        {emailAvailable && <Button type="submit" value="email" disabled={busy}>{t('auth.passwordRecoverySendEmail')}</Button>}
        {passkeyAvailable && <Button type="submit" value="passkey" variant={emailAvailable ? 'secondary' : 'primary'}
          disabled={busy}>{t('auth.passwordRecoveryUsePasskey')}</Button>}
      </form> : <p role="status">{t(discovery.kind === 'loading' ? 'app.loading' : 'auth.passwordRecoveryUnavailable')}</p>}
    {!inputError && (invalid ? <p className={styles.error} role="alert">{t('auth.passwordRecoveryInvalid')}</p>
      : validation ? <p className={styles.error} role="alert">{t('auth.newPasswordTooShort')}</p>
      : error instanceof WebAuthnError ? <p className={styles.error} role="alert">{t('auth.passkeyDeviceError')}</p>
      : <RequestError error={error} />)}
    {(!completed && (sent || proof || url.searchParams.get('recovery') === 'email')) && <Link className={styles.secondaryLink}
      href={start}>{t('auth.passwordRecoveryStartAgain')}</Link>}
    <Link className={styles.secondaryLink} href={signIn}>{t('auth.signIn')}</Link>
  </>
}
