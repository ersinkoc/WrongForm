import { WrongformApiError } from '@wrongform/sdk'
import { AlertDialog, Badge, Button, Skeleton } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { accountSecurityPath, loginPath } from '../../router.js'

function device(agent: string | null) {
  const value = agent ?? ''
  const browser = /Edg(?:A|iOS)?\//u.test(value) ? 'Edge' : /(?:Firefox|FxiOS)\//u.test(value) ? 'Firefox'
    : /(?:Chrome|CriOS|Chromium)\//u.test(value) ? 'Chrome' : /Safari\//u.test(value) ? 'Safari' : null
  const platform = /i(?:Phone|Pad)/u.test(value) ? 'iOS' : /Android/u.test(value) ? 'Android'
    : /Windows/u.test(value) ? 'Windows' : /Macintosh/u.test(value) ? 'macOS' : /Linux/u.test(value) ? 'Linux' : null
  return { browser, platform }
}

export function AccountSessions() {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => collectPages(client.accountSessions, signal), [client])
  const [resource, reload] = useResource(load)
  const [ended, setEnded] = useState(false)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const current = resource.kind === 'ready' ? resource.value.find(session => session.current) : undefined
  const provider = current?.method === 'oidc' || current?.method === 'saml' ? current.method : null
  const providerFailed = new URL(window.location.href).searchParams.get('sessionVerification') === 'failed'
  async function signInAgain() {
    if (provider) {
      const { authorizationUrl } = await client.reauthenticateWorkAccount(provider)
      window.location.assign(authorizationUrl)
      return
    }
    await client.logout()
    window.location.replace(loginPath(accountSecurityPath))
  }
  return <section aria-labelledby="account-sessions-title" className="grid gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="account-sessions-title" className="m-0 text-lg font-semibold">{t('sessions.title')}</h2>
      {current && <EndSessionControl label={t(provider ? 'sessions.endWorkSessions' : 'sessions.endAll')} end={client.revokeAccountSessions}
        description={t(provider ? 'sessions.confirmWorkSessions' : 'sessions.confirmAll')} signInAgain={signInAgain}
        onEnded={() => window.location.replace(loginPath())} />}
    </div>
    {providerFailed && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('sessions.workVerificationFailed')}</p>}
    {resource.kind === 'loading' && <Skeleton className="h-16 rounded-xl" />}
    {resource.kind === 'error' && <div>
      <RequestError error={resource.error} />
      <Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {resource.kind === 'ready' && (resource.value.length ? <ul className="m-0 grid list-none gap-2 p-0">
      {[...resource.value].sort((a, b) => Number(b.current) - Number(a.current)).map(session => {
        const { browser, platform } = device(session.userAgent)
        const label = browser && platform ? t('sessions.device', { browser, platform }) : browser ?? platform ?? t('sessions.unknownBrowser')
        const started = date.format(new Date(session.createdAt))
        return <li key={session.id} className="grid min-w-0 items-center gap-3 rounded-xl border border-(--wf-color-border) px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-center gap-2"><strong>{label}</strong>
              {session.current && <Badge tone="success">{t('sessions.current')}</Badge>}
            </div>
            <p className="m-0 text-sm wrap-anywhere text-(--wf-color-muted)">
              {t('sessions.started', { date: started })}{session.method && ` · ${t(`sessions.method.${session.method}`)}`}
              {session.ip && ` · ${session.ip}`}
            </p>
          </div>
          {!session.current && <EndSessionControl end={() => client.revokeAccountSession(session.id)}
            description={t('sessions.confirm', { device: label, date: started })} signInAgain={signInAgain}
            onEnded={() => { setEnded(true); reload() }} />}
        </li>
      })}
    </ul> : <p className="m-0 text-sm text-(--wf-color-muted)">{t('sessions.empty')}</p>)}
    {ended && <p className="m-0 text-sm" role="status">{t('sessions.closed')}</p>}
  </section>
}

export function EndSessionControl({ end, description, onEnded, label, signInAgain }: {
  readonly end: () => Promise<void>; readonly description: string; readonly onEnded: () => void
  readonly label?: string; readonly signInAgain?: (() => Promise<void>) | undefined
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const actionLabel = label ?? t('sessions.end')
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button variant="secondary" className="justify-self-start">{actionLabel}</Button></AlertDialog.Trigger>
    {open && <EndSessionDialog end={end} done={() => { setOpen(false); onEnded() }} description={description}
      label={actionLabel} signInAgain={signInAgain} />}
  </AlertDialog.Root>
}

function EndSessionDialog({ end, done, description, label, signInAgain }: {
  readonly end: () => Promise<void>; readonly done: () => void; readonly description: string; readonly label: string
  readonly signInAgain: (() => Promise<void>) | undefined
}) {
  const { t } = useMessages()
  const action = useAction()
  const [needsSignIn, setNeedsSignIn] = useState(false)
  async function closeSession() {
    try { await end() }
    catch (error) {
      if (error instanceof WrongformApiError && error.code === 'auth.session_reauthentication_required') {
        setNeedsSignIn(true)
        return
      }
      throw error
    }
    done()
  }
  return <AlertDialog.Content className="grid gap-4" aria-busy={action.busy} onEscapeKeyDown={event => {
    if (action.busy) event.preventDefault()
  }}>
    <AlertDialog.Title>{label}</AlertDialog.Title>
    <AlertDialog.Description>{description}</AlertDialog.Description>
    {needsSignIn && !action.error && <p role="alert" className="m-0">{t('sessions.signInAgainHelp')}</p>}
    <RequestError error={action.error} />
    <div className="flex flex-wrap justify-end gap-2">
      <AlertDialog.Cancel asChild><Button variant="secondary" disabled={action.busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
      {needsSignIn && signInAgain
        ? <Button disabled={action.busy} onClick={() => void action.run(signInAgain)}>{t('sessions.signInAgain')}</Button>
        : <Button variant="danger" disabled={action.busy} onClick={() => void action.run(closeSession)}>{label}</Button>}
    </div>
  </AlertDialog.Content>
}
