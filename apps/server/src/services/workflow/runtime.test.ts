import { createRegistryCatalog, emptySchema, RequestContextStore, WfError } from '@wrongform/kernel'
import { initialRunState } from '@wrongform/workflow-engine'
import type { RunToken } from '@wrongform/workflow-engine'
import { expect, test } from 'vitest'
import { completeWorkflowMemberTask } from './decisions.js'
import { createWorkflowDelegationRoutes } from './delegation.js'
import type { WorkflowWork } from './dispatch.js'
import { completeWorkflowReview } from './review-completion.js'
import { createWorkflowRuntime, workflowWorkToken } from './runtime.js'

const time = '2026-03-20T15:15:00Z'
const token: RunToken = { id: 'tok_1', stepId: 'st_check', status: 'active', enteredAt: time }
const common = { tenantId: 'tenant', runId: 'run', eventId: 'event', occurredAt: time, tokenId: token.id }

test('looks up only matching active step tokens and waiting timer tokens', () => {
  const state = { ...initialRunState(), tokens: [token] }
  const step = { ...common, kind: 'step', stepId: token.stepId } satisfies WorkflowWork
  const timer = { ...common, kind: 'timer', name: 'resume', at: time } satisfies WorkflowWork
  expect(workflowWorkToken(step, state)).toEqual(token)
  expect(workflowWorkToken({ ...step, stepId: 'st_wrong' }, state)).toBeUndefined()
  expect(workflowWorkToken(timer, state)).toBeUndefined()
  const waiting = { ...token, status: 'waiting' } as const
  const waitingState = { ...state, tokens: [waiting] }
  expect(workflowWorkToken(step, waitingState)).toBeUndefined()
  expect(workflowWorkToken(timer, waitingState)).toEqual(waiting)
  expect(workflowWorkToken(timer, { ...state, tokens: [{ ...waiting, join: 'all' }] })).toBeUndefined()
  expect(workflowWorkToken(step, initialRunState())).toBeUndefined()
})

test('fails the run cleanly when prepare() encounters a workflow expression error', async () => {
  const tenantId = 'tnt_01J00000000000000000000001'
  const runId = 'wfr_01J00000000000000000000001'
  const subId = 'sub_01J00000000000000000000001'
  const definition = {
    version: 1, start: 'st_start',
    steps: { st_start: { id: 'st_start', type: 'workflow-core-steps/approval', name: { en: 'Approve' }, config: {}, transitions: [{ on: 'approved', to: '$end' }] } },
    trigger: { kind: 'manual' }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
  }
  const runState = { ...initialRunState(), entries: 1, tokens: [{ id: 'tok_1', stepId: 'st_start', status: 'active' as const, enteredAt: time }] }
  const inputRow = {
    inputKey: 'enter:tok_1',
    input: {
      occurredAt: time,
      input: {
        kind: 'stepResult', tokenId: 'tok_1',
        result: { wait: { tasks: [{ kind: 'approval', title: { en: 'Approve' }, allowedDecisions: ['approved'], allowDelegate: false, assignee: { kind: 'expr', expr: '1 / 0' } }] } },
      },
    },
  }
  let status: string | null = null
  let processed = false
  const tx = {
    emit: async () => {},
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM core.workflow_runs r JOIN core.workflow_versions')) {
        return sql.includes('AS "workflowId"')
          ? [{ workflowId: 'wf_1', submissionId: subId, state: runState, definition }]
          : [{ submissionId: subId, state: runState, definition }]
      }
      if (sql.includes('FROM core.submissions s')) {
        return [{ id: subId, formId: 'frm_1', workspaceId: 'ws_1', versionId: 'fv_1', status: 'new', number: '1', tags: [], assigneeId: null, createdAt: new Date(time), updatedAt: new Date(time), schema: emptySchema('en'), currentStatuses: [], values: {}, classification: null, tenantSettings: {} }]
      }
      if (sql.includes('FROM core.workflow_run_inputs') && sql.includes('processed_at IS NULL')) return [inputRow]
      if (sql.includes('UPDATE core.workflow_runs')) { status = String(params?.[3] ?? ''); return [{ id: runId }] }
      if (sql.includes('UPDATE core.workflow_run_inputs SET processed_at')) { processed = true; return [{ input_key: 'enter:tok_1' }] }
      return []
    },
  }
  const runtime = createWorkflowRuntime({
    outbox: { transaction: async (_origin, run) => run(tx as never) },
    registries: createRegistryCatalog(() => new Set()),
    assign: async () => { throw new WfError('validation.workflow_expression', 'Division by zero') },
    invoke: async () => undefined,
  })
  await runtime({ kind: 'advance', tenantId, runId, eventId: 'evt_1', occurredAt: time }, new AbortController().signal)
  expect(status).toBe('failed')
  expect(processed).toBe(true)
})

test('blocks managers and internal members from reassigning or completing respondent review tasks', async () => {
  const tenantId = 'tnt_01J00000000000000000000001'
  const runId = 'wfr_01J00000000000000000000001'
  const taskId = 'wft_01J00000000000000000000001'
  const subId = 'sub_01J00000000000000000000001'
  const memberId = 'usr_01J00000000000000000000002'
  const now = new Date(time)
  const definition = {
    version: 1, start: 'st_rev',
    steps: { st_rev: { id: 'st_rev', type: 'workflow-core-steps/review', name: { en: 'Review' }, config: {}, transitions: [{ on: 'resubmitted', to: '$end' }] } },
    trigger: { kind: 'manual' }, settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
  }
  const runState = { ...initialRunState(), entries: 1, tokens: [{ id: 'tok_1', stepId: 'st_rev', status: 'waiting' as const, enteredAt: time }] }
  const tx = {
    emit: async () => {},
    query: async (sql: string) => {
      if (sql.includes('FROM core.tenants') && sql.includes('FOR')) return [{ status: 'active' }]
      if (sql.includes('WITH member AS')) return [{ status: 'active', permissions: ['submissions:read', 'workflows:manage'], workspaces: [] }]
      if (sql.includes('SELECT run_id AS "runId" FROM core.workflow_tasks')) return [{ runId }]
      if (sql.includes('FROM core.workflow_runs r JOIN core.workflow_versions')) return [{ submissionId: subId, state: runState, definition }]
      if (sql.includes('FROM core.submissions s')) {
        return [{ id: subId, formId: 'frm_1', workspaceId: 'ws_1', versionId: 'fv_1', status: 'new', number: '1', tags: [], assigneeId: null, createdAt: now, updatedAt: now, schema: emptySchema('en'), currentStatuses: [], values: {}, classification: null, tenantSettings: {} }]
      }
      if (sql.includes('action_token_hash IS NOT NULL')) {
        return [{ tokenId: 'tok_1', stepId: 'st_rev', status: 'open', kind: 'review', assigneeType: 'email', assigneeId: 'hash', dueAt: null, hasPublicAction: false, spec: { allowDelegate: false } }]
      }
      if (sql.includes('FROM core.workflow_tasks') && sql.includes('spec, due_at')) {
        return [{ id: taskId, runId, stepId: 'st_rev', status: 'open', decision: null, comment: null, completedBy: null, completedAt: null, tokenId: 'tok_1', kind: 'review', assigneeType: 'user', assigneeId: memberId, spec: { title: { en: 'Review' }, allowedDecisions: ['resubmitted'], allowDelegate: false }, dueAt: null }]
      }
      return []
    },
  }
  const requests = new RequestContextStore()
  const reassign = createWorkflowDelegationRoutes({
    requests, events: { outbox: { transaction: async (_origin: unknown, run: (sql: typeof tx) => Promise<unknown>) => run(tx) } },
  } as never).find(route => route.operationId === 'reassignWorkflowTask')
  await requests.run({
    tenantId, requestId: 'req_1', actor: { kind: 'user', id: 'usr_01J00000000000000000000001' }, locale: 'en', now,
    permissions: { tenant: new Set(['submissions:read', 'workflows:manage']), workspaces: new Map() },
  }, async () => {
    await expect(reassign?.handler({
      request: new Request(`https://forms.example.test/api/v1/tasks/${taskId}/reassign`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: memberId }),
      }),
      params: { id: taskId }, requestId: 'req_1', clientIp: '127.0.0.1', consumeRateLimit: async () => {},
    } as never)).rejects.toMatchObject({ code: 'workflow.task.not_found' })
  })
  await expect(completeWorkflowMemberTask(tx as never, {
    tenantId, requestId: 'req_1', actor: { kind: 'user', id: memberId }, now, locale: 'en',
    permissions: { tenant: new Set(['submissions:read']), workspaces: new Map() },
  }, tx as never, taskId, { decision: 'resubmitted' }, async () => undefined, new AbortController().signal))
    .rejects.toMatchObject({ code: 'workflow.task.not_found' })
})

test('forwards authority connection when completing a review task on a dedicated database', async () => {
  const tenantId = 'tnt_01J00000000000000000000001'
  const runId = 'wfr_01J00000000000000000000001'
  const taskId = 'wft_01J00000000000000000000001'
  const subId = 'sub_01J00000000000000000000001'
  const now = new Date(time)
  const step = { id: 'st_rev', type: 'workflow-core-steps/review' as const, name: { en: 'Review' }, config: {}, transitions: [{ on: 'resubmitted', to: '$end' as const }] }
  const waiting = { id: 'tok_1', stepId: 'st_rev', status: 'waiting' as const, enteredAt: time }
  let authoritySettings = 0
  let invokeAuthority: unknown
  const contentTx = {
    emit: async () => {},
    query: async (sql: string) => {
      if (sql.includes('FROM core.submissions s')) {
        return [{ id: subId, formId: 'frm_1', workspaceId: 'ws_1', versionId: 'fv_1', status: 'new', number: '1', tags: [], assigneeId: null, createdAt: now, updatedAt: now, schema: emptySchema('en'), currentStatuses: [], values: {}, classification: null, tenantSettings: undefined }]
      }
      if (sql.includes('UPDATE core.workflow_tasks')) {
        return [{ id: taskId, runId, stepId: 'st_rev', status: 'completed', decision: 'resubmitted', comment: null, completedBy: 'rsp_1', completedAt: now }]
      }
      if (sql.includes('SELECT id FROM core.workflow_runs')) return [{ id: runId }]
      if (sql.includes('INSERT INTO core.workflow_run_inputs')) return [{ input_key: 'task:tok_1' }]
      return []
    },
  }
  const authorityTx = {
    query: async (sql: string) => {
      if (sql.includes('SELECT settings FROM core.tenants')) { authoritySettings += 1; return [{ settings: { timezone: 'UTC' } }] }
      return []
    },
  }
  await completeWorkflowReview(
    contentTx as never,
    { runScope: { tenantId, runId }, taskId, token: waiting, step, state: { ...initialRunState(), entries: 1, tokens: [waiting] } },
    subId, 'rsp_1', now, new AbortController().signal,
    async input => { invokeAuthority = input.authority; return { complete: { outcome: 'resubmitted' } } },
    authorityTx as never,
  )
  expect(authoritySettings).toBe(1)
  expect(invokeAuthority).toBe(authorityTx)
})
