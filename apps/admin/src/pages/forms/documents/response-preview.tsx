import { Button, Dialog, formattingLocale } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../../api.js'

export interface PreviewResponse {
  readonly id: string
  readonly number: number
}

const labels = {
  en: { choose: 'Choose a saved response', title: 'Saved responses', loading: 'Loading responses…', empty: 'This form has no saved responses.',
    previous: 'Previous', next: 'Next', close: 'Close', response: 'Response', clear: 'Clear response selection', retry: 'Try again' },
  tr: { choose: 'Kaydedilmiş yanıt seç', title: 'Kaydedilmiş yanıtlar', loading: 'Yanıtlar yükleniyor…', empty: 'Bu formun kayıtlı yanıtı yok.',
    previous: 'Önceki', next: 'Sonraki', close: 'Kapat', response: 'Yanıt', clear: 'Yanıt seçimini kaldır', retry: 'Tekrar dene' },
} as const

type Labels = (typeof labels)[keyof typeof labels]

export function ResponsePreviewPicker({ formId, locale, response, select }: {
  readonly formId: string; readonly locale: string; readonly response: PreviewResponse | undefined
  readonly select: (response: PreviewResponse | undefined) => void
}) {
  const [open, setOpen] = useState(false)
  const copy = locale.startsWith('tr') ? labels.tr : labels.en
  return <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild><Button variant="secondary">{response ? `${copy.response} #${response.number}` : copy.choose}</Button></Dialog.Trigger>
      {open && <ResponseList formId={formId} locale={locale} copy={copy} choose={item => { select(item); setOpen(false) }} />}
    </Dialog.Root>
    {response && <Button variant="ghost" onClick={() => select(undefined)}>{copy.clear}</Button>}
  </div>
}

function ResponseList({ formId, locale, copy, choose }: {
  readonly formId: string; readonly locale: string; readonly copy: Labels; readonly choose: (response: PreviewResponse) => void
}) {
  const client = useApi()
  const [cursors, setCursors] = useState<readonly (string | null)[]>([null])
  const cursor = cursors.at(-1)
  const load = useCallback((signal: AbortSignal) => client.submissions(formId, { limit: 20, columns: ['number', 'createdAt'] }, cursor, signal),
    [client, cursor, formId])
  const [state, retry] = useResource(load)
  const page = state.kind === 'ready' ? state.value : undefined
  const date = new Intl.DateTimeFormat(formattingLocale(locale), { dateStyle: 'medium', timeStyle: 'short' })
  return <Dialog.Content portalContainer={document.body} aria-describedby={undefined} className="grid max-h-[85dvh] gap-3 overflow-y-auto">
    <Dialog.Title>{copy.title}</Dialog.Title>
    {state.kind === 'loading' && <p role="status" className="text-sm text-(--wf-color-muted)">{copy.loading}</p>}
    {state.kind === 'error' && <><RequestError error={state.error} /><Button variant="secondary" onClick={retry}>{copy.retry}</Button></>}
    {page && (page.items.length ? <ul className="m-0 grid list-none gap-1 p-0">
      {page.items.map(({ id, number, createdAt }) => <li key={id}>
        <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-(--wf-color-border) [font-family:inherit]
          px-3 py-2 text-start hover:bg-(--wf-color-background) focus-visible:outline-2 focus-visible:outline-(--wf-color-primary)"
          onClick={() => choose({ id, number })}>
          <span className="text-sm font-semibold">{copy.response} #{number}</span>
          <time dateTime={createdAt} className="text-xs text-(--wf-color-muted)">{date.format(new Date(createdAt))}</time>
        </button>
      </li>)}
    </ul> : <p className="text-sm text-(--wf-color-muted)">{copy.empty}</p>)}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex gap-2">
        {cursors.length > 1 && <Button variant="secondary" disabled={state.kind === 'loading'} onClick={() => {
          retry()
          setCursors(previous => previous.slice(0, -1))
        }}>{copy.previous}</Button>}
        {page?.nextCursor && <Button variant="secondary" onClick={() => {
          retry()
          setCursors(previous => [...previous, page.nextCursor])
        }}>{copy.next}</Button>}
      </div>
      <Dialog.Close asChild><Button variant="ghost">{copy.close}</Button></Dialog.Close>
    </div>
  </Dialog.Content>
}
