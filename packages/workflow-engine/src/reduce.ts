import type { SlaSpec, Text } from '@wrongform/schema'
import type { RunOutcome, StepId, WorkflowDefinition, WorkflowTransition } from './definition.js'
import { branchReference, descendantForks, enterToken, maxWorkflowEntries } from './tokens.js'
import type { BranchReference, RunFork, RunToken } from './tokens.js'

export type WorkflowActor = { readonly kind: 'system' } |
  { readonly kind: 'user' | 'respondent' | 'apiKey' | 'plugin'; readonly id: string }

export type AssigneeSpec =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'role'; readonly roleKey: string; readonly mode: 'shared' | 'each' }
  | { readonly kind: 'expr'; readonly expr: string }
  | { readonly kind: 'dataset'; readonly datasetKey: string; readonly keyExpr: string; readonly column: string }
  | { readonly kind: 'email'; readonly email: string }
  | { readonly kind: 'submitter' }

export interface TaskSpec {
  readonly kind: 'approval' | 'review' | 'task'
  readonly assignee: AssigneeSpec
  readonly title: Text
  readonly dueAt?: string
  readonly sla?: SlaSpec
  readonly checklist?: readonly Text[]
  readonly instructions?: Text
  readonly form?: { readonly editableKeys?: readonly string[]; readonly requireComment?: 'never' | 'onReject' | 'always' }
  readonly allowedDecisions: readonly string[]
  readonly allowDelegate: boolean
  readonly allowBulk?: boolean
  readonly summaryKeys?: readonly string[]
}

interface StepWait {
  readonly tasks?: readonly TaskSpec[]
  readonly timers?: readonly { readonly name: string; readonly at: string }[]
  readonly events?: readonly string[]
}

export type StepResult =
  | { readonly complete: { readonly outcome: string; readonly data?: Readonly<Record<string, unknown>> } }
  | { readonly wait: StepWait }
  | { readonly fork: { readonly branches: readonly StepId[] } }
  | { readonly join: { readonly mode: 'all' | 'any'; readonly branches: readonly StepId[] } }

export type RunInput =
  | { readonly kind: 'start' }
  | { readonly kind: 'stepResult'; readonly tokenId: string; readonly result: StepResult; readonly actor?: WorkflowActor }
  | { readonly kind: 'stepFailed'; readonly tokenId: string; readonly reason?: 'workflow.no_assignees' | 'workflow.calendar_unavailable' | 'workflow.no_editable_fields' }
  | { readonly kind: 'cancel'; readonly actor: WorkflowActor }

type FailureCode = 'workflow.missing_step' | 'workflow.no_transition' | 'workflow.entry_limit' | 'workflow.expression_error'
  | 'workflow.invalid_parallel' | 'workflow.invalid_join' | 'workflow.unjoined_branch' | 'workflow.step_failed' | 'workflow.no_assignees' | 'workflow.calendar_unavailable' | 'workflow.no_editable_fields'
interface RunFailure {
  readonly code: FailureCode
  readonly stepId: StepId
  readonly retryable?: true
}
interface HistoryEntry {
  readonly stepId: StepId
  readonly tokenId: string
  readonly outcome: string
  readonly data?: Readonly<Record<string, unknown>>
  readonly at: string
  readonly actor?: WorkflowActor
}
export interface RunState {
  readonly tokens: readonly RunToken[]
  readonly forks: readonly RunFork[]
  readonly history: readonly HistoryEntry[]
  readonly vars: Readonly<Record<string, unknown>>
  readonly entries: number
  readonly outcome?: RunOutcome
  readonly failure?: RunFailure
}
export interface WorkflowEnvironment {
  readonly now: string
  evaluate(source: string, scope: Pick<RunState, 'vars' | 'history'>): unknown
}
export type Effect =
  | { readonly kind: 'enterStep'; readonly tokenId: string; readonly stepId: StepId }
  | { readonly kind: 'createTasks'; readonly tokenId: string; readonly tasks: readonly TaskSpec[] }
  | { readonly kind: 'cancelTasks'; readonly tokenId: string }
  | { readonly kind: 'scheduleTimer'; readonly tokenId: string; readonly name: string; readonly at: string }
  | { readonly kind: 'subscribe'; readonly tokenId: string; readonly events: readonly string[] }
  | { readonly kind: 'endRun'; readonly outcome: RunOutcome }
  | ({ readonly kind: 'failRun' } & RunFailure)

interface Reduction {
  readonly state: RunState
  readonly effects: readonly Effect[]
}

export function initialRunState(): RunState {
  return { tokens: [], forks: [], history: [], entries: 0, vars: {} }
}

function cancelWaits(tokens: readonly RunToken[]): Effect[] {
  return tokens.flatMap(token => token.status === 'waiting' && !token.join ? [{ kind: 'cancelTasks', tokenId: token.id }] : [])
}

function fail(state: RunState, code: FailureCode, stepId: StepId, retryable = false): Reduction {
  const failure: RunFailure = { code, stepId, ...(retryable && { retryable: true }) }
  return { state: { ...state, tokens: [], forks: [], failure }, effects: [...cancelWaits(state.tokens), { kind: 'failRun', code, stepId }] }
}

function finish(state: RunState, outcome: RunOutcome): Reduction {
  return { state: { ...state, tokens: [], forks: [], outcome }, effects: [...cancelWaits(state.tokens), { kind: 'endRun', outcome }] }
}

function enter(definition: WorkflowDefinition, state: RunState, stepId: StepId, now: string, branch?: BranchReference): Reduction {
  if (!Object.hasOwn(definition.steps, stepId)) return fail(state, 'workflow.missing_step', stepId)
  if (state.entries >= maxWorkflowEntries) return fail(state, 'workflow.entry_limit', stepId)
  const token = enterToken(stepId, now, state.entries, branch)
  return { state: { ...state, entries: state.entries + 1, tokens: [...state.tokens, token] },
    effects: [{ kind: 'enterStep', tokenId: token.id, stepId }] }
}

function enterWait(state: RunState, token: RunToken, wait: StepWait): Reduction {
  if (token.status === 'waiting') return { state, effects: [] }
  const effects: Effect[] = []
  if (wait.tasks?.length) effects.push({ kind: 'createTasks', tokenId: token.id, tasks: wait.tasks })
  for (const timer of wait.timers ?? []) effects.push({ kind: 'scheduleTimer', tokenId: token.id, ...timer })
  if (wait.events?.length) effects.push({ kind: 'subscribe', tokenId: token.id, events: wait.events })
  return { state: { ...state, tokens: state.tokens.map(current => current.id === token.id ? { ...current, status: 'waiting' } : current) }, effects }
}

function transitionFor(transitions: readonly WorkflowTransition[], outcome: string, env: WorkflowEnvironment, state: RunState) {
  const eligible = (target: WorkflowTransition) => target.when === undefined || env.evaluate(target.when, state) === true
  return transitions.find(target => target.on === outcome && target.on !== '*' && eligible(target)) ??
    transitions.find(target => target.on === '*' && eligible(target))
}

function start(definition: WorkflowDefinition, state: RunState, env: WorkflowEnvironment): Reduction {
  if (state.entries !== 0) return { state, effects: [] }
  try {
    if (definition.condition !== undefined && env.evaluate(definition.condition, state) !== true) return { state, effects: [] }
    const vars = { ...state.vars }
    for (const variable of definition.variables ?? []) {
      vars[variable.name] = env.evaluate(variable.value, { ...state, vars })
    }
    return enter(definition, { ...state, vars }, definition.start, env.now)
  } catch {
    return fail(state, 'workflow.expression_error', definition.start)
  }
}

function complete(definition: WorkflowDefinition, state: RunState, token: RunToken,
  result: Extract<StepResult, { complete: unknown }>['complete'], env: WorkflowEnvironment, actor?: WorkflowActor): Reduction {
  const step = Object.hasOwn(definition.steps, token.stepId) ? definition.steps[token.stepId] : undefined
  if (!step) return fail(state, 'workflow.missing_step', token.stepId)
  const { outcome, data } = result
  const completed: RunState = {
    ...state,
    tokens: state.tokens.filter(current => current.id !== token.id),
    history: [...state.history, { stepId: token.stepId, tokenId: token.id, outcome, at: env.now, ...(data && { data }), ...(actor && { actor }) }],
  }
  try {
    const next = transitionFor(step.transitions, outcome, env, completed)
    const result = !next ? fail(completed, 'workflow.no_transition', token.stepId)
      : next.to === '$end' ? endStep(completed, token, next.endOutcome ?? 'completed')
        : enter(definition, completed, next.to, env.now, branchReference(token))
    return { ...result, effects: [...cancelWaits([token]), ...result.effects] }
  } catch {
    const result = fail(completed, 'workflow.expression_error', token.stepId)
    return { ...result, effects: [...cancelWaits([token]), ...result.effects] }
  }
}

function endStep(state: RunState, token: RunToken, outcome: RunOutcome): Reduction {
  return token.branchOf ? fail(state, 'workflow.unjoined_branch', token.stepId) : finish(state, outcome)
}

function fork(definition: WorkflowDefinition, state: RunState, token: RunToken, branches: readonly StepId[],
  env: WorkflowEnvironment, actor?: WorkflowActor): Reduction {
  if (branches.length < 2 || new Set(branches).size !== branches.length ||
    branches.some(branch => !Object.hasOwn(definition.steps, branch))) {
    return fail(state, 'workflow.invalid_parallel', token.stepId)
  }
  if (state.entries + branches.length > maxWorkflowEntries) return fail(state, 'workflow.entry_limit', token.stepId)
  const parent = branchReference(token)
  const group: RunFork = { id: token.id, branches: [...branches], ...(parent && { parent }) }
  const children = branches.map((branch, index) => enterToken(branch, env.now, state.entries + index, { branchOf: group.id, branch }))
  return {
    state: {
      ...state,
      tokens: [...state.tokens.filter(current => current.id !== token.id), ...children],
      forks: [...state.forks, group],
      entries: state.entries + children.length,
      history: [...state.history, { stepId: token.stepId, tokenId: token.id, outcome: 'done', at: env.now, ...(actor && { actor }) }],
    },
    effects: [...cancelWaits([token]), ...children.map(child => ({ kind: 'enterStep' as const, stepId: child.stepId, tokenId: child.id }))],
  }
}

function join(definition: WorkflowDefinition, state: RunState, token: RunToken,
  result: Extract<StepResult, { join: unknown }>['join'], env: WorkflowEnvironment, actor?: WorkflowActor): Reduction {
  const group = state.forks.find(group => group.id === token.branchOf)
  const branches = new Set(result.branches)
  if (!group || !token.branch || !group.branches.includes(token.branch) ||
    branches.size !== result.branches.length || branches.size !== group.branches.length ||
    !group.branches.every(branch => branches.has(branch))) {
    return fail(state, 'workflow.invalid_join', token.stepId)
  }
  if (result.mode === 'all') {
    const arrived = new Set(state.tokens
      .filter(current => current.branchOf === group.id && current.stepId === token.stepId && current.join === 'all')
      .map(current => current.branch))
    arrived.add(token.branch)
    if (!group.branches.every(branch => arrived.has(branch))) {
      return {
        state: { ...state, tokens: state.tokens.map(current => current.id === token.id
          ? { ...current, status: 'waiting', join: 'all' } : current) },
        effects: cancelWaits([token]),
      }
    }
  }

  const members = descendantForks(state.forks, group.id)
  const inGroup = (current: RunToken) => current.branchOf !== undefined && members.has(current.branchOf)
  const continuation = { id: token.id, status: token.status, enteredAt: token.enteredAt, stepId: token.stepId, ...group.parent }
  const completed = complete(definition, {
    ...state,
    tokens: state.tokens.filter(current => !inGroup(current)),
    forks: state.forks.filter(group => !members.has(group.id)),
  }, continuation, { outcome: 'done' }, env, actor)
  return { ...completed, effects: [...cancelWaits(state.tokens.filter(current => current.id !== token.id && inGroup(current))), ...completed.effects] }
}

export function reduce(definition: WorkflowDefinition, state: RunState, input: RunInput, env: WorkflowEnvironment): Reduction {
  if (state.outcome || state.failure) return { state, effects: [] }
  if (input.kind === 'start') return start(definition, state, env)
  if (input.kind === 'cancel') {
    return definition.settings.allowCancel && state.entries > 0 ? finish(state, 'cancelled') : { state, effects: [] }
  }
  const token = state.tokens.find(current => current.id === input.tokenId)
  if (!token || token.join) return { state, effects: [] }
  if (input.kind === 'stepFailed') {
    const retryable = input.reason === undefined && token.status === 'active' && state.tokens.length === 1 && state.forks.length === 0
      && state.entries < maxWorkflowEntries
    return fail(state, input.reason ?? 'workflow.step_failed', token.stepId, retryable)
  }
  if ('fork' in input.result) return fork(definition, state, token, input.result.fork.branches, env, input.actor)
  if ('join' in input.result) return join(definition, state, token, input.result.join, env, input.actor)
  return 'wait' in input.result ? enterWait(state, token, input.result.wait)
    : complete(definition, state, token, input.result.complete, env, input.actor)
}

export function retryFailedStep(definition: WorkflowDefinition, { failure, ...state }: RunState, now: string): Reduction | undefined {
  if (!failure?.retryable || state.entries >= maxWorkflowEntries || state.tokens.length || state.forks.length) return
  return enter(definition, state, failure.stepId, now)
}
