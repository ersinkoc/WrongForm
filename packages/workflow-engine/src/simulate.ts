import type { WorkflowDefinition, WorkflowStep } from './definition.js'
import { initialRunState, reduce } from './reduce.js'
import type { RunInput, RunState, StepResult, WorkflowEnvironment } from './reduce.js'
import type { RunToken } from './tokens.js'

type ImmediateResult = Exclude<StepResult, { readonly wait: unknown }>
export type SimulationPlan = { readonly result: ImmediateResult } | {
  readonly result: Extract<StepResult, { readonly wait: unknown }>
  readonly resume?: { readonly at: string; readonly result: ImmediateResult }
}

export interface WorkflowScenario {
  readonly startedAt: string
  readonly until: string
  evaluate(source: string, state: Parameters<WorkflowEnvironment['evaluate']>[1], now: string): unknown
  enter(step: WorkflowStep, token: RunToken, state: RunState, now: string): SimulationPlan | Promise<SimulationPlan>
}

type Scheduled = { readonly tokenId: string; readonly at: number; readonly result?: ImmediateResult }

function simulationTime(value: string) {
  const time = Date.parse(value)
  if (!Number.isFinite(time)) throw new RangeError('workflow.invalid_simulation_time')
  return time
}

export async function simulateWorkflow(definition: WorkflowDefinition, scenario: WorkflowScenario) {
  const startedAt = simulationTime(scenario.startedAt)
  const until = simulationTime(scenario.until)
  if (until < startedAt) throw new RangeError('workflow.invalid_simulation_time')
  let state = initialRunState()
  const queue: Scheduled[] = []

  function accept(input: RunInput, time: number) {
    const now = new Date(time).toISOString()
    const next = reduce(definition, state, input, { now, evaluate: (source, scope) => scenario.evaluate(source, scope, now) })
    state = next.state
    for (const effect of next.effects) {
      if (effect.kind === 'enterStep') queue.push({ tokenId: effect.tokenId, at: time })
    }
  }

  accept({ kind: 'start' }, startedAt)
  while (queue.length) {
    queue.sort((left, right) => left.at - right.at)
    const item = queue[0]
    if (!item || item.at > until) break
    queue.shift()
    const token = state.tokens.find(current => current.id === item.tokenId)
    if (!token || token.join) continue
    if (item.result) {
      accept({ kind: 'stepResult', tokenId: token.id, result: item.result }, item.at)
      continue
    }
    const step = definition.steps[token.stepId]
    if (!step) {
      accept({ kind: 'stepFailed', tokenId: token.id }, item.at)
      continue
    }
    const plan = await scenario.enter(step, token, state, new Date(item.at).toISOString())
    accept({ kind: 'stepResult', tokenId: token.id, result: plan.result }, item.at)
    if ('resume' in plan && plan.resume) {
      const at = simulationTime(plan.resume.at)
      if (at < item.at) throw new RangeError('workflow.invalid_simulation_time')
      queue.push({ tokenId: token.id, at, result: plan.resume.result })
    }
  }
  const next = queue.find(item => state.tokens.some(token => token.id === item.tokenId && !token.join))
  return { state, nextAt: next ? new Date(next.at).toISOString() : undefined }
}
