import { createRespondentClient, WrongformApiError } from '@wrongform/sdk'
import type { WorkflowTrackingResponse } from '@wrongform/sdk'
import { Badge, Button, Card, Skeleton } from '@wrongform/ui'
import { FileIcon } from '@wrongform/ui/icons'
import { useEffect, useState } from 'react'

const messages = {
  en: { title: 'Track response', number: 'Response number', status: 'Current status', submitted: 'Submitted on',
    correction: 'Changes requested', correctionEmail: 'Open the correction link sent to your verified email address.',
    steps: 'Progress', completed: 'Completed', active: 'In progress', waiting: 'Waiting', loading: 'Loading response status…', missing: 'This tracking link is unavailable.', failed: 'The current status could not be loaded.', refresh: 'Refresh status' },
  tr: { title: 'Yanıtı takip et', number: 'Yanıt numarası', status: 'Güncel durum', submitted: 'Gönderim tarihi',
    correction: 'Düzeltme istendi', correctionEmail: 'Doğrulanmış e-posta adresinize gönderilen düzeltme bağlantısını açın.',
    steps: 'İlerleme', completed: 'Tamamlandı', active: 'İşleniyor', waiting: 'Bekliyor', loading: 'Yanıt durumu yükleniyor…', missing: 'Bu takip bağlantısı kullanılamıyor.', failed: 'Güncel durum yüklenemedi.', refresh: 'Durumu yenile' },
} as const

type Result = { readonly kind: 'loading' | 'missing' | 'error' } | { readonly kind: 'ready'; readonly data: WorkflowTrackingResponse }

export function TrackingPage({ token, language }: { readonly token: string; readonly language: keyof typeof messages }) {
  const copy = messages[language]
  const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' })
  const label = (name: Readonly<Record<string, string>>) => name[language] ?? name.en ?? Object.values(name)[0]
  const [result, setResult] = useState<Result>({ kind: 'loading' })
  const [revision, advance] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void createRespondentClient().tracking(token, controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ kind: 'ready', data })
    }, (error: unknown) => {
      if (!controller.signal.aborted) setResult({ kind: error instanceof WrongformApiError && error.status === 404 ? 'missing' : 'error' })
    })
    return () => controller.abort()
  }, [token, revision])

  return <main className="mx-auto grid min-h-dvh max-w-[42rem] content-start gap-5 px-4 py-10 sm:px-8 sm:py-18">
    <header className="flex items-center gap-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-(--wf-color-primary) text-(--wf-color-primary-contrast)">
        <FileIcon width={22} height={22} />
      </span>
      <h1 className="m-0 text-2xl font-semibold tracking-tight sm:text-3xl">{copy.title}</h1>
    </header>
    <Card className="grid gap-5">
      {result.kind === 'loading' && <div role="status" aria-label={copy.loading}><Skeleton className="h-28 rounded-xl" /></div>}
      {result.kind === 'missing' && <p className="m-0" role="status">{copy.missing}</p>}
      {result.kind === 'error' && <p className="m-0" role="alert">{copy.failed}</p>}
      {result.kind === 'ready' && <dl className="m-0 grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1">
          <dt className="text-sm text-(--wf-color-muted)">{copy.number}</dt>
          <dd className="m-0 text-2xl font-semibold tabular-nums">{new Intl.NumberFormat(language).format(result.data.number)}</dd>
        </div>
        <div className="grid gap-1">
          <dt className="text-sm text-(--wf-color-muted)">{copy.status}</dt>
          <dd className="m-0"><Badge>{label(result.data.status)}</Badge></dd>
        </div>
        <div className="grid gap-1 sm:col-span-2">
          <dt className="text-sm text-(--wf-color-muted)">{copy.submitted}</dt>
          <dd className="m-0 font-medium"><time dateTime={result.data.submittedAt}>
            {date.format(new Date(result.data.submittedAt))}
          </time></dd>
        </div>
      </dl>}
      {result.kind === 'ready' && result.data.correctionPending && <section aria-label={copy.correction}
        className="grid gap-1 rounded-xl border border-(--wf-color-border) bg-(--wf-color-background) p-4">
        <h2 className="m-0 text-base font-semibold">{copy.correction}</h2>
        <p className="m-0 text-sm text-(--wf-color-muted)">{copy.correctionEmail}</p>
      </section>}
      {result.kind === 'ready' && !!result.data.steps?.length && <section aria-label={copy.steps} className="grid gap-1 border-t border-(--wf-color-border) pt-4">
        <h2 className="m-0 text-lg font-semibold">{copy.steps}</h2>
        <ol className="m-0 list-none divide-y divide-(--wf-color-border) p-0">
          {result.data.steps.map((step, index) => <li key={`${step.at}/${index}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="grid gap-0.5">
              <span className="font-medium">{label(step.name)}</span>
              <time className="text-xs text-(--wf-color-muted)" dateTime={step.at}>{date.format(new Date(step.at))}</time>
            </div>
            <Badge>{copy[step.status]}</Badge>
          </li>)}
        </ol>
      </section>}
      {result.kind !== 'loading' && <Button variant="secondary" className="justify-self-start" onClick={() => {
        setResult({ kind: 'loading' })
        advance(current => current + 1)
      }}>{copy.refresh}</Button>}
    </Card>
  </main>
}
