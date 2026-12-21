import { v } from '@oxog/vld'
import { EventConsumers } from '@wrongform/kernel'
import type { SqlExecutor, TransactionalEventHandler } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { registerTeamsDelivery, teamsDeliveryConsumers } from './teams-delivery.js'

const tenantId = 'tnt_' + '0'.repeat(26)
const triggerId = '00000000-0000-0000-0000-000000000000'
const flowId = '11111111-1111-1111-1111-111111111111'
const webhookUrl = 'https://prod-158.api.powerplatform.com/utilities/webhooks/trigger/' + triggerId +
  '/direct/workflows/' + flowId + '/invoke?api-version=1&sp=%2Futilities&sig=fixture_signature'
const now = new Date('2026-12-17T00:00:00Z')
const signal = new AbortController().signal
const submissionId = 'sub_' + '0'.repeat(26)
const taskId = 'wft_' + '1'.repeat(26)
const runId = 'wfr_' + '2'.repeat(26)
const submission = {
  id: 'evt_test', type: 'submission.created', version: 1, tenantId, occurredAt: now.toISOString(), correlationId: 'test',
  actor: { type: 'respondent', id: null }, subject: { type: 'submission', id: submissionId },
  data: { number: 8, values: { answer: 'private-test-answer' }, meta: { email: 'private@example.test' } },
} as const satisfies Parameters<TransactionalEventHandler>[0]

function fixture(settings?: object, stored: string | null = webhookUrl) {
  const consumers = new EventConsumers()
  const content = { query: vi.fn<SqlExecutor['query']>(), emit: vi.fn(async () => submission) }
  const authority = { query: vi.fn<SqlExecutor['query']>(async () => settings ? [{ config: settings }] : []) }
  const secrets = { getWithin: vi.fn(async () => stored) }
  const channel = {
    pluginId: 'notify-teams', name: 'channel', fullName: 'notify-teams/channel',
    configSchema: v.strictObject({ webhookUrl: v.string().min(1) }), recipientSchema: v.literal('channel'),
    send: vi.fn(async () => ({})),
  }
  registerTeamsDelivery({ consumers, secrets, provider: () => channel })
  return {
    channel, authority, content, secrets,
    async deliver(event: Parameters<TransactionalEventHandler>[0]) {
      const [registered] = consumers.match(event.type)
      const handler = registered?.handler ?? expect.unreachable('Expected an outbox consumer')
      expect(teamsDeliveryConsumers).toContain(registered?.id)
      await handler(event, { now, signal, transaction: content, auditTransaction: authority })
    },
  }
}

test('reads the enabled preference and secret in the authority database and projects a response notice', async () => {
  const { deliver, channel, secrets, authority, content } = fixture({ submissionNotices: true })
  await deliver(submission)
  expect(authority.query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('core.effective_tenant_plugins'), [tenantId, 'notify-teams'])
  expect(content.query).not.toHaveBeenCalled()
  expect(secrets.getWithin).toHaveBeenCalledExactlyOnceWith(authority, { tenantId, owner: 'notify-teams', name: 'webhook-url' })
  expect(channel.send).toHaveBeenCalledExactlyOnceWith({
    template: 'submission-created', locale: 'en', data: { submissionId, number: 8 }, to: 'channel',
  }, { webhookUrl }, { tenantId, signal })
})

test.each(['workflow.task.created', 'workflow.task.reassigned'])('projects %s without assignee or private task data', async type => {
  const { deliver, channel } = fixture({ taskNotices: true })
  await deliver({ ...submission, type, subject: { type: 'workflow_task', id: taskId },
    data: { runId, userId: 'private-user', stepId: 'confidential-step' } })
  expect(channel.send).toHaveBeenCalledExactlyOnceWith({
    template: 'task-assigned', locale: 'en', data: { taskId, runId }, to: 'channel',
  }, { webhookUrl }, { tenantId, signal })
})

test('skips inactive tenants and disabled event types before loading the credential', async () => {
  for (const config of [undefined, {}, { taskNotices: true }]) {
    const { deliver, channel, secrets } = fixture(config)
    await deliver(submission)
    expect(channel.send).not.toHaveBeenCalled()
    expect(secrets.getWithin).not.toHaveBeenCalled()
  }
})

test('fails an opted-in event with missing configuration for outbox retry', async () => {
  const { deliver, channel } = fixture({ submissionNotices: true }, null)
  await expect(deliver(submission)).rejects.toMatchObject({ code: 'validation.notification' })
  expect(channel.send).not.toHaveBeenCalled()
})
