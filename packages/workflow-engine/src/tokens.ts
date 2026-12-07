import type { StepId } from './definition.js'

export interface RunToken {
  readonly id: string
  readonly stepId: StepId
  readonly status: 'active' | 'waiting'
  readonly enteredAt: string
  readonly branchOf?: string
}

export const maxWorkflowEntries = 500

export function enterToken(stepId: StepId, enteredAt: string, entries: number, branchOf?: string): RunToken {
  return { id: 'tok_' + (entries + 1), stepId, status: 'active', enteredAt, ...(branchOf && { branchOf }) }
}
