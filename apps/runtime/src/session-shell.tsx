import { createRespondentClient, WrongformApiError } from '@wrongform/sdk'
import type { RespondentLocator } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { use } from 'react'
import { loadPublishedForm, PublishedFields } from './published-form.js'
import type { PublishedForm } from './published-form.js'

type Started = Awaited<ReturnType<ReturnType<typeof createRespondentClient>['start']>>
type RuntimeState = { kind: 'ready'; started: Started; form: PublishedForm } | { kind: 'error'; message: string }

const text = {
  en: {
    loading: 'Opening form…',
    missing: 'Form link not found',
    closed: 'This form is closed',
    changed: 'The form has changed',
    failed: 'The form could not be opened',
    fields: 'The form fields could not be loaded',
    retry: 'Open again',
  },
  tr: {
    loading: 'Form açılıyor…',
    missing: 'Form bağlantısı bulunamadı',
    closed: 'Bu form kapalı',
    changed: 'Form güncellendi',
    failed: 'Form açılamadı',
    fields: 'Form alanları yüklenemedi',
    retry: 'Tekrar aç',
  },
} as const

const messages = () => document.documentElement.lang.toLowerCase().split('-')[0] === 'tr' ? text.tr : text.en

function readLocator(path: string): RespondentLocator | undefined {
  const publicLink = /^\/f\/([a-z0-9-]+)\/([a-z0-9-]+)$/u.exec(path)
  if (publicLink?.[1] && publicLink[2]) return { tenantSlug: publicLink[1], slug: publicLink[2] }
  const token = /^\/l\/([A-Za-z0-9_-]{43})$/u.exec(path)?.[1]
  return token ? { token } : undefined
}

export async function beginForm(location: URL): Promise<RuntimeState> {
  const link = readLocator(location.pathname)
  const copy = messages()
  if (!link) return { kind: 'error', message: copy.missing }
  const version = document.querySelector<HTMLMetaElement>('meta[name="wrongform-version"]')?.content
  const prefill = Object.fromEntries([...location.searchParams].filter(([key, value]) =>
    key !== 'lang' && /^[a-z][a-z0-9_]{0,63}$/u.test(key) && value.length <= 4_096 && !value.includes('\0')))
  try {
    const started = await createRespondentClient().start({ link, locale: document.documentElement.lang, prefill }, version)
    try {
      return { kind: 'ready', started, form: await loadPublishedForm(started.bootstrap) }
    } catch { return { kind: 'error', message: copy.fields } }
  } catch (error) {
    const status = error instanceof WrongformApiError ? error.status : 0
    return { kind: 'error', message: status === 410 ? copy.closed : status === 404 ? copy.missing : status === 409 ? copy.changed : copy.failed }
  }
}

export function OpeningForm() {
  return <main className="mx-auto max-w-2xl p-6"><p role="status">{messages().loading}</p></main>
}

export function SessionShell({ started }: { readonly started: Promise<RuntimeState> }) {
  const result = use(started)
  if (result.kind === 'error') return <main className="mx-auto grid max-w-2xl gap-3 p-6">
    <h1 className="m-0 text-2xl font-semibold">{result.message}</h1>
    <Button className="justify-self-start" onClick={() => window.location.reload()}>{messages().retry}</Button>
  </main>
  return <PublishedFields form={result.form} title={result.started.bootstrap.form.title} />
}
