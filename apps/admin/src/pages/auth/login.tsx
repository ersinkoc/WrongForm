import { Button, Field, Input } from '@wrongform/ui'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { afterLogin, Link, loginPath, navigate } from '../../router.js'
import styles from '../../app.module.css'
import { TotpChallenge } from './totp.js'
import { PageHeading } from '../../page-heading.js'

export default function Login({ url }: { readonly url: URL }) {
  const challenge = url.searchParams.get('challengeId')
  const destination = afterLogin(url)
  if (challenge && /^ses_[0-9A-HJKMNP-TV-Z]{26}$/u.test(challenge)) {
    return <TotpChallenge challengeId={challenge} destination={destination} />
  }
  return <SignInForm destination={destination} preferMagic={url.searchParams.get('mode') === 'magic'} />
}

function SignInForm({ destination, preferMagic }: { readonly destination: string; readonly preferMagic: boolean }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [sent, setSent] = useState(false)
  const [availability, retry] = useResource(client.authProviders)
  if (availability.kind === 'loading') return <p role="status">{t('app.loading')}</p>
  if (availability.kind === 'error' || availability.value.providers.length === 0) {
    return <>
      <PageHeading>{t('auth.signIn')}</PageHeading>
      {availability.kind === 'error' ? <RequestError error={availability.error} /> : <p>{t('auth.noProviders')}</p>}
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
    </>
  }
  const password = availability.value.providers.includes('password')
  const emailLink = availability.value.providers.includes('magic-link')
  const magic = emailLink && (preferMagic || !password)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    void run(async () => {
      const email = String(data.get('email') ?? '')
      if (magic) {
        await client.requestMagicLink(email)
        setSent(true)
      } else {
        const result = await client.login(email, String(data.get('password') ?? ''))
        if (result.mfaRequired) navigate(loginPath(destination, { challengeId: result.challengeId }), true)
        else window.location.replace(destination)
      }
    })
  }

  return <>
    <PageHeading>{t(magic ? 'auth.requestLink' : 'auth.signIn')}</PageHeading>
    <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <Field label={t('auth.email')} required>{control => <Input {...control} name="email" type="email" autoComplete="username" maxLength={254} />}</Field>
      {!magic && <Field label={t('auth.password')} required>{control => <Input {...control} name="password" type="password" autoComplete="current-password" />}</Field>}
      <RequestError error={error} />
      {magic && sent && <p role="status" className={styles.success}>{t('auth.linkSent')}</p>}
      <Button type="submit" disabled={busy}>{t(magic ? 'auth.sendLink' : 'auth.signIn')}</Button>
    </form>
    {password && emailLink && <Link className={styles.secondaryLink} href={loginPath(destination, magic ? {} : { mode: 'magic' })}>
      {t(magic ? 'auth.signIn' : 'auth.useLink')}
    </Link>}
  </>
}
