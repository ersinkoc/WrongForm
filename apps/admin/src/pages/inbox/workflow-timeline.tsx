import { Badge, Button, Dialog, Skeleton } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'

const outcomes = {
  approved: 'workflows.decisionApprove', rejected: 'workflows.decisionReject',
  changes_requested: 'workflows.decisionChanges', resubmitted: 'workflows.decisionResubmitted',
  done: 'workflows.runCompleted',
} as const

export function WorkflowTimeline({ id, name }: { readonly id: string; readonly name: string }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button type="button" variant="ghost">{t('workflows.timeline')}</Button></Dialog.Trigger>
    {open && <TimelinePanel id={id} name={name} />}
  </Dialog.Root>
}

function TimelinePanel({ id, name }: { readonly id: string; readonly name: string }) {
  const { t, locale } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.workflowRunTimeline(id, signal), [client, id])
  const [result, reload] = useResource(load)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const label = (name: Readonly<Record<string, string>>) => name[locale] ?? name[locale.split('-')[0] ?? 'en'] ?? name.en ?? Object.values(name)[0]
  return <Dialog.Content className="grid max-h-[85dvh] gap-4 overflow-auto">
    <header className="grid gap-1">
      <Dialog.Title>{t('workflows.timelineTitle', { name })}</Dialog.Title>
      <Dialog.Description>{t('workflows.timelineDescription')}</Dialog.Description>
    </header>
    {result.kind === 'loading' && <Skeleton className="h-28" aria-label={t('app.loading')} />}
    {result.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {result.kind === 'ready' && <>
      {result.value.history.length + result.value.active.length === 0 && !result.value.failure && <p>{t('workflows.timelineEmpty')}</p>}
      <ol className="m-0 list-none divide-y divide-(--wf-color-border) rounded-xl border-(--wf-color-border) p-0">
        {[...result.value.history, ...result.value.active].map(entry => <li key={entry.tokenId} className="flex items-center justify-between gap-3 py-3">
          <div className="grid min-w-0 gap-1">
            <span className="break-words font-medium">{label(entry.name)}</span>
            <time className="text-xs text-(--wf-color-muted)" dateTime={entry.at}>{date.format(new Date(entry.at))}</time>
          </div>
          <Badge>{'outcome' in entry ? (Object.hasOwn(outcomes, entry.outcome) ? t(outcomes[entry.outcome as keyof typeof outcomes]) : entry.outcome)
            : t(entry.status === 'waiting' ? 'workflows.runWaiting' : 'workflows.runRunning')}</Badge>
        </li>)}
      </ol>
      {result.value.failure && <div className="grid gap-1 rounded-xl border border-(--wf-color-border) p-3">
        <p className="m-0 font-medium">{t('workflows.timelineFailed')} · {label(result.value.failure.name)}</p>
        <code className="text-xs text-(--wf-color-muted)">{result.value.failure.code}</code>
      </div>}
    </>}
    <footer className="flex justify-end"><Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close></footer>
  </Dialog.Content>
}
