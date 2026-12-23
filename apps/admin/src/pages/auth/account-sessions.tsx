import { WrongformApiError } from '@wrongform/sdk'
import { AlertDialog, Badge, Button, Skeleton } from '@wrongform/ui'
import { useCallback, useRef, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { accountSecurityPath, loginPath } from '../../router.js'
import styles from '../../app.module.css'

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
      {current && <EndSessionControl endsCurrentSession label={t(provider ? 'sessions.endWorkSessions' : 'sessions.endAll')} end={client.revokeAccountSessions}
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

export function EndSessionControl({ end, description, onEnded, label, signInAgain, endsCurrentSession = false, disabled = false }: {
  readonly end: () => Promise<void>; readonly description: string; readonly onEnded: () => void
  readonly label?: string; readonly signInAgain?: (() => Promise<void>) | undefined
  readonly endsCurrentSession?: boolean
  readonly disabled?: boolean
}) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  const actionLabel = label ?? t('sessions.end')
  return <AlertDialog.Root open={open} onOpenChange={setOpen}>
    <AlertDialog.Trigger asChild><Button variant="secondary" className="justify-self-start" disabled={disabled}>{actionLabel}</Button></AlertDialog.Trigger>
    {open && <EndSessionDialog end={end} done={() => { if (!endsCurrentSession) setOpen(false); onEnded() }}
      description={description} label={actionLabel} signInAgain={signInAgain} endsCurrentSession={endsCurrentSession} />}
  </AlertDialog.Root>
}

function EndSessionDialog({ end, done, description, label, signInAgain, endsCurrentSession }: {
  readonly end: () => Promise<void>; readonly done: () => void; readonly description: string; readonly label: string
  readonly signInAgain: (() => Promise<void>) | undefined
  readonly endsCurrentSession: boolean
}) {
  const { t } = useMessages()
  const action = useAction()
  const [needsSignIn, setNeedsSignIn] = useState(false)
  const [phase, setPhase] = useState<'confirm' | 'requested' | 'complete'>('confirm')
  const title = useRef<HTMLHeadingElement>(null)
  const blocked = action.busy || phase === 'complete'
  const concealed = phase !== 'confirm'
  async function closeSession() {
    if (endsCurrentSession) {
      title.current?.focus()
      setPhase('requested')
    }
    try { await end() }
    catch (error) {
      if (error instanceof WrongformApiError && error.code === 'auth.session_reauthentication_required') {
        setNeedsSignIn(true)
        return
      }
      throw error
    }
    if (endsCurrentSession) setPhase('complete')
    done()
  }
  return <AlertDialog.Content className={concealed ? `grid gap-4 ${styles.signOutScreen}` : 'grid gap-4'}
    {...endsCurrentSession && { portalContainer: document.body }} onEscapeKeyDown={event => {
    if (blocked) event.preventDefault()
  }}>
    <AlertDialog.Title ref={title} tabIndex={endsCurrentSession ? -1 : undefined}>{label}</AlertDialog.Title>
    <AlertDialog.Description>{description}</AlertDialog.Description>
    {concealed && blocked && <p role="status">{t('navigation.logoutPending')}</p>}
    {needsSignIn && !action.error && <p role="alert" className="m-0">{t('sessions.signInAgainHelp')}</p>}
    <RequestError error={action.error} />
    <div className="flex flex-wrap justify-end gap-2" aria-busy={blocked}>
      <AlertDialog.Cancel asChild><Button variant="secondary" disabled={blocked}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
      {needsSignIn && signInAgain
        ? <Button disabled={blocked} onClick={() => void action.run(signInAgain)}>{t('sessions.signInAgain')}</Button>
        : <Button variant="danger" disabled={blocked} onClick={() => void action.run(closeSession)}>{label}</Button>}
    </div>
  </AlertDialog.Content>
}
