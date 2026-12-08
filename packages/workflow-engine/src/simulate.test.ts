import { describe, expect, test } from 'vitest'
import type { WorkflowDefinition } from './definition.js'
import { simulateWorkflow } from './simulate.js'

const startedAt = '2026-03-20T08:00:00.000Z'
const financeAt = '2026-03-20T09:00:00.000Z'
const operationsAt = '2026-03-20T11:00:00.000Z'
const finance = 'st_finance'
const operations = 'st_operations'
const branches = [finance, operations] as const
const done = { complete: { outcome: 'done' } } as const
const definition: WorkflowDefinition = {
  version: 1, start: 'st_fork', trigger: { kind: 'manual' },
  settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
  steps: {
    st_fork: { id: 'st_fork', type: 'test-steps/parallel', name: { en: 'Start reviews' }, config: {}, transitions: [] },
    st_finance: { id: finance, type: 'test-steps/approval', name: { en: 'Finance' }, config: {}, transitions: [{ on: 'done', to: 'st_join' }] },
    st_operations: { id: operations, type: 'test-steps/approval', name: { en: 'Operations' }, config: {}, transitions: [{ on: 'done', to: 'st_join' }] },
    st_join: { id: 'st_join', type: 'test-steps/join', name: { en: 'Join' }, config: {}, transitions: [{ on: 'done', to: '$end' }] },
  },
}

function run(until: string, mode: 'all' | 'any' = 'all') {
  return simulateWorkflow(definition, { startedAt, until, evaluate: () => true,
    enter(step) {
      switch (step.id) {
        case 'st_fork': return { result: { fork: { branches } } }
        case 'st_join': return { result: { join: { branches, mode } } }
        default: return { result: { wait: {} }, resume: { at: step.id === finance ? financeAt : operationsAt, result: done } }
      }
    },
  })
}

describe('simulateWorkflow', () => {
  test('advances only due decisions and joins parallel work using the same clock, deterministically', async () => {
    const waiting = await run(financeAt)
    expect(waiting.state.history.map(step => [step.stepId, step.at])).toEqual([['st_fork', startedAt], [finance, financeAt]])
    expect(waiting.nextAt).toBe(operationsAt)
    expect(waiting.state.outcome).toBeUndefined()
    const finished = await run(operationsAt)
    expect(finished.state.history.map(step => [step.stepId, step.at])).toEqual([['st_fork', startedAt], [finance, financeAt], [operations, operationsAt], ['st_join', operationsAt]])
    expect(finished.state.outcome).toBe('completed')
    expect(finished.nextAt).toBeUndefined()
    expect(await run(operationsAt)).toEqual(finished)
  })

  test('drops queued work for a branch cancelled by the first completed branch', async () => {
    const result = await run(operationsAt, 'any')
    expect(result.state.history.map(step => step.stepId)).toEqual(['st_fork', finance, 'st_join'])
    expect(result.state.outcome).toBe('completed')
    expect(result.nextAt).toBeUndefined()
  })

  test('keeps unscheduled human decisions waiting without claiming a completion', async () => {
    const result = await simulateWorkflow(definition, { startedAt, until: operationsAt, evaluate: () => true,
      enter: step => step.id === 'st_fork' ? { result: { fork: { branches } } } : { result: { wait: {} } },
    })
    expect(result.state.tokens.map(step => [step.stepId, step.status])).toEqual([[finance, 'waiting'], [operations, 'waiting']])
    expect(result.state.outcome).toBeUndefined()
    expect(result.nextAt).toBeUndefined()
  })

  test('anchors expressions to the time of each step and rejects an invalid or backward clock', async () => {
    const scenario = {
      startedAt, until: financeAt, enter: () => ({ result: done }),
      evaluate: (_source: string, _state: unknown, now: string) => now === startedAt,
    }
    expect((await simulateWorkflow({ ...definition, condition: '$now' }, scenario)).state.history[0]?.at).toBe(startedAt)
    await expect(simulateWorkflow(definition, { ...scenario, until: 'invalid' })).rejects.toThrow(RangeError)
    await expect(simulateWorkflow(definition, { ...scenario, startedAt: operationsAt })).rejects.toThrow(RangeError)
    await expect(simulateWorkflow(definition, { ...scenario,
      enter: () => ({ result: { wait: {} }, resume: { at: '2026-03-19T08:00:00.000Z', result: done } }),
    })).rejects.toThrow(RangeError)
  })
})
