import { createRespondentClient, localeDirection, WrongformApiError } from '@wrongform/sdk/respondent'
import type { RespondentLocator, StartRespondentInput } from '@wrongform/sdk'
import { Button, DirectionProvider, Select } from '@wrongform/ui'
import { Suspense, use, useLayoutEffect, useRef, useState } from 'react'
import { isCurrentReviewProof } from './link-page.js'
import { applyPublishedLocale, applyVerifiedField, loadPublishedForm, PublishedFields } from './published-form.js'
import type { PublishedForm } from './published-form.js'
import { solveFormProof } from './pow-solver.js'
import { installRuntimeTheme } from './runtime-theme.js'

type Started = Awaited<ReturnType<ReturnType<typeof createRespondentClient>['start']>>
type RuntimeState = { kind: 'ready'; started: Started; form: PublishedForm }
  | { kind: 'error'; message: string; retry?: boolean; resume?: Started }

const text = {
  en: {
    loading: 'Opening form…',
    protectedLoading: 'Opening protected form…',
    protectionFailed: 'The security check could not finish',
    missing: 'Form link not found',
    closed: 'This form is closed',
    changed: 'The form has changed',
    failed: 'The form could not be opened',
    fields: 'The form fields could not be loaded',
    retry: 'Open again',
    resumeTitle: 'Continue your form',
    resumeDetails: 'Open your saved answers on this device.',
    resumeAction: 'Continue form',
    resumeUnavailable: 'This resume link is no longer available.',
    recoveryTitle: 'Get a new link',
    recoveryDetails: 'Request another link to the email address you used to save this draft.',
    recoveryAction: 'Send new link',
    recoverySent: 'If this draft is still available, check your email for a new link.',
    recoveryFailed: 'The request could not be completed. Try again later.',
  },
  tr: {
    loading: 'Form açılıyor…',
    protectedLoading: 'Korumalı form açılıyor…',
    protectionFailed: 'Güvenlik denetimi tamamlanamadı',
    missing: 'Form bağlantısı bulunamadı',
    closed: 'Bu form kapalı',
    changed: 'Form güncellendi',
    failed: 'Form açılamadı',
    fields: 'Form alanları yüklenemedi',
    retry: 'Tekrar aç',
    resumeTitle: 'Formunuza devam edin',
    resumeDetails: 'Kaydettiğiniz yanıtları bu cihazda açın.',
    resumeAction: 'Forma devam et',
    resumeUnavailable: 'Bu devam bağlantısı artık kullanılamıyor.',
    recoveryTitle: 'Yeni bağlantı alın',
    recoveryDetails: 'Taslağı kaydederken kullandığınız e-posta adresine yeni bir bağlantı isteyin.',
    recoveryAction: 'Yeni bağlantı gönder',
    recoverySent: 'Taslak hâlâ erişilebilirse yeni bağlantı için e-postanızı kontrol edin.',
    recoveryFailed: 'İstek tamamlanamadı. Daha sonra tekrar deneyin.',
  },
} as const

const messages = () => document.documentElement.lang.toLowerCase().split('-')[0] === 'tr' ? text.tr : text.en

function readLocator(path: string): RespondentLocator | undefined {
  const publicLink = /^\/f\/([a-z0-9-]+)\/([a-z0-9-]+)$/u.exec(path)
  if (publicLink?.[1] && publicLink[2]) return { tenantSlug: publicLink[1], slug: publicLink[2] }
  const token = /^\/l\/([A-Za-z0-9_-]{43})$/u.exec(path)?.[1]
  return token ? { token } : undefined
}

async function openPublished(started: Started, copy: ReturnType<typeof messages>, resumed = false): Promise<RuntimeState> {
  try {
    return { kind: 'ready', started, form: await loadPublishedForm(started.bootstrap, resumed) }
  } catch { return { kind: 'error', message: copy.fields, ...(resumed && { resume: started }) } }
}

function proofLevel(): 'low' | 'high' | undefined {
  const value = document.querySelector<HTMLMetaElement>('meta[name="wrongform-pow"]')?.content
  return value === 'low' || value === 'high' ? value : undefined
}

async function startProtectedForm(client: ReturnType<typeof createRespondentClient>, input: StartRespondentInput,
  version: string | undefined, level: 'low' | 'high') {
  async function attempt() {
    const challenge = await client.proofChallenge(input.link, version)
    if (challenge.difficulty !== (level === 'low' ? 16 : 20)) throw new WrongformApiError(409, 'conflict.form_version')
    const nonce = await solveFormProof(challenge)
    return client.start({ ...input, pow: { ...challenge, nonce } }, version)
  }
  try { return await attempt() } catch (error) {
    if (error instanceof WrongformApiError && error.code === 'validation.pow_invalid') return attempt()
    throw error
  }
}

export async function beginForm(location: URL): Promise<RuntimeState> {
  const publicPath = document.querySelector<HTMLMetaElement>('meta[name="wrongform-public-path"]')?.content
  const link = readLocator(publicPath ?? location.pathname)
  const copy = messages()
  if (!link) return { kind: 'error', message: copy.missing }
  const version = document.querySelector<HTMLMetaElement>('meta[name="wrongform-version"]')?.content
  const prefill = Object.fromEntries([...location.searchParams].filter(([key, value]) =>
    key !== 'lang' && /^[a-z][a-z0-9_]{0,63}$/u.test(key) && value.length <= 4_096 && !value.includes('\0')))
  const level = proofLevel()
  const client = createRespondentClient()
  const input = { link, locale: document.documentElement.lang, prefill }
  try {
    const started = level ? await startProtectedForm(client, input, version, level) : await client.start(input, version)
    return openPublished(started, copy)
  } catch (error) {
    const status = error instanceof WrongformApiError ? error.status : 0
    const failed = level ? copy.protectionFailed : copy.failed
    return { kind: 'error', message: status === 410 ? copy.closed : status === 404 ? copy.missing : status === 409 ? copy.changed : failed }
  }
}

export function readResumeToken(path: string): string | undefined {
  return /^\/r\/([A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{43})?)$/u.exec(path)?.[1]
}

export async function beginResumeForm(token: string): Promise<RuntimeState> {
  const copy = messages()
  try {
    const started = await createRespondentClient().resume(token)
    window.history.replaceState(null, '', '/r')
    document.title = started.bootstrap.form.title
    return openPublished(started, copy, true)
  } catch (error) {
    const status = error instanceof WrongformApiError ? error.status : 0
    if (status === 401 || status === 410) {
      return { kind: 'error', message: status === 410 ? copy.closed : copy.resumeUnavailable, retry: status === 401 }
    }
    return { kind: 'error', message: copy.failed }
  }
}

export function ResumeForm({ token, mode }: { readonly token: string; readonly mode: 'review' | 'legacy' | 'recover' }) {
  const [started, setStarted] = useState<Promise<RuntimeState>>()
  const [recovery, setRecovery] = useState<'pending' | 'sent' | 'failed'>()
  const copy = messages()
  const recover = mode === 'recover'

  async function sendNewLink() {
    const locator = token.split('.', 1)[0]
    if (!locator) return
    setRecovery('pending')
    try {
      await createRespondentClient().refreshResumeLink(locator)
      setRecovery('sent')
    } catch { setRecovery('failed') }
  }
  if (started) return <Suspense fallback={<OpeningForm />}><SessionShell started={started} /></Suspense>
  return <main className="mx-auto grid min-h-dvh max-w-lg content-center px-4 py-8 sm:px-8">
    <div className="grid gap-4 rounded-2xl border border-(--wf-color-border) bg-(--wf-color-surface) p-5 shadow-sm sm:p-8">
      <h1 className="m-0 text-2xl font-semibold tracking-tight sm:text-3xl">{recover ? copy.recoveryTitle : copy.resumeTitle}</h1>
      <p className="m-0 text-(--wf-color-muted)">{!token ? copy.resumeUnavailable : recover ? copy.recoveryDetails : copy.resumeDetails}</p>
      {token && recover && (recovery === 'sent' ? <p role="status">{copy.recoverySent}</p> : <>
          <Button className="justify-self-start" disabled={recovery === 'pending'} onClick={() => { void sendNewLink() }}>{copy.recoveryAction}</Button>
          {recovery === 'failed' && <p role="alert">{copy.recoveryFailed}</p>}
        </>)}
      {token && mode === 'review' && <form action="/r/continue" method="post" onSubmit={event => {
        if (!isCurrentReviewProof('/r/review', token)) event.preventDefault()
      }}>
        <input type="hidden" name="proof" value={token} />
        <Button type="submit">{copy.resumeAction}</Button>
      </form>}
      {token && mode === 'legacy' && <Button className="justify-self-start" onClick={() => { setStarted(beginResumeForm(token)) }}>
        {copy.resumeAction}
      </Button>}
    </div>
  </main>
}

export function OpeningForm() {
  const copy = messages()
  return <main className="mx-auto max-w-2xl p-6"><p role="status">{proofLevel() ? copy.protectedLoading : copy.loading}</p></main>
}

export function SessionShell({ started }: { readonly started: Promise<RuntimeState> }) {
  const [retry, setRetry] = useState<Promise<RuntimeState>>()
  const result = use(retry ?? started)
  if (result.kind === 'error') {
    const Heading = document.getElementById('wf-runtime-heading') ? 'h2' : 'h1'
    const resume = result.resume
    return <main className="mx-auto grid max-w-2xl gap-3 p-6">
      <Heading className="m-0 text-2xl font-semibold">{result.message}</Heading>
      {result.retry !== false && <Button className="justify-self-start"
        onClick={() => resume ? setRetry(openPublished(resume, messages(), true)) : window.location.reload()}>{messages().retry}</Button>}
    </main>
  }
  return <OpenedRespondent startup={result} />
}

function languageName(locale: string): string {
  try { return new Intl.DisplayNames(locale, { type: 'language' }).of(locale) ?? locale } catch { return locale }
}

function OpenedRespondent({ startup }: { readonly startup: Extract<RuntimeState, { kind: 'ready' }> }) {
  const [form, setForm] = useState(startup.form)
  const [changing, setChanging] = useState(false)
  const [languageError, setLanguageError] = useState(false)
  const pending = useRef(false)
  const { sessionToken, bootstrap } = startup.started
  const direction = localeDirection(form.locale)
  useLayoutEffect(() => installRuntimeTheme(form.bootstrap.theme), [form.bootstrap.theme])
  useLayoutEffect(() => {
    document.documentElement.lang = form.locale
    document.documentElement.dir = direction
  }, [form.locale, direction])

  async function changeLanguage(locale: string) {
    if (pending.current || form.locale === locale) return
    pending.current = true
    setChanging(true)
    setLanguageError(false)
    try {
      const changed = await createRespondentClient().setLocale(bootstrap.session.id, sessionToken, locale)
      if (changed.session.id !== bootstrap.session.id || changed.form.versionId !== bootstrap.form.versionId || changed.session.locale !== locale) {
        throw new Error('The form language response differs from the current session')
      }
      setForm(previous => applyPublishedLocale(previous, changed))
    } catch { setLanguageError(true) } finally {
      pending.current = false
      setChanging(false)
    }
  }

  const locales = form.schema.settings.locales
  const languageControl = locales.length > 1 && <div className="min-w-0 max-w-full sm:max-w-52">
    <Select value={form.locale} options={locales.map(locale => ({ value: locale, label: languageName(locale) }))}
      triggerProps={{ 'aria-label': form.t('language.label'), 'aria-busy': changing, 'aria-disabled': changing,
        className: 'w-fit max-w-full' }} onValueChange={locale => { void changeLanguage(locale) }} />
    {languageError && <p role="alert" className="mt-2 mb-0 text-sm text-(--wf-color-danger)">{form.t('language.failed')}</p>}
  </div>
  return <DirectionProvider dir={direction}>
    <PublishedFields form={form} title={bootstrap.form.title} languageControl={languageControl}
      session={{ id: bootstrap.session.id, token: sessionToken, hasSavedDraft: bootstrap.draft !== undefined }}
      onVerified={proof => { setForm(previous => applyVerifiedField(previous, proof)) }} />
  </DirectionProvider>
}
