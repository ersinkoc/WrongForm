import { WrongformApiError } from '@wrongform/sdk'
import { Button, Field, Input } from '@wrongform/ui'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { loginPath } from '../../router.js'
import styles from '../../app.module.css'
import { PageHeading } from '../../page-heading.js'
import { maximumLocalPasswordLength, minimumLocalPasswordLength } from '../auth/password-length.js'

const composeKeyCommand = 'docker compose -f deploy/docker-compose.yml exec -T app cat /var/lib/wrongform/setup-key'

export default function Setup({ destination, publicUrl, smtpSetupAvailable }: {
  readonly destination: string
  readonly publicUrl: string
  readonly smtpSetupAvailable: boolean
}) {
  const client = useApi()
  const { t } = useMessages()
  const { busy, error, run } = useAction()
  const tooLong = error instanceof WrongformApiError && error.code === 'validation.password_too_long'

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const password = String(form.get('password') ?? '')
      const length = [...password].length
      if (length < minimumLocalPasswordLength) throw new WrongformApiError(422, 'validation.setup_password_too_short')
      if (length > maximumLocalPasswordLength) throw new WrongformApiError(422, 'validation.password_too_long')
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
      <details className="min-w-0 rounded-lg border border-(--wf-color-border) px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium">{t('setup.composeKey')}</summary>
        <p className="mb-2 mt-3">{t('setup.composeKeyHelp')}</p>
        <code className="block select-all rounded-md bg-(--wf-color-background) p-2 [overflow-wrap:anywhere]">{composeKeyCommand}</code>
      </details>
      <Field label={t('setup.publicUrl')} description={t('setup.publicUrlHelp')} required>{control =>
        <Input {...control} name="publicUrl" type="url" defaultValue={publicUrl} maxLength={2_048} />}</Field>
      <Field label={t('setup.name')} required>{control => <Input {...control} name="name" autoComplete="name" maxLength={160} />}</Field>
      <Field label={t('auth.email')} required>{control =>
        <Input {...control} name="email" type="email" autoComplete="username" maxLength={254} />}</Field>
      <Field label={t('auth.password')} description={t('auth.newPasswordMinimum', { minLength: minimumLocalPasswordLength })}
        error={tooLong && t('auth.newPasswordTooLong', { maxLength: maximumLocalPasswordLength })} required>{control =>
        <Input {...control} name="password" type="password" autoComplete="new-password" />}</Field>
      <Field label={t('setup.confirmPassword')} required>{control =>
        <Input {...control} name="confirmation" type="password" autoComplete="new-password" />}</Field>
      {smtpSetupAvailable && <details className="min-w-0 rounded-lg border border-(--wf-color-border) px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium">{t('setup.smtp')}</summary>
        <fieldset aria-label={t('setup.smtp')} className={`${styles.form} m-0 mt-3 min-w-0 border-0 p-0`}>
          <Field label={t('setup.smtpUrl')}>{control =>
            <Input {...control} name="smtpUrl" type="password" autoComplete="off" placeholder="smtps://smtp.example.test" />}</Field>
          <Field label={t('setup.smtpFrom')}>{control => <Input {...control} name="smtpFrom" />}</Field>
        </fieldset>
      </details>}
      {!tooLong && <RequestError error={error} />}
      <Button type="submit" disabled={busy}>{t('setup.create')}</Button>
    </form>
  </>
}
