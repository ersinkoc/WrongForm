import { v } from '@oxog/vld'
import { EventConsumers } from '@wrongform/kernel'
import type { PermissionSet, SqlExecutor, TransactionalEventHandler } from '@wrongform/kernel'
import type { RunState, WorkflowDefinition } from '@wrongform/workflow-engine'
import { expect, test, vi } from 'vitest'
import { acceptWorkflowInput } from './dispatch.js'
import { currentWorkflowRun } from './runtime.js'
import { registerWorkflowTeamsDelivery, workflowTeamsConsumer } from './teams-action.js'
import { requireTenantJobPermissions } from '../tenancy/job-identity.js'

vi.mock('./runtime.js', () => ({ currentWorkflowRun: vi.fn(), resultAlreadyQueued: vi.fn(async () => false) }))
vi.mock('./dispatch.js', () => ({ acceptWorkflowInput: vi.fn() }))
vi.mock('../tenancy/job-identity.js', () => ({ requireTenantJobPermissions: vi.fn() }))

const tenantId = 'tnt_' + '0'.repeat(26)
const runId = 'wfr_' + '2'.repeat(26)
const publisherId = 'usr_' + '3'.repeat(26)
const workspaceId = 'wsp_' + '4'.repeat(26)
const submissionId = 'sub_' + '0'.repeat(26)
const webhookUrl = 'https://prod-158.api.powerplatform.com/utilities/webhooks/trigger/00000000-0000-0000-0000-000000000000' +
  '/direct/workflows/11111111-1111-1111-1111-111111111111/invoke?api-version=1&sp=%2Futilities&sig=fixture_signature'
const now = new Date('2026-12-17T00:00:00Z')
const signal = new AbortController().signal
const state = {
  tokens: [{ id: 'tok_1', stepId: 'notify_step', status: 'active', enteredAt: now.toISOString() }],
  forks: [], history: [], vars: {}, entries: 0,
} satisfies RunState
const definition = {
  version: 1, trigger: { kind: 'manual' }, start: 'notify_step',
  steps: { notify_step: { id: 'notify_step', type: 'workflow-core-steps/notify', name: { en: 'Notify' },
    config: { channel: 'teams', template: 'workflow', recipients: [] }, transitions: [] } },
  settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
} satisfies WorkflowDefinition
const event = {
  id: 'evt_test', type: 'core.workflow.teams_requested', version: 1, tenantId, occurredAt: now.toISOString(), correlationId: 'test',
  actor: { type: 'respondent', id: null }, subject: { type: 'workflow_run', id: runId }, data: { tokenId: 'tok_1' },
} as const satisfies Parameters<TransactionalEventHandler>[0]

function fixture(options?: { readonly grants?: PermissionSet; readonly config?: Record<string, unknown> }) {
  vi.mocked(currentWorkflowRun).mockResolvedValue({
    submissionId, state, definition: { ...definition, steps: { notify_step:
      { ...definition.steps.notify_step, ...(options?.config && { config: options.config }) } } },
  })
  const database = { withPlatform: vi.fn() }
  const transaction = { query: vi.fn<SqlExecutor['query']>(async () => [{ publisher: publisherId, workspaceId }]),
    emit: vi.fn(async () => event) }
  const authority = { query: vi.fn<SqlExecutor['query']>(async (statement: string) =>
    statement.includes('FROM core.workspaces') ? [{ id: workspaceId }]
      : statement.includes('core.effective_tenant_plugins') ? [{ config: { submissionNotices: true, taskNotices: false } }] : []) }
  const secrets = { getWithin: vi.fn(async () => webhookUrl) }
  const send = vi.fn(async () => ({}))
  const grants = options?.grants ?? {
    tenant: new Set(['plugins:manage'] as const),
    workspaces: new Map([[workspaceId, new Set(['submissions:read', 'workflows:manage'] as const)]]),
  }
  vi.mocked(requireTenantJobPermissions).mockResolvedValue(grants)
  const consumers = new EventConsumers()
  registerWorkflowTeamsDelivery(consumers, database, { secrets, provider: () => ({
    pluginId: 'notify-teams', name: 'channel', fullName: 'notify-teams/channel',
    configSchema: v.strictObject({ webhookUrl: v.string().min(1) }), recipientSchema: v.literal('channel'), send,
  }) })
  return {
    authority, send, secrets,
    async deliver() {
      const [registered] = consumers.match(event.type)
      const handler = registered?.handler ?? expect.unreachable('Expected an outbox consumer')
      expect(registered?.id).toBe(workflowTeamsConsumer)
      await handler(event, { now, signal, transaction, auditTransaction: authority })
    },
  }
}

test('delivers the workflow notice through the teams channel when current publisher authority holds', async () => {
  const { deliver, send } = fixture()
  await deliver()
  expect(requireTenantJobPermissions).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(),
    { tenantId, actor: { kind: 'user', id: publisherId }, requestId: 'evt_test', now }, expect.anything())
  expect(send).toHaveBeenCalledExactlyOnceWith({
    template: 'workflow-notice', locale: 'en', data: { runId, submissionId }, to: 'channel',
  }, { webhookUrl }, { tenantId, signal })
  expect(acceptWorkflowInput).toHaveBeenCalledExactlyOnceWith(expect.anything(), { tenantId, runId }, 'enter:tok_1', {
    occurredAt: now.toISOString(), input: { kind: 'stepResult', tokenId: 'tok_1', result: { complete: { outcome: 'sent' } } },
  })
})

test('fails closed without current publisher authority and never loads the secret', async () => {
  const { deliver, send, secrets } = fixture({ grants: { tenant: new Set(['submissions:read'] as const), workspaces: new Map() } })
  await deliver()
  expect(send).not.toHaveBeenCalled()
  expect(secrets.getWithin).not.toHaveBeenCalled()
  expect(acceptWorkflowInput).toHaveBeenCalledExactlyOnceWith(expect.anything(), { tenantId, runId }, 'enter:tok_1', {
    occurredAt: now.toISOString(), input: { kind: 'stepResult', tokenId: 'tok_1', result: { complete: { outcome: 'failed' } } },
  })
})

test('ignores requests whose step is not a teams notify step', async () => {
  const { deliver, send } = fixture({ config: { channel: 'slack', template: 'workflow', recipients: [] } })
  await deliver()
  expect(send).not.toHaveBeenCalled()
  expect(acceptWorkflowInput).not.toHaveBeenCalled()
})
