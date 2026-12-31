import type { WorkflowTaskDecision, WorkflowTaskFilters, WorkflowTaskList } from '@wrongform/sdk'
import { Badge, Button, Card, Checkbox, Dialog, EmptyState, Field, Select, Skeleton, Textarea } from '@wrongform/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { formResponsePath, Link } from '../../router.js'
import { ResponseValues } from './response-values.js'
import { TaskDelegation } from './task-delegation.js'

type Task = WorkflowTaskList['items'][number]
const decisionLabels = {
  approved: 'workflows.decisionApprove',
  rejected: 'workflows.decisionReject',
  changes_requested: 'workflows.decisionChanges',
  done: 'workflows.decisionDone',
  resubmitted: 'workflows.decisionResubmitted',
} as const

function taskTitle(task: Task, locale: string) {
  return task.title[locale] ?? task.title.en ?? Object.values(task.title)[0] ?? task.name
}

function TaskResponseLink({ task }: { readonly task: Task }) {
  const { t } = useMessages()
  return <Link className="w-fit text-sm font-medium underline underline-offset-2" href={formResponsePath(task.formId, task.submissionId)}>
    {task.formTitle && <>{task.formTitle} · </>}
    {task.responseNumber === undefined ? t('workflows.openTaskResponse') : t('inbox.row', { number: task.responseNumber })}
  </Link>
}

function CompletedTask({ task }: { readonly task: Task }) {
  const { t, locale } = useMessages()
  const completion = task.completion
  if (!completion) return null
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(completion.at))
  return <Card className="flex flex-wrap items-start justify-between gap-3">
    <div className="grid gap-1">
      <h3 className="m-0 font-semibold">{taskTitle(task, locale)}</h3>
      <TaskResponseLink task={task} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Badge>{t(decisionLabels[completion.decision])}</Badge>
      <time dateTime={completion.at} className="text-sm text-(--wf-color-muted)">{date}</time>
    </div>
  </Card>
}

function TaskDecisionForm({ task, showResponse, onDecision, onTransferred, selection, highlighted }: {
  readonly task: Task; readonly showResponse: boolean; readonly onDecision: () => void; readonly onTransferred: () => void
  readonly highlighted: boolean
  readonly selection?: { readonly checked: boolean; readonly onChange: (checked: boolean) => void }
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [decision, choose] = useState<WorkflowTaskDecision['decision']>()
  const [comment, setComment] = useState('')
  const [editing, setEditing] = useState(false)
  const action = useAction()
  const submittedFrom = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (!action.error || action.busy) return
    const previous = submittedFrom.current
    if (previous?.isConnected && document.activeElement === document.body) previous.focus()
  }, [action.busy, action.error])
  const requiresComment = task.requireComment === 'always' || (task.requireComment === 'onReject' && decision === 'rejected')
  const title = taskTitle(task, locale)
  const canSubmit = !!decision && (!requiresComment || !!comment.trim())
  async function submit(values?: Record<string, unknown>, etag?: string) {
    if (!decision || !canSubmit) return
    await client.completeWorkflowTask(task.id, { decision, ...(comment.trim() && { comment: comment.trim() }),
      ...(values && Object.keys(values).length && { values }) }, undefined, etag)
  }
  const controls = (busy: boolean) => <div className="grid items-start gap-3 md:grid-cols-[14rem_minmax(0,1fr)]">
    <Field data-task-decision label={t('workflows.taskDecision')}>{control => <Select triggerProps={control} disabled={busy} value={decision ?? ''}
      placeholder={t('workflows.chooseDecision')} options={task.allowedDecisions.map(value => ({ value, label: t(decisionLabels[value]) }))}
      onValueChange={value => choose(task.allowedDecisions.find(option => option === value))} />}</Field>
    <Field label={t('workflows.taskComment')} required={requiresComment}>{control => <Textarea {...control} rows={2} maxLength={4000}
      value={comment} readOnly={busy} onChange={event => setComment(event.currentTarget.value)} />}</Field>
  </div>
  return <Card className={'grid gap-3' + (highlighted ? ' border-(--wf-color-primary)' : '')} data-task-id={task.id} onKeyDown={event => {
    if (!showResponse || event.defaultPrevented || event.repeat || event.nativeEvent.isComposing
      || event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
    const form = event.target instanceof HTMLElement ? event.target.closest('form') : null
    if (!form || !event.currentTarget.contains(form)) return
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]:enabled')
    if (!button) return
    event.preventDefault()
    form.requestSubmit(button)
  }}>
    <div className="grid gap-1">
      <div className="flex items-center gap-2">
        {selection && <Checkbox aria-label={t('workflows.selectApproval', { title })}
          checked={selection.checked} onCheckedChange={checked => selection.onChange(checked === true)} />}
        <h3 className="m-0 font-semibold">{title}</h3>
      </div>
      {task.name !== title && <p className="m-0 text-sm text-(--wf-color-muted)">{task.name}</p>}
      {showResponse && <TaskResponseLink task={task} />}
      {task.remindedAt && <p className="m-0 text-sm text-(--wf-color-muted)">{t('workflows.taskReminder', {
        date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(task.remindedAt)),
      })}</p>}
      {task.dueAt && <p className="m-0 text-sm text-(--wf-color-muted)">{t('workflows.taskDue', {
        date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(task.dueAt)),
      })}</p>}
    </div>
    {task.editableKeys && <Button type="button" variant="secondary" className="justify-self-start" aria-expanded={editing}
      onClick={() => setEditing(current => !current)}>{t(editing ? 'workflows.hideTaskFields' : 'workflows.editTaskFields')}</Button>}
    {editing && task.editableKeys ? <ResponseValues id={task.submissionId} onSaved={onDecision}
      task={{ editableKeys: task.editableKeys, controls, canSubmit, submit }} /> : <form className="grid gap-3" onSubmit={event => {
      event.preventDefault()
      if (!canSubmit || action.busy) return
      const focused = document.activeElement
      submittedFrom.current = focused instanceof HTMLElement && event.currentTarget.contains(focused) ? focused : null
      void action.run(async () => { await submit(); onDecision() })
    }}>
      {controls(action.busy)}
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        {task.canDelegate && <TaskDelegation id={task.id} onTransferred={onTransferred} />}
        <Button type="submit" aria-keyshortcuts={showResponse ? 'Control+Enter Meta+Enter' : undefined} disabled={action.busy || !canSubmit}>{t('workflows.confirmDecision')}</Button>
      </div>
    </form>}
  </Card>
}

export function WorkflowTasks({ submissionId, linkedTask }: { readonly submissionId?: string; readonly linkedTask?: string }) {
  const client = useApi()
  const { t } = useMessages()
  const [notice, setNotice] = useState<'decision' | 'transfer' | 'batch'>()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [confirmBatch, setConfirmBatch] = useState(false)
  const batch = useAction()
  const [filters, setFilters] = useState<WorkflowTaskFilters>({})
  const [selectedForm, setSelectedForm] = useState<{ value: string; label: string }>()
  const load = useCallback((signal: AbortSignal) =>
    client.myWorkflowTasks(submissionId, signal, submissionId === undefined ? filters : undefined), [client, submissionId, filters])
  const [record, reload] = useResource(load)
  const section = useRef<HTMLElement>(null)
  const focusTask = useRef<string | null | undefined>(linkedTask)
  useEffect(() => {
    if (record.kind !== 'ready' || focusTask.current === undefined) return
    const next = focusTask.current
    focusTask.current = undefined
    const nextControl = next && section.current?.querySelector<HTMLElement>('[data-task-id="' + next + '"] [data-task-decision] [role="combobox"]')
    if (nextControl) nextControl.focus()
    else section.current?.querySelector<HTMLElement>('[data-task-status]')?.focus()
  }, [record])
  const status = filters.status ?? 'open'
  const selectedIds = submissionId === undefined && status === 'open' && record.kind === 'ready'
    ? record.value.items.filter(task => task.canApproveInBatch && selected.has(task.id)).map(task => task.id) : []
  const formOptions = record.kind === 'ready' ? (record.value.forms ?? []).map(form => ({ value: form.id, label: form.title })) : []
  if (selectedForm && !formOptions.some(option => option.value === selectedForm.value)) formOptions.push(selectedForm)
  const filtered = filters.formId !== undefined || filters.deadline !== undefined
  function applyFilters(next: WorkflowTaskFilters) {
    setFilters(next)
    setSelected(new Set())
    setNotice(undefined)
    reload()
  }
  return <Dialog.Root open={confirmBatch} onOpenChange={open => { if (!batch.busy) setConfirmBatch(open) }}><section ref={section} className="grid gap-4">
    <div className={`flex flex-wrap items-end gap-3 ${submissionId ? 'justify-between' : ''}`}>
      {submissionId ? <h3 className="m-0 font-semibold">{t('workflows.myTasks')}</h3> : <>
        <div className="inline-flex items-center gap-1 rounded-xl border border-(--wf-color-border) p-1" role="group" aria-label={t('workflows.taskStatus')}>
          {(['open', 'completed'] as const).map(value => <Button key={value} type="button" data-task-status={status === value || undefined} aria-pressed={status === value}
            variant={status === value ? 'secondary' : 'ghost'} onClick={() => {
              if (value === status) return
              setSelectedForm(undefined)
              applyFilters({ status: value })
            }}>{t(value === 'open' ? 'workflows.openTasks' : 'workflows.completedTasks')}</Button>)}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('workflows.taskForm')}>{control => <Select triggerProps={control} value={filters.formId ?? 'all'}
            options={[{ value: 'all', label: t('workflows.allTaskForms') }, ...formOptions]} onValueChange={value => {
              setSelectedForm(formOptions.find(option => option.value === value))
              applyFilters({ status, ...(value !== 'all' && { formId: value }), ...(filters.deadline && { deadline: filters.deadline }) })
            }} />}</Field>
          {status === 'open' && <Field label={t('workflows.taskDeadline')}>{control => <Select triggerProps={control}
            value={filters.deadline ?? 'any'} options={[
              { value: 'any', label: t('workflows.anyTaskDeadline') }, { value: 'soon', label: t('workflows.taskDeadlineSoon') },
              { value: 'none', label: t('workflows.noTaskDeadline') },
            ]} onValueChange={value => {
              applyFilters({ status, ...(filters.formId && { formId: filters.formId }),
                ...((value === 'soon' || value === 'none') && { deadline: value }) })
            }} />}</Field>}
        </div>
      </>}
      <div className="flex flex-wrap gap-2">
        {selectedIds.length > 0 && <Dialog.Trigger asChild><Button>
          {t('workflows.approveSelected', { count: selectedIds.length })}
        </Button></Dialog.Trigger>}
        <Button variant="secondary" onClick={reload}>{t('workflows.refreshTasks')}</Button>
      </div>
    </div>
    {!submissionId && status === 'open' && record.kind === 'ready' && record.value.items.length > 0
      && <p className="m-0 text-sm text-(--wf-color-muted) max-sm:hidden">{t('workflows.taskKeyboardShortcut')}</p>}
    {notice && <p role="status" className="text-sm text-(--wf-color-muted)">
      {t(notice === 'decision' ? 'workflows.decisionSaved' : notice === 'batch' ? 'workflows.batchApprovalSaved' : 'workflows.delegated')}
    </p>}
    {record.kind === 'loading' && <div role="status" aria-label={t('app.loading')}><Skeleton className="h-28 rounded-2xl" /></div>}
    {record.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={record.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {record.kind === 'ready' && (record.value.items.length > 0
      ? record.value.items.map((task, index, tasks) => task.completion ? <CompletedTask key={task.id} task={task} />
        : <TaskDecisionForm key={task.id} task={task} showResponse={submissionId === undefined} highlighted={task.id === linkedTask} onDecision={() => {
          if (submissionId === undefined) focusTask.current = tasks[index + 1]?.id ?? tasks[index - 1]?.id ?? null
          setNotice('decision')
          reload()
        }}
          onTransferred={() => { setNotice('transfer'); reload() }}
          {...(submissionId === undefined && task.canApproveInBatch && { selection: {
            checked: selected.has(task.id),
            onChange: (checked: boolean) => setSelected(current => {
              const next = new Set(current)
              if (checked) next.add(task.id)
              else next.delete(task.id)
              return next
            }),
          } })} />)
      : submissionId ? <p className="text-sm text-(--wf-color-muted)">{t('workflows.noTasks')}</p>
        : <Card><EmptyState title={t(filtered ? 'workflows.noMatchingTasks'
          : status === 'completed' ? 'workflows.noCompletedTasks' : 'workflows.noOrganizationTasks')} /></Card>)}
    <Dialog.Content className="grid gap-3" portalContainer={document.body}>
      <Dialog.Title>{t('workflows.approveSelected', { count: selectedIds.length })}</Dialog.Title>
      <Dialog.Description>{t('workflows.batchApprovalDescription')}</Dialog.Description>
      <RequestError error={batch.error} />
      <div className="flex justify-end gap-2">
        <Dialog.Close asChild><Button variant="secondary" disabled={batch.busy}>{t('settings.cancel')}</Button></Dialog.Close>
        <Button disabled={batch.busy || selectedIds.length === 0} onClick={() => void batch.run(async () => {
          await client.approveWorkflowTasks({ taskIds: selectedIds })
          const next = record.kind === 'ready' && record.value.items.find(task => !selectedIds.includes(task.id))
          focusTask.current = next ? next.id : null
          setSelected(new Set())
          setConfirmBatch(false)
          setNotice('batch')
          reload()
        })}>{t('workflows.confirmBatchApproval')}</Button>
      </div>
    </Dialog.Content>
  </section></Dialog.Root>
}
