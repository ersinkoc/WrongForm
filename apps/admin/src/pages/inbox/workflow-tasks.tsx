import type { WorkflowTaskDecision, WorkflowTaskList } from '@wrongform/sdk'
import { Button, Card, Field, Select, Skeleton, Textarea } from '@wrongform/ui'
import { useCallback, useState } from 'react'
import { RequestError, useAction, useApi, useResource } from '../../api.js'
import { useMessages } from '../../i18n.js'
import { formResponsePath, Link } from '../../router.js'
import { TaskDelegation } from './task-delegation.js'

type Task = WorkflowTaskList['items'][number]
const decisionLabels = {
  approved: 'workflows.decisionApprove',
  rejected: 'workflows.decisionReject',
  changes_requested: 'workflows.decisionChanges',
  done: 'workflows.decisionDone',
  resubmitted: 'workflows.decisionResubmitted',
} as const

function TaskDecisionForm({ task, showResponse, onDecision, onTransferred }: {
  readonly task: Task; readonly showResponse: boolean; readonly onDecision: () => void; readonly onTransferred: () => void
}) {
  const { t, locale } = useMessages()
  const client = useApi()
  const [decision, choose] = useState<WorkflowTaskDecision['decision']>()
  const [comment, setComment] = useState('')
  const action = useAction()
  const requiresComment = task.requireComment === 'always' || (task.requireComment === 'onReject' && decision === 'rejected')
  const title = task.title[locale] ?? task.title.en ?? Object.values(task.title)[0] ?? task.name
  return <Card className="grid gap-3">
    <div className="grid gap-1">
      <h3 className="font-semibold">{title}</h3>
      {task.name !== title && <p className="m-0 text-sm text-(--wf-color-muted)">{task.name}</p>}
      {showResponse && <Link className="w-fit text-sm font-medium underline underline-offset-2" href={formResponsePath(task.formId, task.submissionId)}>
        {task.formTitle && <>{task.formTitle} · </>}
        {task.responseNumber === undefined ? t('workflows.openTaskResponse') : t('inbox.row', { number: task.responseNumber })}
      </Link>}
      {task.remindedAt && <p className="m-0 text-sm text-(--wf-color-muted)">{t('workflows.taskReminder', {
        date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(task.remindedAt)),
      })}</p>}
      {task.dueAt && <p className="m-0 text-sm text-(--wf-color-muted)">{t('workflows.taskDue', {
        date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(task.dueAt)),
      })}</p>}
    </div>
    <form className="grid gap-3" onSubmit={event => {
      event.preventDefault()
      if (!decision || (requiresComment && !comment.trim())) return
      void action.run(async () => {
        await client.completeWorkflowTask(task.id, { decision, ...(comment.trim() && { comment: comment.trim() }) })
        onDecision()
      })
    }}>
      <Field label={t('workflows.taskDecision')}>{control => <Select triggerProps={control} disabled={action.busy} value={decision ?? ''}
        placeholder={t('workflows.chooseDecision')} options={task.allowedDecisions.map(value => ({ value, label: t(decisionLabels[value]) }))}
        onValueChange={value => choose(task.allowedDecisions.find(option => option === value))} />}</Field>
      <Field label={t('workflows.taskComment')} required={requiresComment}>{control => <Textarea {...control} rows={2} maxLength={4000}
        value={comment} disabled={action.busy} onChange={event => setComment(event.currentTarget.value)} />}</Field>
      <RequestError error={action.error} />
      <div className="flex flex-wrap justify-end gap-2">
        {task.canDelegate && <TaskDelegation id={task.id} onTransferred={onTransferred} />}
        <Button type="submit" disabled={action.busy || !decision || (requiresComment && !comment.trim())}>
          {t('workflows.confirmDecision')}
        </Button>
      </div>
    </form>
  </Card>
}

export function WorkflowTasks({ submissionId }: { readonly submissionId?: string }) {
  const client = useApi()
  const { t } = useMessages()
  const [notice, setNotice] = useState<'decision' | 'transfer'>()
  const load = useCallback((signal: AbortSignal) => client.myWorkflowTasks(submissionId, signal), [client, submissionId])
  const [record, reload] = useResource(load)
  if (record.kind === 'loading') return <div role="status" aria-label={t('app.loading')}><Skeleton className="h-28 rounded-2xl" /></div>
  if (record.kind === 'error') return <div className="grid justify-items-start gap-2">
    <RequestError error={record.error} /><Button variant="secondary" onClick={reload}>{t('app.retry')}</Button>
  </div>
  return <section className="grid gap-3">
    <div className="flex items-center justify-between gap-3">
      {submissionId && <h3 className="font-semibold">{t('workflows.myTasks')}</h3>}
      <Button variant="secondary" onClick={reload}>{t('workflows.refreshTasks')}</Button>
    </div>
    {notice && <p role="status" className="text-sm text-(--wf-color-muted)">
      {t(notice === 'decision' ? 'workflows.decisionSaved' : 'workflows.delegated')}
    </p>}
    {record.value.items.length > 0 ? record.value.items.map(task => <TaskDecisionForm key={task.id} task={task} showResponse={submissionId === undefined} onDecision={() => { setNotice('decision'); reload() }}
      onTransferred={() => { setNotice('transfer'); reload() }} />) : <p className="text-sm text-(--wf-color-muted)">{t(submissionId ? 'workflows.noTasks' : 'workflows.noOrganizationTasks')}</p>}
  </section>
}
