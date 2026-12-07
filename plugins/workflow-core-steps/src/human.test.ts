import type { StepContext, TaskRecord } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { approvalStep, reviewStep, taskStep } from './human.js'

function scope<Config>(config: Config): StepContext<Config> {
  const unrelated = () => expect.unreachable('Human step must return effects without using unrelated services')
  return {
    tenantId: 'tenant', config, now: '2026-03-20T15:30:00Z', evaluate: unrelated, afterDuration: unrelated, resolveAssignees: unrelated,
    signal: new AbortController().signal, step: { id: 'st_human', type: 'workflow-core-steps/test', name: { en: 'Decision' }, config: {}, transitions: [] },
    run: { id: 'run', workflowId: 'workflow', workflowVersion: 1, vars: {} },
    get actions(): never { return unrelated() }, get services(): never { return unrelated() }, get submission(): never { return unrelated() },
  }
}

function task(id: string, decision: string | null, status: TaskRecord['status'] = decision === null ? 'open' : 'completed'): TaskRecord {
  return { id, runId: 'run', stepId: 'st_human', status, decision, comment: null, completedBy: null, completedAt: null }
}

const approved = { complete: { outcome: 'approved' } }
const rejected = { complete: { outcome: 'rejected' } }
const changes = { complete: { outcome: 'changes_requested' } }
const first = task('first', 'approved')
const second = task('second', 'approved')
const waiting = task('third', null)
const denied = task('second', 'rejected')

test('creates an approval task for each assignee with edition, delegation and SLA settings', async () => {
  const assignees = [{ kind: 'role', roleKey: 'finance', mode: 'each' }, { kind: 'submitter' }] as const
  const sla = { dueIn: 'PT8H', onTimeout: 'outcome' } as const
  const context = scope({ assignees: [...assignees], mode: 'all' as const, editableKeys: ['reason'], requireComment: 'onReject' as const, allowDelegate: true, sla })
  await expect(approvalStep.enter(context)).resolves.toEqual({ wait: { tasks: assignees.map(assignee => ({
    kind: 'approval', assignee, title: { en: 'Decision' }, allowedDecisions: ['approved', 'rejected', 'changes_requested'],
    allowDelegate: true, form: { editableKeys: ['reason'], requireComment: 'onReject' }, sla,
  })) } })
  expect(approvalStep.configSchema.safeParse({ ...context.config, sla: { ...sla, dueIn: 'P1Y' } }).success).toBe(false)
})

test('applies first-decision, unanimous and quorum policies', async () => {
  const context = approvalStep.defaultConfig
  await expect(approvalStep.onTaskCompleted(scope({ ...context, mode: 'any' }), first, [first, waiting])).resolves.toEqual(approved)
  await expect(approvalStep.onTaskCompleted(scope({ ...context, mode: 'all' }), first, [first, waiting])).resolves.toBeUndefined()
  await expect(approvalStep.onTaskCompleted(scope({ ...context, mode: 'all' }), second, [first, second, task('old', null, 'escalated')])).resolves.toEqual(approved)
  await expect(approvalStep.onTaskCompleted(scope({ ...context, mode: 'all' }), denied, [first, denied, waiting])).resolves.toEqual(rejected)
  const quorum = scope({ ...context, mode: { quorum: 2 } })
  await expect(approvalStep.onTaskCompleted(quorum, denied, [first, denied, waiting])).resolves.toBeUndefined()
  await expect(approvalStep.onTaskCompleted(quorum, denied, [first, denied, task('old', null, 'cancelled')])).resolves.toEqual(rejected)
  await expect(approvalStep.onTaskCompleted(quorum, second, [first, second, waiting])).resolves.toEqual(approved)
  const returned = task('third', 'changes_requested')
  await expect(approvalStep.onTaskCompleted(quorum, returned, [first, denied, returned])).resolves.toEqual(changes)
  await expect(approvalStep.onTaskCompleted(quorum, waiting, [first, waiting])).resolves.toBeUndefined()
})

test('review requests editable fields for the respondent and task carries a checklist', async () => {
  const review = scope({ ...reviewStep.defaultConfig, keys: ['reason'] })
  await expect(reviewStep.enter(review)).resolves.toEqual({ wait: { tasks: [{
    kind: 'review', title: { en: 'Decision' }, assignee: { kind: 'submitter' }, instructions: review.config.message,
    form: { editableKeys: ['reason'] }, allowedDecisions: ['resubmitted'], allowDelegate: false,
  }] } })
  const context = scope({ ...taskStep.defaultConfig, checklist: [{ en: 'Check the receipt' }] })
  await expect(taskStep.enter(context)).resolves.toEqual({ wait: { tasks: [{
    kind: 'task', title: { en: 'Decision' }, assignee: context.config.assignee, checklist: context.config.checklist,
    allowedDecisions: ['done'], allowDelegate: true,
  }] } })
  await expect(reviewStep.onTaskCompleted(review, task('response', 'resubmitted'))).resolves.toEqual({ complete: { outcome: 'resubmitted' } })
  await expect(taskStep.onTaskCompleted(context, task('not-done', 'rejected'))).resolves.toBeUndefined()
  await expect(taskStep.onTaskCompleted(context, task('finished', 'done'))).resolves.toEqual({ complete: { outcome: 'done' } })
})

test('timeout requires the explicit outcome policy and a matching timer', async () => {
  const reminder = { name: 'remind' }
  const timeout = { name: 'timeout' }
  const review = scope({ ...reviewStep.defaultConfig, sla: { dueIn: 'PT2H', onTimeout: 'outcome' as const } })
  await expect(reviewStep.onTimer(review, timeout)).resolves.toEqual({ complete: { outcome: 'timeout' } })
  await expect(reviewStep.onTimer(review, reminder)).resolves.toBeUndefined()
  await expect(taskStep.onTimer(scope(taskStep.defaultConfig), timeout)).resolves.toBeUndefined()
  expect(taskStep.outcomes(taskStep.defaultConfig)).toEqual(['done'])
  expect(reviewStep.outcomes(review.config)).toEqual(['resubmitted', 'timeout'])
})
