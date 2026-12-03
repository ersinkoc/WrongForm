import { setupFormEngine } from './runtime/form-engine.js'
import type { FormEngine, FormEngineInput } from './runtime/form-engine.js'
import { pendingSubmissionContribution } from './runtime/submission-contributions.js'
import type { SubmissionContributionRequest } from './runtime/submission-contributions.js'

export type { SubmissionContributionRequest }

export interface SubmissionFormEngine extends FormEngine {
  getPendingSubmissionContribution(): SubmissionContributionRequest | undefined
}

export function createSubmissionFormEngine(input: Omit<FormEngineInput, 'mode'>): SubmissionFormEngine {
  const { engine, cells, navigation } = setupFormEngine({ ...input, mode: 'submission' })
  return { ...engine, getPendingSubmissionContribution: () => pendingSubmissionContribution(cells, navigation) }
}
