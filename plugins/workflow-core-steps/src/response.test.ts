import type { StepContext, SubmissionDetail, SubmissionsFacade, WorkflowRecipient } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { assignStep, setStatusStep, setTagsStep, setValuesStep } from './response.js'

const submission: SubmissionDetail = {
  id: 'submission', formId: 'form', formVersionId: 'version', number: 1, status: 'new',
  tags: ['old', 'keep'], assigneeId: null, createdAt: '2026-03-20T08:00:00Z', updatedAt: '2026-03-20T08:00:00Z',
  values: { reason: 'Existing' }, meta: {},
}
const done = { complete: { outcome: 'done' } }

function scope<Config>(config: Config, evaluate: (expr: string) => unknown = () => undefined,
  recipients: readonly WorkflowRecipient[] = []) {
  const unrelated = () => expect.unreachable('Response update must avoid unrelated services')
  const update = vi.fn<SubmissionsFacade['update']>(async () => submission)
  const context: StepContext<Config> = {
    tenantId: 'tenant', config, now: '2026-03-20T09:00:00Z', evaluate, afterDuration: unrelated,
    signal: new AbortController().signal, step: { id: 'st_human', type: 'workflow-core-steps/test', name: { en: 'Update' }, config: {}, transitions: [] },
    run: { id: 'run', workflowId: 'workflow', workflowVersion: 1, vars: {} },
    submission, resolveAssignees: async () => recipients,
    get actions(): never { return unrelated() },
    services: {
      submissions: { update, get: unrelated, list: unrelated, addNote: unrelated },
      get notify(): never { return unrelated() }, get documents(): never { return unrelated() },
      get ai(): never { return unrelated() }, get net(): never { return unrelated() }, get secrets(): never { return unrelated() },
    },
  }
  return { context, update }
}

test('updates status and applies removal before insertion without duplicating tags', async () => {
  const status = scope({ status: 'complete' })
  await expect(setStatusStep.enter(status.context)).resolves.toEqual(done)
  expect(status.update).toHaveBeenCalledExactlyOnceWith(submission.id, { status: 'complete' })

  const tags = scope({ add: ['new', 'old', 'keep'], remove: ['old'] })
  await expect(setTagsStep.enter(tags.context)).resolves.toEqual(done)
  expect(tags.update).toHaveBeenCalledExactlyOnceWith(submission.id, { tags: ['keep', 'new', 'old'] })

  const preserved = scope({ add: ['keep'], remove: [] })
  await expect(setTagsStep.enter(preserved.context)).resolves.toEqual(done)
  expect(preserved.update).not.toHaveBeenCalled()
})

test('applies all evaluated values once, without submitting undefined or non-JSON values', async () => {
  const valid = scope({ values: { reason: 'text', count: 'total' } }, expr => expr === 'text' ? 'Updated' : 3)
  await expect(setValuesStep.enter(valid.context)).resolves.toEqual(done)
  expect(valid.update).toHaveBeenCalledExactlyOnceWith(submission.id, { values: { reason: 'Updated', count: 3 } })

  const invalid = scope({ values: { reason: 'text', count: 'total' } }, expr => expr === 'text' ? 'Updated' : new Map())
  await expect(setValuesStep.enter(invalid.context)).rejects.toThrow('workflow.invalid_values')
  expect(invalid.update).not.toHaveBeenCalled()
})

test('assigns the response only when exactly one active organization account was resolved', async () => {
  const config = { assignee: { kind: 'submitter' } } as const
  const valid = scope(config, undefined, [{ kind: 'user', userId: 'user' }])
  await expect(assignStep.enter(valid.context)).resolves.toEqual(done)
  expect(valid.update).toHaveBeenCalledExactlyOnceWith(submission.id, { assigneeId: 'user' })

  for (const recipients of [[], [{ kind: 'email', email: 'external@example.com' }], [
    { kind: 'user', userId: 'one' }, { kind: 'user', userId: 'two' },
  ]] satisfies WorkflowRecipient[][]) {
    const invalid = scope(config, undefined, recipients)
    await expect(assignStep.enter(invalid.context)).rejects.toThrow('workflow.invalid_assignee')
    expect(invalid.update).not.toHaveBeenCalled()
  }
})
