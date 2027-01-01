import { WrongformApiError } from '@wrongform/sdk'
import { AddIcon, AlertDialog, Badge, Button, Card, Dialog, EmptyState, Field, Input, Select, Skeleton, Switch } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { collectPages, RequestError, useAction, useApi, useCreationKey, useResource } from '../../../api.js'
import type { Resource } from '../../../api.js'
import { useMessages } from '../../../i18n.js'
import { PageHeading } from '../../../page-heading.js'
import { FormCrumbs, FormTabs } from '../form-tabs.js'
import { WorkflowConnections } from './connections.js'
import { WorkflowGraph } from './graph.js'
import { WorkflowHistory } from './history.js'
import { WorkflowSimulation } from './simulation.js'
import { WorkflowStepSettings } from './step-settings.js'
import { WorkflowPalette } from './palette.js'
import { formWorkflowsPath, formWorkflowsPattern, Link, matchPath, navigate, useRoute } from '../../../router.js'

type Client = ReturnType<typeof useApi>
type Entry = Awaited<ReturnType<Client['formWorkflow']>>
type Item = Awaited<ReturnType<Client['formWorkflows']>>['items'][number]
type Catalogue = Awaited<ReturnType<Client['formWorkflowCatalogue']>>
type Draft = Entry['value']['draft']

const completionOutcomes = {
  completed: 'workflows.runCompleted',
  approved: 'workflows.outcomeApproved',
  rejected: 'workflows.outcomeRejected',
  cancelled: 'workflows.runCancelled',
} as const
const keepResponseStatus = '__keep_current_status__'

const issueMessages = {
  'workflow.missing_start': 'workflows.issue.workflow.missing_start',
  'workflow.classification_labels_required': 'workflows.issue.classificationLabelsRequired',
  'workflow.member_recipients_required': 'workflows.issue.inAppRecipientsRequired',
  'workflow.invalid_slack_notification': 'workflows.issue.invalidSlackNotification',
  'workflow.slack_unavailable': 'workflows.issue.slackUnavailable',
  'workflow.webhook_field_unavailable': 'workflows.issue.webhookFieldUnavailable',
  'workflow.registered_webhook_required': 'workflows.issue.registeredWebhookRequired',
  'workflow.invalid_end_status': 'workflows.issue.invalidEndStatus',
  'workflow.invalid_step_config': 'workflows.issue.workflow.invalid_step_config',
  'workflow.unhandled_outcome': 'workflows.issue.workflow.unhandled_outcome',
  'workflow.unreachable_step': 'workflows.issue.workflow.unreachable_step',
  'workflow.automatic_cycle': 'workflows.issue.workflow.automatic_cycle',
  'workflow.invalid_join': 'workflows.issue.workflow.invalid_join',
  'expr.type': 'workflows.issue.expr.type',
  'expr.unknown_ref': 'workflows.issue.expr.unknown_ref',
} as const

function selectedPath(formId: string, workflow: string) {
  return formWorkflowsPath(formId) + '?' + new URLSearchParams({ workflow })
}

export default function FormWorkflows() {
  const { pathname, searchParams } = useRoute()
  const formId = matchPath(formWorkflowsPattern, pathname)?.formId
  return formId ? <Workflows key={formId} formId={formId} selected={searchParams.get('workflow')} /> : null
}

function Workflows({ formId, selected }: { readonly formId: string; readonly selected: string | null }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback(async (signal: AbortSignal) => {
    const [form, items] = await Promise.all([
      client.form(formId, signal), collectPages((cursor, abort) => client.formWorkflows(formId, cursor, abort), signal),
    ])
    return { form: form.value, items }
  }, [client, formId])
  const [result, reload] = useResource(load)
  const [changed, setChanged] = useState<ReadonlyMap<string, Item>>(new Map())
  // Uses the loaded list, so archiving a workflow does not switch to another one.
  const shown = selected ?? (result.kind === 'ready' ? (result.value.items.find(item => item.status !== 'archived') ?? result.value.items[0])?.id : undefined)
  const items = result.kind === 'ready' ? result.value.items.map(item => changed.get(item.id) ?? item) : []

  return <section className="grid gap-5">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="grid min-w-0 gap-1">
        <FormCrumbs formId={formId} title={result.kind === 'ready' ? result.value.form.title : undefined} />
        <PageHeading>{t('workflows.title')}</PageHeading>
      </div>
      {result.kind === 'ready' && <CreateWorkflow formId={formId} onCreated={id => { reload(); navigate(selectedPath(formId, id)) }} />}
    </div>
    <FormTabs formId={formId} workspaceId={result.kind === 'ready' ? result.value.form.workspaceId : undefined} current="workflows" />
    {result.kind === 'loading' && <Skeleton className="h-36 w-full" aria-label={t('app.loading')} />}
    {result.kind === 'error' && <div className="grid gap-3"><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></div>}
    {result.kind === 'ready' && !items.length && <Card><EmptyState title={t('workflows.emptyTitle')} description={t('workflows.empty')} /></Card>}
    {result.kind === 'ready' && items.length > 0 && <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <nav aria-label={t('workflows.title')} className="grid content-start gap-2">
        {items.map(item => <Link key={item.id} href={selectedPath(formId, item.id)} aria-current={shown === item.id ? 'page' : undefined}
          aria-label={item.name + ', ' + t(`workflows.${item.status}`)}
          className={`flex min-w-0 items-center justify-between gap-3 rounded-xl border px-4 py-3 text-inherit no-underline focus-visible:outline-2 focus-visible:outline-offset-2 ${shown === item.id
            ? 'border-(--wf-color-primary) bg-(--wf-color-surface)' : 'border-(--wf-color-border) bg-(--wf-color-surface) hover:border-(--wf-color-muted)'}`}>
          <span className="min-w-0 break-words font-medium">{item.name}</span><Badge>{t(`workflows.${item.status}`)}</Badge>
        </Link>)}
      </nav>
      {shown && <WorkflowEditor key={shown} formId={formId} workflowId={shown}
        onSaved={item => setChanged(current => new Map(current).set(item.id, item))} />}
    </div>}
  </section>
}

function CreateWorkflow({ formId, onCreated }: { readonly formId: string; onCreated(id: string): void }) {
  const { t } = useMessages()
  const client = useApi()
  const key = useCreationKey()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const { busy, error, run } = useAction()
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><Button><AddIcon width={16} height={16} />{t('workflows.new')}</Button></Dialog.Trigger>
    <Dialog.Content title={t('workflows.new')}>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault()
        const value = name.trim()
        if (!value) return
        void run(async () => {
          const created = await client.createFormWorkflow(formId, value, key(value, formId))
          setName('')
          setOpen(false)
          onCreated(created.value.id)
        })
      }}>
        <Field label={t('workflows.name')} required>{control =>
          <Input {...control} maxLength={120} value={name} onChange={event => setName(event.currentTarget.value)} />
        }</Field>
        <RequestError error={error} />
        <Button type="submit" className="justify-self-end" disabled={busy || !name.trim()}>{t('workflows.create')}</Button>
      </form>
    </Dialog.Content>
  </Dialog.Root>
}

function WorkflowEditor({ formId, workflowId, onSaved }: { readonly formId: string; readonly workflowId: string; onSaved(item: Item): void }) {
  const { t } = useMessages()
  const client = useApi()
  const load = useCallback((signal: AbortSignal) => client.formWorkflow(formId, workflowId, signal), [client, formId, workflowId])
  const loadCatalogue = useCallback((signal: AbortSignal) => client.formWorkflowCatalogue(formId, signal), [client, formId])
  const [result, reload] = useResource(load)
  const [catalogue, retryCatalogue] = useResource(loadCatalogue)
  if (result.kind === 'loading') return <Skeleton className="h-36" aria-label={t('app.loading')} />
  if (result.kind === 'error') return <div className="grid gap-3"><RequestError error={result.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button></div>
  return <DraftSettings key={result.value.etag} initial={result.value} catalogue={catalogue} retryCatalogue={retryCatalogue}
    formId={formId} workflowId={workflowId} reload={reload} onSaved={onSaved} />
}

function DraftSettings({ initial, catalogue, retryCatalogue, formId, workflowId, reload, onSaved }: {
  readonly initial: Entry; readonly catalogue: Resource<Catalogue>; retryCatalogue(): void; readonly formId: string; readonly workflowId: string; reload(): void; onSaved(item: Item): void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [record, setRecord] = useState(initial)
  const [name, setName] = useState(initial.value.name)
  const [draft, setDraft] = useState(initial.value.draft)
  const { settings } = draft
  const [notice, setNotice] = useState<'saved' | 'published' | 'archived'>()
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [selectedStep, setSelectedStep] = useState<string>()
  const { busy, error, run } = useAction()
  const stale = error instanceof WrongformApiError && error.code === 'conflict.stale'
  const publicationIssues = error instanceof WrongformApiError && error.code === 'validation.workflow_publication' ? error.issues : []
  const editable = record.value.status !== 'archived'
  const changed = name.trim() !== record.value.name || JSON.stringify(draft) !== JSON.stringify(record.value.draft)
  const steps = Object.values(draft.steps)
  const currentStep = selectedStep ? draft.steps[selectedStep] : undefined
  function confirmWrite(updated: Entry, requestedDraft: Draft, result: 'saved' | 'published') {
    setRecord(updated)
    setDraft(current => current === requestedDraft ? updated.value.draft : current)
    onSaved(updated.value)
    setNotice(result)
  }
  function updateStep(step: Draft['steps'][string]) {
    setNotice(undefined)
    setDraft(current => ({ ...current, steps: { ...current.steps, [step.id]: step } }))
  }
  function addStep(entry: Catalogue['steps'][number]) {
    const id = 'st_' + crypto.randomUUID().replaceAll('-', '')
    const step: Draft['steps'][string] = { id, name: entry.label, type: entry.type, config: entry.defaultConfig, transitions: [] }
    setDraft(current => ({ ...current, start: Object.keys(current.steps).length ? current.start : id,
      steps: { ...current.steps, [id]: step } }))
    setSelectedStep(id)
    setNotice(undefined)
  }
  return <Card className="grid gap-5">
    <form className="grid gap-4" onChange={() => setNotice(undefined)} onSubmit={event => {
      event.preventDefault()
      if (!editable || stale || !name.trim() || !changed) return
      void run(async () => {
        const updated = await client.saveFormWorkflow(formId, workflowId, { name: name.trim(), draft }, record.etag)
        confirmWrite(updated, draft, 'saved')
      })
    }}>
      <Field label={t('workflows.name')} required>{control => <Input {...control} value={name} maxLength={120} disabled={!editable || busy}
        onChange={event => setName(event.currentTarget.value)} />}</Field>
      <Field label={t('workflows.trigger')}>{control => <Select triggerProps={control} disabled={!editable || busy}
        value={draft.trigger.kind} options={[
          { value: 'manual', label: t('workflows.triggerManual') },
          { value: 'submission.created', label: t('workflows.triggerCreated') },
          { value: 'submission.status_changed', label: t('workflows.triggerStatus') },
          ...(!['manual', 'submission.created', 'submission.status_changed'].includes(draft.trigger.kind)
            ? [{ value: draft.trigger.kind, label: draft.trigger.kind, disabled: true }] : []),
        ]}
        onValueChange={kind => {
          if (kind !== 'manual' && kind !== 'submission.created' && kind !== 'submission.status_changed') return
          setNotice(undefined)
          setDraft(current => ({ ...current, trigger: { kind } }))
        }} />}
      </Field>
      <Field label={t('workflows.allowCancel')} className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">{control =>
        <Switch {...control} checked={settings.allowCancel} disabled={!editable || busy} onCheckedChange={allowCancel => {
          setNotice(undefined)
          setDraft(current => ({ ...current, settings: { ...current.settings, allowCancel } }))
        }} />
      }</Field>
      <Field label={t('workflows.tracking')} className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">{control =>
        <Switch {...control} checked={settings.tracking.enabled} disabled={!editable || busy} onCheckedChange={enabled => {
          setNotice(undefined)
          setDraft(current => ({ ...current, settings: { ...current.settings, tracking: { ...current.settings.tracking, enabled } } }))
        }} />
      }</Field>
      {catalogue.kind === 'ready' && catalogue.value.statuses && catalogue.value.statuses.length > 0 &&
        <details className="rounded-xl border border-(--wf-color-border) p-3">
          <summary className="cursor-pointer font-medium">{t('workflows.completionStatus')}</summary>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {Object.entries(completionOutcomes).map(([outcome, copy]) => {
              const key = outcome as keyof typeof completionOutcomes
              const status = draft.settings.endStatus?.[key]
              const options = catalogue.value.statuses?.map(({ key, label }) => ({ value: key, label: label[locale] ?? label.en ?? Object.values(label)[0] ?? key, disabled: false })) ?? []
              if (status && !options.some(option => option.value === status)) options.push({ value: status, label: status, disabled: true })
              return <Field key={key} label={t(copy)}>{control => <Select triggerProps={control} disabled={!editable || busy}
                value={status ?? keepResponseStatus} options={[{ value: keepResponseStatus, label: t('workflows.keepResponseStatus') }, ...options]}
                onValueChange={value => {
                  setNotice(undefined)
                  setDraft(current => {
                    const { endStatus, ...settings } = current.settings
                    const after = { ...endStatus }
                    if (value === keepResponseStatus) delete after[key]
                    else after[key] = value
                    return { ...current, settings: { ...settings, ...(Object.keys(after).length > 0 && { endStatus: after }) } }
                  })
                }} />}</Field>
            })}
          </div>
        </details>}
      {settings.tracking.enabled && <Field label={t('workflows.trackingStatusEmail')} className="grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">{control =>
        <Switch {...control} checked={settings.tracking.notifyStatus === true} disabled={!editable || busy} onCheckedChange={notifyStatus => {
          setNotice(undefined)
          setDraft(current => ({ ...current, settings: { ...current.settings, tracking: { ...current.settings.tracking, notifyStatus } } }))
        }} />
      }</Field>}
      {settings.tracking.enabled && <Field label={t('workflows.trackingSteps')}>{control => <Select triggerProps={control}
        disabled={!editable || busy} value={settings.tracking.showSteps} options={[
          { value: 'none', label: t('workflows.trackingStepsNone') },
          { value: 'public', label: t('workflows.trackingStepsPublic') },
          { value: 'all', label: t('workflows.trackingStepsActive') },
        ]} onValueChange={showSteps => {
          if (showSteps !== 'none' && showSteps !== 'public' && showSteps !== 'all') return
          setNotice(undefined)
          setDraft(current => ({ ...current, settings: { ...current.settings, tracking: { ...current.settings.tracking, showSteps } } }))
        }} />}</Field>}
      {publicationIssues.length > 0 ? <div role="alert" className="grid gap-2 rounded-lg border border-(--wf-color-border) p-3">
        <p className="font-medium">{t('workflows.publicationIssues')}</p>
        <ul className="grid gap-1 text-sm">{publicationIssues.map((issue, index) => {
          const stepId = issue.path[0] === 'steps' && typeof issue.path[1] === 'string' ? issue.path[1] : undefined
          const step = stepId ? draft.steps[stepId] : undefined
          const message = Object.hasOwn(issueMessages, issue.code) ? issueMessages[issue.code as keyof typeof issueMessages] : undefined
          return <li key={index}>
            {step && <button type="button" className="font-medium underline" onClick={() => setSelectedStep(step.id)}>
              {Object.values(step.name)[0] || step.id}
            </button>} {message ? t(message) : t('workflows.issue.generic', { code: issue.code })}
          </li>
        })}</ul>
      </div> : !archiveOpen && <RequestError error={error} />}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {notice && <span role="status" className="text-sm text-(--wf-color-muted)">
          <span>{t(notice === 'published' ? 'workflows.versionPublished' : `workflows.${notice}`, { version: record.value.currentVersion ?? 0 })}</span>
          {changed && `. ${t('workflows.unsavedChanges')}`}
        </span>}
        {!!steps.length && <WorkflowSimulation formId={formId} definition={draft} catalogue={catalogue.kind === 'ready' ? catalogue.value : undefined} />}
        {record.value.currentVersion !== null && <WorkflowHistory formId={formId} workflowId={workflowId} current={record.value.currentVersion} />}
        {editable && <AlertDialog.Root open={archiveOpen} onOpenChange={open => { if (!busy) setArchiveOpen(open) }}>
          <AlertDialog.Trigger asChild><Button variant="ghost" disabled={busy || stale}>{t('workflows.archive')}</Button></AlertDialog.Trigger>
          <AlertDialog.Content className="grid gap-4" aria-busy={busy} onEscapeKeyDown={event => {
            if (busy) event.preventDefault()
          }}>
            <AlertDialog.Title>{t('workflows.archive')}</AlertDialog.Title>
            <AlertDialog.Description>
              {t('workflows.archiveDescription')}{changed && ` ${t('workflows.archiveUnsaved')}`}
            </AlertDialog.Description>
            <RequestError error={error} />
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialog.Cancel asChild><Button variant="secondary" disabled={busy}>{t('settings.cancel')}</Button></AlertDialog.Cancel>
              {stale ? <Button onClick={() => { setArchiveOpen(false); reload() }}>{t('forms.reload')}</Button>
                : <AlertDialog.Action asChild><Button variant="danger" disabled={busy} onClick={event => {
                  event.preventDefault()
                  void run(async () => {
                    const archived = await client.archiveFormWorkflow(formId, workflowId, record.etag)
                    setArchiveOpen(false)
                    setRecord(archived)
                    setName(archived.value.name)
                    setDraft(archived.value.draft)
                    setSelectedStep(undefined)
                    onSaved(archived.value)
                    setNotice('archived')
                  })
                }}>{t('settings.archive')}</Button></AlertDialog.Action>}
            </div>
          </AlertDialog.Content>
        </AlertDialog.Root>}
        {stale ? <Button variant="secondary" onClick={reload}>{t('forms.reload')}</Button> : <>
          <Button type="submit" variant={changed ? 'primary' : 'secondary'} disabled={!editable || busy || !changed || !name.trim()}>
            {t('settings.save')}
          </Button>
          <Button type="button" disabled={!editable || busy || changed || !steps.length} onClick={() => {
            setNotice(undefined)
            void run(async () => {
              const updated = await client.publishFormWorkflow(formId, workflowId, record.etag)
              confirmWrite(updated, draft, 'published')
            })
          }}>{t('workflows.publish')}</Button>
        </>}
      </div>
    </form>
    <section className="grid gap-3 border-t border-(--wf-color-border) pt-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">{t('workflows.steps')}</h2>
        {editable && catalogue.kind === 'ready' && catalogue.value.steps.length > 0 &&
          <WorkflowPalette types={catalogue.value.steps} add={addStep} />}
      </div>
      {catalogue.kind === 'error' && <div className="grid justify-items-start gap-2">
        <RequestError error={catalogue.error} />
        <Button variant="secondary" onClick={retryCatalogue}>{t('app.retry')}</Button>
      </div>}
      {editable && catalogue.kind === 'ready' && catalogue.value.steps.length === 0 &&
        <p className="text-sm text-(--wf-color-muted)">{t('workflows.noStepTypes')}</p>}
      {steps.length ? <WorkflowGraph steps={steps} start={draft.start} selected={selectedStep} editable={editable}
        select={setSelectedStep} place={(id, position) => {
          const step = draft.steps[id]
          if (step) updateStep({ ...step, position })
        }} reset={() => {
          setNotice(undefined)
          setDraft(current => ({ ...current, steps: Object.fromEntries(Object.entries(current.steps).map(([id, step]) => {
            const { position: prior, ...unchanged } = step
            return [id, prior ? unchanged : step]
          })) }))
        }} /> : <p className="text-sm text-(--wf-color-muted)">{t('workflows.noSteps')}</p>}
      {editable && currentStep && <>
        {draft.start !== currentStep.id && <Button variant="secondary" className="justify-self-start" onClick={() => {
          setNotice(undefined)
          setDraft(current => ({ ...current, start: currentStep.id }))
        }}>{t('workflows.makeStart')}</Button>}
        <WorkflowStepSettings key={currentStep.id} formId={formId} step={currentStep} steps={steps}
          fields={catalogue.kind === 'ready' ? catalogue.value.fields : []}
          summaryFields={catalogue.kind === 'ready' ? catalogue.value.summaryFields : undefined}
          webhooks={catalogue.kind === 'ready' ? catalogue.value.webhooks : undefined}
          slackAvailable={catalogue.kind === 'ready' ? catalogue.value.slackAvailable : undefined}
          statuses={catalogue.kind === 'ready' ? catalogue.value.statuses : undefined}
          members={catalogue.kind === 'ready' ? catalogue.value.members : undefined}
          roles={catalogue.kind === 'ready' ? catalogue.value.roles : undefined} change={updateStep} />
        <WorkflowConnections step={currentStep} steps={steps} catalogue={catalogue.kind === 'ready' ? catalogue.value : undefined}
          variables={draft.variables?.map(variable => variable.name) ?? []} change={updateStep} />
      </>}
    </section>
  </Card>
}
