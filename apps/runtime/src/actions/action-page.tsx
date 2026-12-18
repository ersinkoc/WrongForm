import { createRespondentClient, WrongformApiError } from '@wrongform/sdk/respondent'
import type { WorkflowActionContext, WorkflowActionInput } from '@wrongform/sdk'
import { Button, Card, Field, Select, Skeleton, Textarea } from '@wrongform/ui'
import { useEffect, useRef, useState } from 'react'

const messages = {
  en: {
    title: 'Review request', summary: 'Response summary', yes: 'Yes', no: 'No', loading: 'Loading request…', response: 'Response', choice: 'Decision', comment: 'Comment',
    submit: 'Submit decision', retry: 'Try again', unavailable: 'This approval link is unavailable.',
    failed: 'The request could not be loaded.', saveFailed: 'The decision could not be saved.', saved: 'Decision submitted.',
    refresh: 'Email a new link', refreshed: 'If this request is still open, a new link will be sent to the original recipient.',
    refreshFailed: 'A new link could not be requested. Try again later.',
    decisions: { approved: 'Approve', rejected: 'Reject', changes_requested: 'Request changes' },
  },
  tr: {
    title: 'İsteği incele', summary: 'Yanıt özeti', yes: 'Evet', no: 'Hayır', loading: 'İstek yükleniyor…', response: 'Yanıt', choice: 'Karar', comment: 'Yorum',
    submit: 'Kararı kaydet', retry: 'Tekrar dene', unavailable: 'Bu onay bağlantısı kullanılamıyor.',
    failed: 'İstek yüklenemedi.', saveFailed: 'Karar kaydedilemedi.', saved: 'Karar kaydedildi.',
    refresh: 'Yeni bağlantı gönder', refreshed: 'İstek hâlâ açıksa ilk alıcıya yeni bir bağlantı gönderilecek.',
    refreshFailed: 'Yeni bağlantı istenemedi. Daha sonra tekrar dene.',
    decisions: { approved: 'Onayla', rejected: 'Reddet', changes_requested: 'Düzeltme iste' },
  },
} as const

type View = { readonly kind: 'loading' | 'unavailable' | 'error' | 'saved' | 'refreshed' } | { readonly kind: 'ready'; readonly data: WorkflowActionContext }
type Decision = WorkflowActionInput['decision']

export function ActionPage({ token, language, preselected }: {
  readonly token: string; readonly language: keyof typeof messages; readonly preselected: string | null
}) {
  const copy = messages[language]
  const [client] = useState(createRespondentClient)
  const [view, setView] = useState<View>({ kind: 'loading' })
  const [revision, advance] = useState(0)
  const [decision, choose] = useState<Decision>()
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const saving = useRef<AbortController | null>(null)
  const link = /^([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{43}))?$/u.exec(token)
  const locator = link?.[1]
  const authorization = link?.[2] ? token : undefined
  useEffect(() => {
    if (!authorization) {
      setView({ kind: 'unavailable' })
      return () => { saving.current?.abort(); saving.current = null }
    }
    const controller = new AbortController()
    void client.readWorkflowAction(authorization, controller.signal).then(data => {
      if (controller.signal.aborted) return
      choose(current => data.decisions.find(value => value === current || (current === undefined && value === preselected)))
      setView({ kind: 'ready', data })
    }, (error: unknown) => {
      if (!controller.signal.aborted) setView({ kind: error instanceof WrongformApiError && error.status === 404 ? 'unavailable' : 'error' })
    })
    return () => { controller.abort(); saving.current?.abort(); saving.current = null }
  }, [client, authorization, preselected, revision])

  function reload() {
    setFailed(false)
    setView({ kind: 'loading' })
    advance(current => current + 1)
  }

  async function refresh() {
    if (!locator || saving.current) return
    const controller = new AbortController()
    saving.current = controller
    setBusy(true)
    setFailed(false)
    try {
      await client.refreshWorkflowAction(locator, controller.signal)
      if (!controller.signal.aborted) setView({ kind: 'refreshed' })
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      if (saving.current === controller) saving.current = null
    }
  }

  const requireComment = view.kind === 'ready' && (view.data.requireComment === 'always'
    || (view.data.requireComment === 'onReject' && decision === 'rejected'))
  async function submit(data: WorkflowActionContext) {
    if (!authorization || !decision || saving.current || (requireComment && !comment.trim())) return
    const controller = new AbortController()
    saving.current = controller
    setBusy(true)
    setFailed(false)
    try {
      await client.submitWorkflowAction(authorization, { decision, csrf: data.csrf, ...(comment.trim() && { comment: comment.trim() }) }, controller.signal)
      if (!controller.signal.aborted) setView({ kind: 'saved' })
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof WrongformApiError && error.status === 404) setView({ kind: 'unavailable' })
        else setFailed(true)
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      if (saving.current === controller) saving.current = null
    }
  }

  return <main className="mx-auto grid min-h-dvh max-w-[36rem] content-start gap-5 px-4 py-10 sm:px-8 sm:py-18">
    <Card className="grid gap-5">
      <h1 className="m-0 text-2xl font-semibold tracking-tight">{copy.title}</h1>
      {view.kind === 'loading' && <div role="status" aria-label={copy.loading}><Skeleton className="h-28 rounded-xl" /></div>}
      {view.kind === 'unavailable' && <div className="grid justify-items-start gap-3">
        <p className="m-0" role="status">{copy.unavailable}</p>
        {failed && <p className="m-0 text-(--wf-color-danger)" role="alert">{copy.refreshFailed}</p>}
        {locator && <Button variant="secondary" disabled={busy} onClick={() => void refresh()}>{copy.refresh}</Button>}
      </div>}
      {view.kind === 'refreshed' && <p className="m-0" role="status">{copy.refreshed}</p>}
      {view.kind === 'saved' && <p className="m-0" role="status">{copy.saved}</p>}
      {view.kind === 'error' && <div className="grid justify-items-start gap-3">
        <p className="m-0" role="alert">{copy.failed}</p><Button variant="secondary" onClick={reload}>{copy.retry}</Button>
      </div>}
      {view.kind === 'ready' && <form className="grid gap-4" onSubmit={event => {
        event.preventDefault()
        void submit(view.data)
      }}>
        <div className="grid gap-1">
          <h2 className="m-0 text-lg font-semibold">{view.data.title[language] ?? view.data.title.en ?? Object.values(view.data.title)[0]}</h2>
          <p className="m-0 text-sm text-(--wf-color-muted)">{view.data.formTitle} · {copy.response} {view.data.number}</p>
        </div>
        {view.data.summary && <section aria-label={copy.summary} className="grid gap-2 rounded-xl bg-(--wf-color-background) p-4">
          <h3 className="m-0 text-base font-semibold">{copy.summary}</h3>
          <dl className="m-0 grid gap-2">
            {view.data.summary.map(({ label, value }, index) => <div key={index} className="grid gap-0.5">
              <dt className="text-sm text-(--wf-color-muted)">{label[language] ?? label.en ?? Object.values(label)[0]}</dt>
              <dd className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{typeof value === 'boolean' ? copy[value ? 'yes' : 'no']
                : typeof value === 'number' ? new Intl.NumberFormat(language).format(value) : value}</dd>
            </div>)}
          </dl>
        </section>}
        <Field label={copy.choice} required>{control => <Select triggerProps={control} disabled={busy} value={decision ?? ''}
          placeholder={copy.choice} options={view.data.decisions.map(value => ({ value, label: copy.decisions[value] }))}
          onValueChange={choice => choose(view.data.decisions.find(value => value === choice))} />}</Field>
        <Field label={copy.comment} required={requireComment}>{control => <Textarea {...control} rows={3}
          value={comment} maxLength={4000} readOnly={busy} onChange={event => setComment(event.currentTarget.value)} />}</Field>
        {failed && <div className="grid justify-items-start gap-2">
          <p className="m-0 text-(--wf-color-danger)" role="alert">{copy.saveFailed}</p><Button type="button" variant="ghost" onClick={reload}>{copy.retry}</Button>
        </div>}
        <Button type="submit" className="justify-self-start" disabled={busy || !decision || (requireComment && !comment.trim())}>{copy.submit}</Button>
      </form>}
    </Card>
  </main>
}
