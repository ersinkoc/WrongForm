import { WrongformApiError } from '@wrongform/sdk'
import { Button, Field, Input } from '@wrongform/ui'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { loginPath } from '../../router.js'
import styles from '../../app.module.css'
import { PageHeading } from '../../page-heading.js'

export default function Setup({ destination, publicUrl, smtpSetupAvailable }: {
  readonly destination: string
  readonly publicUrl: string
  readonly smtpSetupAvailable: boolean
}) {
  const client = useApi()
  const { t } = useMessages()
  const { busy, error, run } = useAction()
  const minLength = 8

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const password = String(form.get('password') ?? '')
      if ([...password].length < minLength) throw new WrongformApiError(422, 'validation.setup_password_too_short')
      if (password !== form.get('confirmation')) throw new WrongformApiError(422, 'validation.setup_password_mismatch')
      const smtpUrl = String(form.get('smtpUrl') ?? '').trim()
      const smtpFrom = String(form.get('smtpFrom') ?? '').trim()
      if (smtpSetupAvailable && Boolean(smtpUrl) !== Boolean(smtpFrom)) {
        throw new WrongformApiError(422, 'validation.setup_smtp_incomplete')
      }
      try {
        await client.createFirstAdministrator(String(form.get('key') ?? '').trim(), {
          name: String(form.get('name') ?? ''), email: String(form.get('email') ?? ''), password,
          publicUrl: String(form.get('publicUrl') ?? ''),
          ...(smtpSetupAvailable && smtpUrl && smtpFrom && { smtp: { url: smtpUrl, from: smtpFrom } }),
        })
      } catch (failure) {
        if (!(failure instanceof WrongformApiError) || failure.code !== 'conflict.platform_admin_exists') throw failure
      }
      window.location.replace(loginPath(destination))
    })
  }

  return <>
    <PageHeading>{t('setup.title')}</PageHeading>
    <p>{t('setup.intro')}</p>
    <form method="post" className={styles.form} onSubmit={submit} aria-busy={busy}>
      <Field label={t('setup.key')} description={t('setup.keyHelp')} required>{control =>
        <Input {...control} name="key" type="password" autoComplete="off" maxLength={43} />}</Field>
      <Field label={t('setup.publicUrl')} description={t('setup.publicUrlHelp')} required>{control =>
        <Input {...control} name="publicUrl" type="url" defaultValue={publicUrl} maxLength={2_048} />}</Field>
      <Field label={t('setup.name')} required>{control => <Input {...control} name="name" autoComplete="name" maxLength={160} />}</Field>
      <Field label={t('auth.email')} required>{control =>
        <Input {...control} name="email" type="email" autoComplete="username" maxLength={254} />}</Field>
      <Field label={t('auth.password')} description={t('auth.newPasswordMinimum', { minLength })} required>{control =>
        <Input {...control} name="password" type="password" autoComplete="new-password" minLength={minLength} maxLength={1_024} />}</Field>
      <Field label={t('setup.confirmPassword')} required>{control =>
        <Input {...control} name="confirmation" type="password" autoComplete="new-password" maxLength={1_024} />}</Field>
      {smtpSetupAvailable && <fieldset className={styles.form}>
        <legend>{t('setup.smtp')}</legend>
        <Field label={t('setup.smtpUrl')}>{control =>
          <Input {...control} name="smtpUrl" type="password" autoComplete="off" placeholder="smtps://smtp.example.test" />}</Field>
        <Field label={t('setup.smtpFrom')}>{control => <Input {...control} name="smtpFrom" />}</Field>
      </fieldset>}
      <RequestError error={error} />
      <Button type="submit" disabled={busy}>{t('setup.create')}</Button>
    </form>
  </>
}
