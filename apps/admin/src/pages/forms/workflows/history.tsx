import { Button, Dialog, Field, Select, Skeleton } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useApi, useResource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { WorkflowGraph } from './graph.js'

interface Scope {
  readonly formId: string
  readonly workflowId: string
}

export function WorkflowHistory({ formId, workflowId, current }: Scope & { readonly current: number }) {
  const { t } = useMessages()
  const [open, setOpen] = useState(false)
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button type="button" variant="secondary">{t('forms.versions')}</Button></Dialog.Trigger>
    {open && <HistoryPanel formId={formId} workflowId={workflowId} current={current} />}
  </Dialog.Root>
}

function HistoryPanel({ formId, workflowId, current }: Scope & { readonly current: number }) {
  const client = useApi()
  const { t, locale } = useMessages()
  const [selected, setSelected] = useState<number>()
  const load = useCallback((signal: AbortSignal) => collectPages(
    (cursor, abort) => client.formWorkflowVersions(formId, workflowId, cursor, abort), signal,
  ), [client, formId, workflowId])
  const [versions, retry] = useResource(load)
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const version = selected ?? (versions.kind === 'ready' ? versions.value[0]?.version : undefined)
  return <Dialog.Content className="grid max-h-[85dvh] gap-4 overflow-auto [inline-size:min(64rem,calc(100%-2rem))]">
    <header className="grid gap-1">
      <Dialog.Title>{t('workflows.history')}</Dialog.Title>
      <Dialog.Description>{t('workflows.historyDescription')}</Dialog.Description>
    </header>
    {versions.kind === 'loading' && <Skeleton className="h-24" aria-label={t('app.loading')} />}
    {versions.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={versions.error} />
      <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
    </div>}
    {versions.kind === 'ready' && (version ? <>
      <Field label={t('forms.version')}>{control => <Select triggerProps={control} value={String(version)}
        options={versions.value.map(row => ({ value: String(row.version), label: [
          t('forms.versionNumber', { version: row.version }), row.version === current ? t('forms.currentVersion') : '',
          date.format(new Date(row.publishedAt)),
        ].filter(Boolean).join(' · ') }))} onValueChange={value => setSelected(Number(value))} />}</Field>
      <PublishedGraph key={version} formId={formId} workflowId={workflowId} version={version} />
    </> : <p>{t('forms.noVersions')}</p>)}
    <footer className="flex justify-end">
      <Dialog.Close asChild><Button variant="secondary">{t('settings.close')}</Button></Dialog.Close>
    </footer>
  </Dialog.Content>
}

function PublishedGraph({ formId, workflowId, version }: Scope & { readonly version: number }) {
  const client = useApi()
  const { t } = useMessages()
  const [selected, setSelected] = useState<string>()
  const load = useCallback((signal: AbortSignal) => client.formWorkflowVersion(formId, workflowId, version, signal),
    [client, formId, workflowId, version])
  const [result, retry] = useResource(load)
  if (result.kind === 'loading') return <Skeleton className="h-36" aria-label={t('app.loading')} />
  if (result.kind === 'error') return <div className="grid justify-items-start gap-2">
    <RequestError error={result.error} />
    <Button variant="secondary" onClick={retry}>{t('app.retry')}</Button>
  </div>
  const { start, steps } = result.value.definition
  return <WorkflowGraph steps={Object.values(steps)} start={start} selected={selected} select={setSelected} editable={false} />
}
