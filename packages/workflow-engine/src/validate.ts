import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { workflowDefinitionSchema } from './definition.js'
import type { WorkflowDefinition, WorkflowStep, WorkflowTrigger } from './definition.js'

type Path = readonly (string | number)[]
export interface WorkflowIssue {
  readonly code: string
  readonly path: Path
}
export interface WorkflowStepAnalysis {
  readonly outcomes: readonly string[]
  readonly canWait: boolean
  readonly parallel?: readonly string[]
  readonly join?: readonly string[]
  readonly issues?: readonly WorkflowIssue[]
}
export interface WorkflowValidationCatalog {
  step(step: WorkflowStep, definition: WorkflowDefinition): WorkflowStepAnalysis | undefined
  expression?(source: string, context: { readonly expected: 'boolean' | 'value'; readonly stepId?: string }): readonly WorkflowIssue[]
  trigger?(trigger: WorkflowTrigger): readonly WorkflowIssue[]
}

function reachableFrom(start: string, edges: ReadonlyMap<string, readonly string[]>) {
  const seen = new Set<string>()
  const pending = [start]
  while (pending.length) {
    const id = pending.pop()
    if (id === undefined || seen.has(id) || !edges.has(id)) continue
    seen.add(id)
    for (const target of edges.get(id) ?? []) if (!seen.has(target)) pending.push(target)
  }
  return seen
}

function automaticCycle(edges: ReadonlyMap<string, readonly string[]>, analysis: ReadonlyMap<string, WorkflowStepAnalysis>) {
  const visited = new Set<string>()
  const active = new Set<string>()
  for (const id of edges.keys()) {
    if (analysis.get(id)?.canWait !== false || visited.has(id)) continue
    const frames = [{ id, pending: (edges.get(id) ?? [])[Symbol.iterator]() }]
    active.add(id)
    while (frames.length) {
      const current = frames.at(-1)
      if (!current) break
      const next = current.pending.next()
      if (next.done) {
        frames.pop()
        active.delete(current.id)
        visited.add(current.id)
        continue
      }
      const target = next.value
      if (analysis.get(target)?.canWait !== false || visited.has(target)) continue
      if (active.has(target)) return target
      active.add(target)
      frames.push({ id: target, pending: (edges.get(target) ?? [])[Symbol.iterator]() })
    }
  }
}

function sameBranches(first: readonly string[], second: readonly string[]) {
  return first.length === second.length && new Set(first).size === first.length && first.every(id => second.includes(id))
}

export function validateWorkflowDefinition(input: unknown, catalog: WorkflowValidationCatalog): Result<WorkflowDefinition, WorkflowIssue[]> {
  const parsed = workflowDefinitionSchema.safeParse(input)
  if (!parsed.success) return Err(parsed.error.issues.map(issue => ({
    code: 'workflow.invalid_definition', path: issue.path.map(key => typeof key === 'number' ? key : String(key)),
  })))
  const definition = parsed.data
  const issues: WorkflowIssue[] = []
  const issue = (code: string, path: Path) => issues.push({ code, path })
  function append(path: Path, incoming: readonly WorkflowIssue[] | undefined) {
    for (const entry of incoming ?? []) issue(entry.code, [...path, ...entry.path])
  }
  function expression(source: string | undefined, path: Path, expected: 'boolean' | 'value', stepId?: string) {
    if (source !== undefined) append(path, catalog.expression?.(source, { expected, ...(stepId && { stepId }) }))
  }

  if (!Object.hasOwn(definition.steps, definition.start)) issue('workflow.missing_start', ['start'])
  append(['trigger'], catalog.trigger?.(definition.trigger))
  expression(definition.condition, ['condition'], 'boolean')
  const variables = new Set<string>()
  for (const [index, variable] of (definition.variables ?? []).entries()) {
    if (variables.has(variable.name)) issue('workflow.duplicate_variable', ['variables', index, 'name'])
    variables.add(variable.name)
    expression(variable.value, ['variables', index, 'value'], 'value')
  }

  const analysis = new Map<string, WorkflowStepAnalysis>()
  const edges = new Map<string, string[]>()
  const forks: (readonly string[])[] = []
  const joins = new Map<string, readonly string[]>()
  for (const [key, step] of Object.entries(definition.steps)) {
    const path = ['steps', key]
    if (step.id !== key) issue('workflow.step_id_mismatch', [...path, 'id'])
    const info = catalog.step(step, definition)
    if (!info) issue('workflow.unknown_step_type', [...path, 'type'])
    else analysis.set(key, info)
    append([...path, 'config'], info?.issues)

    const outgoing: string[] = []
    const handled = new Set<string>()
    for (const [index, transition] of step.transitions.entries()) {
      const edgePath = [...path, 'transitions', index]
      const { on, to, endOutcome, when } = transition
      handled.add(on)
      if (on !== '*' && info && !info.outcomes.includes(on)) issue('workflow.unknown_outcome', [...edgePath, 'on'])
      if (to !== '$end') {
        if (!Object.hasOwn(definition.steps, to)) issue('workflow.missing_step', [...edgePath, 'to'])
        else outgoing.push(to)
        if (endOutcome !== undefined) issue('workflow.invalid_end_outcome', [...edgePath, 'endOutcome'])
      }
      expression(when, [...edgePath, 'when'], 'boolean', key)
    }
    for (const outcome of info?.outcomes ?? []) {
      if (!handled.has(outcome) && !handled.has('*')) issue('workflow.unhandled_outcome', [...path, 'transitions', outcome])
    }
    if (info?.parallel) {
      const branches = info.parallel
      if (branches.length < 2 || new Set(branches).size !== branches.length ||
          branches.some(branch => !Object.hasOwn(definition.steps, branch))) issue('workflow.invalid_parallel', [...path, 'config', 'branches'])
      else {
        forks.push(branches)
        for (const branch of branches) outgoing.push(branch)
      }
    }
    if (info?.join) joins.set(key, info.join)
    edges.set(key, outgoing)
  }

  const reached = reachableFrom(definition.start, edges)
  for (const id of edges.keys()) if (!reached.has(id)) issue('workflow.unreachable_step', ['steps', id])
  const cycle = automaticCycle(edges, analysis)
  if (cycle) issue('workflow.automatic_cycle', ['steps', cycle])
  for (const [id, branches] of joins) {
    if (!forks.some(fork => sameBranches(branches, fork) && fork.every(branch => reachableFrom(branch, edges).has(id)))) {
      issue('workflow.invalid_join', ['steps', id, 'config', 'branches'])
    }
  }
  return issues.length ? Err(issues) : Ok(definition)
}
