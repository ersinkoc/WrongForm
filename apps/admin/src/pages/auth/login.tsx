import { browserSupportsWebAuthn, startAuthentication, WebAuthnError } from '@simplewebauthn/browser'
import type { LoginResult } from '@wrongform/sdk'
import { Button, Field, Input } from '@wrongform/ui'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { accountSecurityPath, afterLogin, homePath, Link, localSignInDestination, loginPath, organizationSignInMode, organizationSlug, platformHomePath, workAccountTenant } from '../../router.js'
import styles from '../../app.module.css'
import { TotpChallenge } from './totp.js'
import { PageHeading } from '../../page-heading.js'
import { OrganizationSignIn, WorkAccountProviders } from './organization-sign-in.js'
import { PasswordRecovery } from './password-recovery.js'

export default function Login({ url, prefilledEmail }: { readonly url: URL; readonly prefilledEmail?: string | undefined }) {
  const challenge = url.searchParams.get('challengeId')
  const destination = afterLogin(url)
  if (url.searchParams.has('recovery')) return <PasswordRecovery url={url} />
  if (challenge && /^ses_[0-9A-HJKMNP-TV-Z]{26}$/u.test(challenge)) {
    return <TotpChallenge challengeId={challenge} destination={destination} />
  }
  const failed = url.searchParams.get('oidcError') === '1' || url.searchParams.get('samlError') === '1'
  const workTenant = workAccountTenant(url)
  if (workTenant) return <WorkAccountEntry key={workTenant} tenant={workTenant} destination={destination} failed={failed} />
  return <SignInForm destination={destination} preferMagic={url.searchParams.get('mode') === 'magic'}
    continuation={organizationSignInMode(url)} prefilledEmail={prefilledEmail}
    tenant={organizationSlug(url.searchParams.get('tenant') ?? '')} ssoError={failed} />
}

function WorkAccountEntry({ tenant, destination, failed }: {
  readonly tenant: string; readonly destination: string; readonly failed: boolean
}) {
  const { t } = useMessages()
  return <>
    <PageHeading>{t('workspaceEntry.workSignIn')}</PageHeading>
    {failed && <p className={styles.error} role="alert">{t('auth.organizationSignInFailed')}</p>}
    <WorkAccountProviders tenant={tenant} destination={destination} />
    <Link className={styles.secondaryLink} href={homePath}>{t('app.backHome')}</Link>
  </>
}

interface SignInFields {
  readonly destination: string; readonly preferMagic: boolean; readonly tenant: string
  readonly continuation: ReturnType<typeof organizationSignInMode>; readonly prefilledEmail: string | undefined
}

function SignInForm({ ssoError, ...fields }: SignInFields & { readonly ssoError: boolean }) {
  const { t } = useMessages()
  const { destination, tenant, continuation } = fields
  const path = new URL(destination, window.location.origin).pathname
  const platform = path === platformHomePath || path.startsWith(platformHomePath + '/')
  return <>
    <LocalSignIn {...fields} platform={platform} />
    {!platform && (window.location.protocol === 'https:' || window.location.hostname === 'localhost') &&
      <OrganizationSignIn key={tenant} destination={destination} tenant={tenant} failed={ssoError} />}
    <div className="grid justify-items-start gap-3 border-t border-(--wf-color-control-border)/55 pt-4 text-sm">
      {continuation === 'verify' && <Link className={styles.secondaryLink} href={accountSecurityPath}>{t('workspaceEntry.accountSecurity')}</Link>}
      <Link className={styles.secondaryLink} href={platform ? loginPath() : loginPath(platformHomePath)}>
        {t(platform ? 'installation.organizationSignIn' : 'installation.platformSignIn')}
      </Link>
    </div>
  </>
}

function LocalSignIn({ destination, preferMagic, tenant, continuation, prefilledEmail, platform }: SignInFields & {
  readonly platform: boolean
}) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [sent, setSent] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const title = t(continuation === 'verify' ? 'workspaceEntry.verifySignIn' : continuation === 'renew' ? 'workspaceEntry.renewSignIn'
    : platform ? 'installation.platformSignIn' : 'installation.organizationSignIn')
  const signInOptions = { ...(tenant && { tenant }), ...(continuation && { [continuation]: '1' }) }
  const [availability, retry] = useResource(client.authProviders)
  if (availability.kind === 'loading') return <>
    <PageHeading>{title}</PageHeading>
    <p role="status">{t('app.loading')}</p>
  </>
  const emailLink = availability.kind === 'ready' && availability.value.providers.includes('magic-link')
  const unavailableEmail = availability.kind === 'ready' && preferMagic && !emailLink &&
    <p role="status">{t('auth.emailLinkUnavailable')}</p>
  if (availability.kind === 'error' || availability.value.providers.length === 0) {
    return <>
      <PageHeading>{title}</PageHeading>
      {unavailableEmail}
      {availability.kind === 'error' ? <RequestError error={availability.error} /> : <p>{t('auth.noProviders')}</p>}
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
    </>
  }
  const password = availability.value.providers.includes('password')
  const passkey = availability.value.providers.includes('passkey') &&
    availability.value.passkeyOrigin === window.location.origin && browserSupportsWebAuthn()
  const magic = emailLink && (preferMagic || !password)

  function redirect(result: LoginResult) {
    const target = localSignInDestination(destination, tenant)
    window.location.replace(result.mfaRequired ? loginPath(target, { challengeId: result.challengeId }) : target)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void run(async () => {
      const email = String(data.get('email') ?? '')
      if (magic) {
        const target = localSignInDestination(destination, tenant)
        const defaultTarget = platform ? platformHomePath : homePath
        await client.requestMagicLink(email, platform ? 'platform' : undefined, target === defaultTarget ? undefined : target)
        setSent(true)
      } else {
        redirect(await client.login(email, String(data.get('password') ?? '')))
      }
    })
  }

  return <>
    <PageHeading>{magic && !continuation ? t(platform ? 'auth.platformEmailSignIn' : 'auth.requestLink') : title}</PageHeading>
    {unavailableEmail}
    {(password || emailLink) && <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <Field label={t('auth.email')} required>{control => <Input {...control} name="email" type="email" defaultValue={continuation ? prefilledEmail : undefined} autoComplete="username" maxLength={254} />}</Field>
      {!magic && <Field label={t('auth.password')} required>{control => <div className={styles.passwordControl}>
        <Input {...control} name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" />
        <Button type="button" variant="secondary" aria-controls={control.id} className="text-sm"
          aria-label={t(showPassword ? 'auth.hidePassword' : 'auth.showPassword')}
          onClick={() => setShowPassword(current => !current)}>{t(showPassword ? 'auth.hidePasswordAction' : 'auth.showPasswordAction')}</Button>
      </div>}</Field>}
      {magic && sent && <p role="status" className={styles.success}>{t('auth.linkSent')}</p>}
      <Button type="submit" disabled={busy}>{t(magic ? 'auth.sendLink' : 'auth.signIn')}</Button>
    </form>}
    {passkey && <Button variant={password || emailLink ? 'secondary' : 'primary'} disabled={busy} onClick={() => void run(async () => {
      const { challenge, options } = await client.beginPasskeySignIn()
      const response = await startAuthentication({ optionsJSON: options })
      redirect(await client.loginWithPasskey({ challenge, response }))
    })}>{t('auth.signInWithPasskey')}</Button>}
    {!password && !emailLink && !passkey && <p>{t('auth.passkeyUnavailable')}</p>}
    {error instanceof WebAuthnError
      ? <p className={styles.error} role="alert">{t('auth.passkeyDeviceError')}</p>
      : <RequestError error={error} />}
    {password && emailLink && <Link className={styles.secondaryLink} href={loginPath(destination, { ...signInOptions, ...(!magic && { mode: 'magic' }) })}>
      {t(magic ? 'auth.signIn' : 'auth.useLink')}
    </Link>}
    {password && (emailLink || passkey) && (window.location.protocol === 'https:' || window.location.hostname === 'localhost') && <Link className={styles.secondaryLink}
      href={loginPath(destination, { ...signInOptions, recovery: 'start' })}>{t('auth.forgotPassword')}</Link>}
  </>
}
