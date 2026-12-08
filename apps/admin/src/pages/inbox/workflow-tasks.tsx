import type { WorkflowTaskDecision, WorkflowTaskFilters, WorkflowTaskList } from '@wrongform/sdk'
import { Badge, Button, Card, Field, Select, Skeleton, Textarea } from '@wrongform/ui'
import { useCallback, useState } from 'react'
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
      <h3 className="font-semibold">{taskTitle(task, locale)}</h3>
      <TaskResponseLink task={task} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Badge>{t(decisionLabels[completion.decision])}</Badge>
      <time dateTime={completion.at} className="text-sm text-(--wf-color-muted)">{date}</time>
    </div>
  </Card>
}

function TaskDecisionForm({ task, showResponse, onDecision, onTransferred }: {
  readonly task: Task; readonly showResponse: boolean; readonly onDecision: () => void; readonly onTransferred: () => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [decision, choose] = useState<WorkflowTaskDecision['decision']>()
  const [comment, setComment] = useState('')
  const [editing, setEditing] = useState(false)
  const action = useAction()
  const requiresComment = task.requireComment === 'always' || (task.requireComment === 'onReject' && decision === 'rejected')
  const title = taskTitle(task, locale)
  const canSubmit = !!decision && (!requiresComment || !!comment.trim())
  async function submit(values?: Record<string, unknown>, etag?: string) {
    if (!decision || !canSubmit) return
    await client.completeWorkflowTask(task.id, { decision, ...(comment.trim() && { comment: comment.trim() }),
      ...(values && Object.keys(values).length && { values }) }, undefined, etag)
  }
  const controls = (busy: boolean) => <>
    <Field label={t('workflows.taskDecision')}>{control => <Select triggerProps={control} disabled={busy} value={decision ?? ''}
      placeholder={t('workflows.chooseDecision')} options={task.allowedDecisions.map(value => ({ value, label: t(decisionLabels[value]) }))}
      onValueChange={value => choose(task.allowedDecisions.find(option => option === value))} />}</Field>
    <Field label={t('workflows.taskComment')} required={requiresComment}>{control => <Textarea {...control} rows={2} maxLength={4000}
      value={comment} disabled={busy} onChange={event => setComment(event.currentTarget.value)} />}</Field>
  </>
  return <Card className="grid gap-3">
    <div className="grid gap-1">
      <h3 className="font-semibold">{title}</h3>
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
      if (!canSubmit) return
      void action.run(async () => { await submit(); onDecision() })
    }}>
      {controls(action.busy)}
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        {task.canDelegate && <TaskDelegation id={task.id} onTransferred={onTransferred} />}
        <Button type="submit" disabled={action.busy || !canSubmit}>{t('workflows.confirmDecision')}</Button>
      </div>
    </form>}
  </Card>
}

export function WorkflowTasks({ submissionId }: { readonly submissionId?: string }) {
  const client = useApi()
  const { t } = useMessages()
  const [notice, setNotice] = useState<'decision' | 'transfer'>()
  const [filters, setFilters] = useState<WorkflowTaskFilters>({})
  const [selectedForm, setSelectedForm] = useState<{ value: string; label: string }>()
  const load = useCallback((signal: AbortSignal) =>
    client.myWorkflowTasks(submissionId, signal, submissionId === undefined ? filters : undefined), [client, submissionId, filters])
  const [record, reload] = useResource(load)
  const status = filters.status ?? 'open'
  const formOptions = record.kind === 'ready' ? (record.value.forms ?? []).map(form => ({ value: form.id, label: form.title })) : []
  if (selectedForm && !formOptions.some(option => option.value === selectedForm.value)) formOptions.push(selectedForm)
  const filtered = filters.formId !== undefined || filters.deadline !== undefined
  function applyFilters(next: WorkflowTaskFilters) {
    setFilters(next)
    setNotice(undefined)
    reload()
  }
  return <section className="grid gap-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      {submissionId ? <h3 className="font-semibold">{t('workflows.myTasks')}</h3> : <>
        <div className="inline-flex items-center gap-1 rounded-xl border border-(--wf-color-border) p-1" role="group" aria-label={t('workflows.taskStatus')}>
          {(['open', 'completed'] as const).map(value => <Button key={value} type="button" aria-pressed={status === value}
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
      <Button variant="secondary" onClick={reload}>{t('workflows.refreshTasks')}</Button>
    </div>
    {notice && <p role="status" className="text-sm text-(--wf-color-muted)">
      {t(notice === 'decision' ? 'workflows.decisionSaved' : 'workflows.delegated')}
    </p>}
    {record.kind === 'loading' && <div role="status" aria-label={t('app.loading')}><Skeleton className="h-28 rounded-2xl" /></div>}
    {record.kind === 'error' && <div className="grid justify-items-start gap-2">
      <RequestError error={record.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
    </div>}
    {record.kind === 'ready' && (record.value.items.length > 0
      ? record.value.items.map(task => task.completion ? <CompletedTask key={task.id} task={task} />
        : <TaskDecisionForm key={task.id} task={task} showResponse={submissionId === undefined} onDecision={() => { setNotice('decision'); reload() }}
          onTransferred={() => { setNotice('transfer'); reload() }} />)
      : <p className="text-sm text-(--wf-color-muted)">{t(submissionId ? 'workflows.noTasks' : filtered ? 'workflows.noMatchingTasks'
        : status === 'completed' ? 'workflows.noCompletedTasks' : 'workflows.noOrganizationTasks')}</p>)}
  </section>
}
