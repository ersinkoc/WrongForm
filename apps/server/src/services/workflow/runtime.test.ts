import { initialRunState } from '@wrongform/workflow-engine'
import type { RunToken } from '@wrongform/workflow-engine'
import { expect, test } from 'vitest'
import type { WorkflowWork } from './dispatch.js'
import { workflowWorkToken } from './runtime.js'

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
