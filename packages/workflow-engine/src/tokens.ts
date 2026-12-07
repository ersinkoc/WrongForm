import type { StepId } from './definition.js'

export interface BranchReference {
  readonly branchOf: string
  readonly branch: StepId
}

export interface RunFork {
  readonly id: string
  readonly branches: readonly StepId[]
  readonly parent?: BranchReference
}

export interface RunToken {
  readonly id: string
  readonly stepId: StepId
  readonly status: 'active' | 'waiting'
  readonly enteredAt: string
  readonly branchOf?: string
  readonly branch?: StepId
  readonly join?: 'all'
}

export const maxWorkflowEntries = 500

export function enterToken(stepId: StepId, enteredAt: string, entries: number, branch?: BranchReference): RunToken {
  return { id: 'tok_' + (entries + 1), stepId, status: 'active', enteredAt, ...branch }
}

export function branchReference(token: RunToken): BranchReference | undefined {
  return token.branchOf && token.branch ? { branchOf: token.branchOf, branch: token.branch } : undefined
}

export function descendantForks(forks: readonly RunFork[], root: string): ReadonlySet<string> {
  const members = new Set([root])
  for (const fork of forks) {
    if (fork.parent && members.has(fork.parent.branchOf)) members.add(fork.id)
  }
  return members
}
