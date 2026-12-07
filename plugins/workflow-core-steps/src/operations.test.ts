import type { StepContext, WorkflowActions } from '@wrongform/plugin-sdk'
import { expect, test, vi } from 'vitest'
import { aiClassifyStep, generateDocumentStep, notifyStep, webhookStep } from './operations.js'

function scope<Config>(config: Config, actions: Partial<WorkflowActions>, evaluate: (source: string) => unknown = source => source) {
  const unrelated = () => expect.unreachable('Step must use a single authorized action')
  return {
    tenantId: 'tenant', config, now: '2026-03-20T15:30:00Z', evaluate, afterDuration: unrelated, resolveAssignees: unrelated,
    signal: new AbortController().signal, step: { id: 'st_effect', type: 'workflow-core-steps/test', name: { en: 'Effect' }, config: {}, transitions: [] },
    run: { id: 'run', workflowId: 'workflow', workflowVersion: 1, vars: {} },
    submission: { id: 'sub_id', formId: 'form', formVersionId: 'vf1', number: 1, status: 'new', tags: [], assigneeId: null,
      createdAt: '2026-03-20T15:30:00Z', updatedAt: '2026-03-20T15:30:00Z', values: { classified: 'private' } },
    actions: { notify: unrelated, generateDocument: unrelated, postWebhook: unrelated, classify: unrelated, ...actions },
    get services(): never { return unrelated() },
  } satisfies StepContext<Config>
}

test('notification and document steps defer delivery to workflow host', async () => {
  const notify = vi.fn<WorkflowActions['notify']>(async () => true)
  const generateDocument = vi.fn<WorkflowActions['generateDocument']>(async () => false)
  const config = { ...notifyStep.defaultConfig, includePdf: true }
  await expect(notifyStep.enter(scope(config, { notify }))).resolves.toEqual({ complete: { outcome: 'sent' } })
  expect(notify).toHaveBeenCalledExactlyOnceWith(config)
  await expect(generateDocumentStep.enter(scope({ templateId: 'receipt', attachToSubmission: true as const }, { generateDocument })))
    .resolves.toEqual({ complete: { outcome: 'failed' } })
  expect(generateDocument).toHaveBeenCalledExactlyOnceWith({ templateId: 'receipt', attachToSubmission: true })
})

test('webhook sends only selected expressions or the default identifier and passes secret references separately', async () => {
  const postWebhook = vi.fn<WorkflowActions['postWebhook']>(async () => true)
  const url = 'https://example.com/callback'
  await expect(webhookStep.enter(scope({ url }, { postWebhook }))).resolves.toEqual({ complete: { outcome: 'ok' } })
  expect(postWebhook).toHaveBeenLastCalledWith({ url, body: { submissionId: 'sub_id' } })
  await webhookStep.enter(scope({ url, secretRef: 'workflow-key', payload: { count: 'total' } }, { postWebhook }, () => 3))
  expect(postWebhook).toHaveBeenLastCalledWith({ url, secretRef: 'workflow-key', body: { count: 3 } })
  await expect(webhookStep.enter(scope({ url, payload: { count: 'total' } }, { postWebhook }, () => Symbol())))
    .rejects.toThrow('workflow.invalid_webhook_payload')
  expect(postWebhook).toHaveBeenCalledTimes(2)
  expect(webhookStep.configSchema.safeParse({ url: 'https://user:pass@example.com' }).success).toBe(false)
})

test('classifier advertises form labels and propagates transient host errors', async () => {
  expect(aiClassifyStep.outcomes({}, { classificationLabels: ['billing', 'tech'] })).toEqual(['billing', 'tech', 'failed'])
  await expect(aiClassifyStep.enter(scope({}, { classify: async () => 'tech' })))
    .resolves.toEqual({ complete: { outcome: 'tech' } })
  const retryable = new Error('test transient failure')
  await expect(aiClassifyStep.enter(scope({}, { classify: async () => { throw retryable } }))).rejects.toThrow(retryable)
})
