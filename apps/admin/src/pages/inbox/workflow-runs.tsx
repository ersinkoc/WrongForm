import type { ResponseWorkflows } from '@wrongform/sdk'
import { Badge, Button, Dialog, Field, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useCreationKey, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { WorkflowTimeline } from './workflow-timeline.js'

const statusLabels = {
  running: 'workflows.runRunning',
  waiting: 'workflows.runWaiting',
  completed: 'workflows.runCompleted',
  cancelled: 'workflows.runCancelled',
  failed: 'workflows.runFailed',
} as const

export function WorkflowRuns({ submissionId }: { readonly submissionId: string }) {
  const client = useApi()
  const { t, locale } = useMessages()
  const read = useCallback((signal: AbortSignal) => client.responseWorkflows(submissionId, signal), [client, submissionId])
  const [record, reload] = useResource(read)
  const [workflow, chooseWorkflow] = useState('')
  const [started, setStarted] = useState(false)
  const [cancelRun, setCancelRun] = useState<ResponseWorkflows['runs'][number]>()
  const [cancellationAccepted, setCancellationAccepted] = useState(false)
  const cancellation = useAction()
  const retry = useAction()
  const retryKey = useCreationKey()
  const [retryAccepted, setRetryAccepted] = useState(false)
  const pendingRequest = useRef<{ workflow: string; key: string } | null>(null)
  const action = useAction()
  if (record.kind === 'loading') return <div role="status" aria-label={t('app.loading')}><Skeleton className="h-28 rounded-2xl" /></div>
  if (record.kind === 'error') return <div className="grid justify-items-start gap-2">
    <RequestError error={record.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  const { runs, available } = record.value
  const options = available.map(entry => ({ value: entry.id, label: entry.name }))
  const selection = options.some(entry => entry.value === workflow) ? workflow : ''
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return <section className="grid gap-4">
    {available.length > 0 && <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
      event.preventDefault()
      if (!selection || action.busy) return
      const request = pendingRequest.current?.workflow === selection ? pendingRequest.current : { workflow: selection, key: crypto.randomUUID() }
      pendingRequest.current = request
      void action.run(async () => {
        await client.startResponseWorkflow(submissionId, request.workflow, request.key)
        pendingRequest.current = null
        setStarted(true)
        reload()
      })
    }}>
      <Field label={t('workflows.chooseToStart')} className="min-w-40 flex-1">{control => <Select triggerProps={control} disabled={action.busy}
        value={selection} placeholder={t('workflows.chooseToStart')} options={options} onValueChange={value => {
          setStarted(false)
          chooseWorkflow(value)
        }} />}</Field>
      <Button type="submit" disabled={!selection || action.busy}>{t('workflows.startRun')}</Button>
    </form>}
    <RequestError error={action.error} />
    <RequestError error={retry.error} />
    {retryAccepted && <p role="status" className="text-sm text-(--wf-color-muted)">{t('workflows.retryAccepted')}</p>}
    {cancellationAccepted && <p role="status" className="text-sm text-(--wf-color-muted)">{t('workflows.cancelAccepted')}</p>}
    {started && <p role="status" className="text-sm text-(--wf-color-muted)">{t('workflows.runAccepted')}</p>}
    <div className="flex items-center justify-between gap-3">
      <h3 className="font-semibold">{t('workflows.recentRuns')}</h3>
      <Button variant="secondary" onClick={reload}>{t('workflows.refreshRuns')}</Button>
    </div>
    {runs.length === 0 ? <p className="text-sm text-(--wf-color-muted)">{t('workflows.noRuns')}</p> : <ul className="m-0 list-none divide-y divide-(--wf-color-border) rounded-xl border border-(--wf-color-border) p-0">
      {runs.map(run => <li className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" key={run.id}>
        <div className="grid min-w-0 gap-1">
          <span className="break-words font-medium">{run.name}</span>
          <span className="text-xs text-(--wf-color-muted)">{t('forms.versionNumber', { version: run.version })} · {dates.format(new Date(run.startedAt))}</span>
        </div>
        <div className="flex items-center gap-2">
          <Badge>{t(statusLabels[run.status])}</Badge>
          <WorkflowTimeline id={run.id} name={run.name} />
          {run.retryable && <Button variant="secondary" disabled={retry.busy} onClick={() => {
            setRetryAccepted(false)
            void retry.run(async () => {
              await client.retryWorkflowStep(run.id, retryKey(run.id, run.completedAt ?? run.id))
              setRetryAccepted(true)
              reload()
            })
          }}>{t('workflows.retryStep')}</Button>}
          {run.cancellable && <Button variant="ghost" onClick={() => setCancelRun(run)}>{t('workflows.cancelRun')}</Button>}
        </div>
      </li>)}
    </ul>}
    <Dialog.Root open={cancelRun !== undefined} onOpenChange={open => { if (!open && !cancellation.busy) setCancelRun(undefined) }}>
      {cancelRun && <Dialog.Content className="grid gap-4"
        onEscapeKeyDown={event => { if (cancellation.busy) event.preventDefault() }}
        onPointerDownOutside={event => { if (cancellation.busy) event.preventDefault() }}>
        <Dialog.Title>{t('workflows.cancelTitle', { name: cancelRun.name })}</Dialog.Title>
        <Dialog.Description>{t('workflows.cancelDescription')}</Dialog.Description>
        <RequestError error={cancellation.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Dialog.Close asChild><Button variant="secondary" disabled={cancellation.busy}>{t('workflows.keepRunning')}</Button></Dialog.Close>
          <Button variant="danger" disabled={cancellation.busy} onClick={() => void cancellation.run(async () => {
            await client.cancelWorkflowRun(cancelRun.id)
            setCancelRun(undefined)
            setCancellationAccepted(true)
            reload()
          })}>{t('workflows.cancelRun')}</Button>
        </div>
      </Dialog.Content>}
    </Dialog.Root>
  </section>
}
