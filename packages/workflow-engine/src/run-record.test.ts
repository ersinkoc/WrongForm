import { expect, test } from 'vitest'
import { responseWorkflowsSchema, workflowRunAcceptedSchema, workflowTaskDecisionSchema, workflowTaskListSchema } from './run-record.js'

const runId = 'wfr_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const workflowId = 'wfl_01ARZ3NDEKTSV4RRFFQ69G5FAW'
const taskId = 'wft_01ARZ3NDEKTSV4RRFFQ69G5FAX'
const startedAt = '2026-03-20T15:15:00Z'

test('parses recent runs and available manual workflow summaries', () => {
  const item = { id: runId, workflowId, name: 'Expense approval', version: 1, status: 'waiting', startedAt, completedAt: null }
  const value = { runs: [item], available: [{ id: workflowId, name: item.name }] }
  expect(responseWorkflowsSchema.parse(value)).toEqual(value)
  expect(workflowRunAcceptedSchema.parse({ id: runId })).toEqual({ id: runId })
  expect(workflowRunAcceptedSchema.safeParse({ id: workflowId }).success).toBe(false)
  expect(responseWorkflowsSchema.safeParse({ ...value, runs: [{ ...item, version: 0 }] }).success).toBe(false)
})

test('parses member task decisions and optional JSON field changes', () => {
  const task = { id: taskId, runId, submissionId: 'response', formId: 'form', name: 'Expense approval', title: { en: 'Review' },
    allowedDecisions: ['approved', 'rejected'], requireComment: 'onReject', createdAt: startedAt }
  expect(workflowTaskListSchema.parse({ items: [task] })).toEqual({ items: [task] })
  expect(workflowTaskDecisionSchema.parse({ decision: 'rejected', comment: '  Needs a receipt.  ' }))
    .toEqual({ decision: 'rejected', comment: 'Needs a receipt.' })
  expect(workflowTaskDecisionSchema.parse({ decision: 'approved', values: { amount: 5 } })).toEqual({ decision: 'approved', values: { amount: 5 } })
  expect(workflowTaskDecisionSchema.safeParse({ decision: 'approved', values: 'wrong' }).success).toBe(false)
  expect(workflowTaskListSchema.safeParse({ items: [{ ...task, id: runId }] }).success).toBe(false)
})
