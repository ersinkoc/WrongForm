import type { StepContext } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { conditionStep, joinStep, parallelStep, waitStep } from './control.js'

const now = '2026-03-20T15:30:00Z'

function scope<Config>(config: Config, transitions: StepContext<Config>['step']['transitions'] = [],
  evaluate: (source: string) => unknown = source => source === 'yes'): StepContext<Config> {
  const unrelated = () => expect.unreachable('Control step must use only the deterministic workflow context')
  const base = {
    tenantId: 'tenant', config, now, evaluate, resolveAssignees: unrelated, signal: new AbortController().signal,
    step: { id: 'st_current', type: 'workflow-core-steps/test', name: { en: 'Control' }, config: {}, transitions },
    run: { id: 'run', workflowId: 'workflow', workflowVersion: 1, vars: {} },
    afterDuration(duration: string) {
      if (duration !== 'PT2H') throw new RangeError('workflow.invalid_duration')
      return '2026-03-20T17:30:00.000Z'
    },
  } satisfies Omit<StepContext<Config>, 'actions' | 'services' | 'submission'>
  return { ...base, get actions(): never { return unrelated() }, get services(): never { return unrelated() }, get submission(): never { return unrelated() } }
}

test('condition selects true only when a configured true transition is eligible', async () => {
  const transitions = [{ on: 'true', to: 'st_a', when: 'no' }, { on: 'true', to: 'st_b', when: 'yes' },
    { on: 'false', to: 'st_c' }]
  await expect(conditionStep.enter(scope({}, transitions))).resolves.toEqual({ complete: { outcome: 'true' } })
  await expect(conditionStep.enter(scope({}, transitions, () => false))).resolves.toEqual({ complete: { outcome: 'false' } })
  await expect(conditionStep.enter(scope({}, [{ on: 'true', to: 'st_a' }]))).resolves.toEqual({ complete: { outcome: 'true' } })
})

test('parallel and join return typed branch controls and reject duplicate branches', async () => {
  const branches = ['st_a', 'st_b']
  await expect(parallelStep.enter(scope({ branches }))).resolves.toEqual({ fork: { branches } })
  await expect(joinStep.enter(scope({ branches, mode: 'any' as const }))).resolves.toEqual({ join: { branches, mode: 'any' } })
  expect(parallelStep.configSchema.safeParse({ branches: ['st_a', 'st_a'] }).success).toBe(false)
  expect(joinStep.configSchema.safeParse({ mode: 'all', branches: ['st_a', 'missing_prefix'] }).success).toBe(false)
})

test('wait creates a single named timer, completes at or before now and rejects malformed deadlines', async () => {
  const future = '2026-03-20T17:30:00.000Z'
  await expect(waitStep.enter(scope({ duration: 'PT2H' }))).resolves.toEqual({ wait: { timers: [{ name: 'resume', at: future }] } })
  const expression = scope({ until: 'deadline' }, [], () => future)
  await expect(waitStep.enter(expression)).resolves.toEqual({ wait: { timers: [{ name: 'resume', at: future }] } })
  await expect(waitStep.onTimer(expression, { name: 'other' })).resolves.toBeUndefined()
  await expect(waitStep.onTimer(expression, { name: 'resume' })).resolves.toEqual({ complete: { outcome: 'done' } })
  await expect(waitStep.enter(scope({ until: 'deadline' }, [], () => now))).resolves.toEqual({ complete: { outcome: 'done' } })
  await expect(waitStep.enter(scope({ until: 'deadline' }, [], () => '2026-02-31T12:00:00Z'))).rejects.toThrow(RangeError)
  await expect(waitStep.enter(scope({ until: 'deadline' }, [], () => 1))).rejects.toThrow(RangeError)
})
