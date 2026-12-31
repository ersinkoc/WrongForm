import { WrongformApiError } from '@wrongform/sdk'
import type { Revision, TenantSmtpPatch, TenantSmtpSettings } from '@wrongform/sdk'
import { Badge, Button, Card, Field, Input, MailIcon, RadioGroup } from '@wrongform/ui'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { PageHeading } from '../../page-heading.js'

type Mode = TenantSmtpSettings['mode']
const modeLabel = { platform: 'notifications.platform', tenant: 'notifications.tenant' } as const
const errorCode = (error: unknown) => error instanceof WrongformApiError ? error.code : undefined

function draftFrom(settings: TenantSmtpSettings) {
  return { mode: settings.mode, relay: settings.relay ?? '', from: settings.from ?? '', username: settings.username ?? '', password: '' }
}

function parseRelay(value: string) {
  const url = URL.parse(value)
  if (!url || (url.protocol !== 'smtp:' && url.protocol !== 'smtps:') || !url.hostname ||
    url.username || url.password || (url.pathname !== '' && url.pathname !== '/') || /[?#]/u.test(url.href)) return
  const port = url.port || (url.protocol === 'smtps:' ? '465' : '587')
  return { secure: url.protocol === 'smtps:', key: `${url.protocol}//${url.hostname.toLowerCase()}:${port}` }
}

function SmtpSettings({ initial }: { readonly initial: Revision<TenantSmtpSettings> }) {
  const { t } = useMessages()
  const client = useApi()
  const [record, setRecord] = useState(initial)
  const [draft, setDraft] = useState(() => draftFrom(initial.value))
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState(false)
  const { busy, error, run } = useAction()
  const { mode, password } = draft
  const relay = draft.relay.trim()
  const from = draft.from.trim()
  const username = draft.username.trim()
  const stored = draftFrom(record.value)
  const endpoint = parseRelay(relay)
  const credentialRetained = record.value.hasPassword && username === stored.username && endpoint?.key === parseRelay(stored.relay)?.key
  const tenantMode = mode === 'tenant'
  const dirty = mode !== stored.mode || tenantMode && (relay !== stored.relay || from !== stored.from ||
    username !== stored.username || password.length > 0)
  const canSave = !busy && !conflict && dirty && (!tenantMode || (Boolean(endpoint && from) &&
    (!username || (endpoint?.secure && (password.length > 0 || credentialRetained)))))
  const failure = errorCode(error)

  function change(input: Partial<typeof draft>) {
    setDraft(current => ({ ...current, ...input }))
    setSaved(false)
  }

  function load(updated: Revision<TenantSmtpSettings>) {
    setRecord(updated)
    setDraft(draftFrom(updated.value))
    setConflict(false)
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave) return
    const input: TenantSmtpPatch = tenantMode ? {
      mode, relay, from, ...(username && { username, ...(password && { password }) }),
    } : { mode: 'platform' }
    void run(async () => {
      try {
        load(await client.updateTenantSmtpSettings(input, record.etag))
        setSaved(true)
      } catch (reason) {
        if (errorCode(reason) === 'conflict.stale') setConflict(true)
        throw reason
      }
    })
  }

  return <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.75fr)_minmax(16rem,1fr)]">
    <Card className="grid min-w-0 gap-4">
      <form className="grid min-w-0 gap-4" aria-busy={busy} onSubmit={save}>
        <fieldset disabled={busy} className="m-0 grid min-w-0 gap-4 border-0 p-0">
          <RadioGroup aria-label={t('notifications.mode')} value={mode} disabled={busy} orientation="horizontal" className="gap-x-6!"
            onValueChange={value => { change({ mode: value as Mode, password: '' }) }}
            options={[{ value: 'platform', label: t(modeLabel.platform) }, { value: 'tenant', label: t(modeLabel.tenant) }]} />
          {tenantMode && <div className="grid min-w-0 gap-3">
            <Field label={t('notifications.relay')} required description={t('notifications.approvedRelay')}
              error={relay && !endpoint ? t('notifications.invalidRelay') : undefined}>
              {control => <Input {...control} inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={2048}
                placeholder="smtps://mail.example.com:465" value={draft.relay} onChange={event => { change({ relay: event.currentTarget.value }) }} />}
            </Field>
            <Field label={t('notifications.sender')} required>{control => <Input {...control} maxLength={320}
              placeholder="forms@example.com" value={draft.from} onChange={event => { change({ from: event.currentTarget.value }) }} />}</Field>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <Field label={t('notifications.username')} description={t('notifications.usernameHelp')}
                error={username && endpoint && !endpoint.secure ? t('notifications.secureRelay') : undefined}>
                {control => <Input {...control} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254}
                  value={draft.username} onChange={event => {
                    const value = event.currentTarget.value
                    change({ username: value, ...(!value.trim() && { password: '' }) })
                  }} />}
              </Field>
              {username && <Field label={t('notifications.password')} required={!credentialRetained}
                description={t(credentialRetained ? 'notifications.passwordStored' : 'notifications.passwordRequired')}>
                {control => <Input {...control} type="password" autoComplete="new-password" maxLength={2048}
                  value={password} onChange={event => { change({ password: event.currentTarget.value }) }} />}
              </Field>}
            </div>
          </div>}
        </fieldset>
        {conflict && <div className="grid justify-items-start gap-2">
          <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('notifications.stale')}</p>
          <Button variant="secondary" disabled={busy} onClick={() => void run(async () => { load(await client.tenantSmtpSettings()) })}>
            {t('settings.reload')}
          </Button>
        </div>}
        {failure === 'validation.notification_relay' ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('notifications.relayRejected')}</p>
          : failure === 'validation.notification_password' ? <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('notifications.passwordRequired')}</p>
            : failure !== 'conflict.stale' && <RequestError error={error} />}
        {saved && <p role="status" className="m-0 text-sm text-(--wf-color-success)">{t('notifications.saved')}</p>}
        <Button type="submit" className="justify-self-start" disabled={!canSave}>{t('settings.save')}</Button>
      </form>
    </Card>
    <Card className="grid min-w-0 gap-3">
      <div className="flex items-center gap-2">
        <MailIcon width={20} height={20} />
        <h2 className="m-0 text-lg font-semibold">{t('notifications.active')}</h2>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge>{t(modeLabel[record.value.mode])}</Badge>
        {record.value.mode === 'tenant' && <span className="min-w-0 break-all text-sm">{record.value.from}</span>}
      </div>
      <p className="m-0 text-sm text-(--wf-color-muted)">{t('notifications.scope')}</p>
    </Card>
  </div>
}

export default function Notifications() {
  const { t } = useMessages()
  const client = useApi()
  const [settings, retry] = useResource(client.tenantSmtpSettings)
  return <>
    <PageHeading>{t('navigation.notifications')}</PageHeading>
    {settings.kind === 'loading' && <p role="status">{t('app.loading')}</p>}
    {settings.kind === 'error' && <div className="grid justify-items-start gap-2">
      {errorCode(settings.error) === 'plugin.not_found' ? <p role="alert">{t('notifications.unavailable')}</p> : <RequestError error={settings.error} />}
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
    </div>}
    {settings.kind === 'ready' && <SmtpSettings initial={settings.value} />}
  </>
}
