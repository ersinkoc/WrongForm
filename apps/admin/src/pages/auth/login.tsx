import { Button, Field, Input } from '@wrongform/ui'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { afterLogin, Link, loginPath, navigate } from '../../router.js'
import styles from '../../app.module.css'
import { TotpChallenge } from './totp.js'

export default function Login({ url }: { readonly url: URL }) {
  const { t } = useMessages()
  const client = useApi()
  const { busy, error, run } = useAction()
  const [sent, setSent] = useState(false)
  const challenge = url.searchParams.get('challengeId')
  const magic = url.searchParams.get('mode') === 'magic'
  const destination = afterLogin(url)
  if (challenge && /^ses_[0-9A-HJKMNP-TV-Z]{26}$/u.test(challenge)) {
    return <TotpChallenge challengeId={challenge} destination={destination} />
  }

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
    <h1>{t(magic ? 'auth.requestLink' : 'auth.signIn')}</h1>
    <form className={styles.form} onSubmit={submit} aria-busy={busy}>
      <Field label={t('auth.email')} required>{control => <Input {...control} name="email" type="email" autoComplete="username" maxLength={254} />}</Field>
      {!magic && <Field label={t('auth.password')} required>{control => <Input {...control} name="password" type="password" autoComplete="current-password" />}</Field>}
      <RequestError error={error} />
      {magic && sent && <p role="status" className={styles.success}>{t('auth.linkSent')}</p>}
      <Button type="submit" disabled={busy}>{t(magic ? 'auth.sendLink' : 'auth.signIn')}</Button>
    </form>
    <Link className={styles.secondaryLink} href={loginPath(destination, magic ? {} : { mode: 'magic' })}>
      {t(magic ? 'auth.signIn' : 'auth.useLink')}
    </Link>
  </>
}
