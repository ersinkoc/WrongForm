import { setupFormEngine } from './runtime/form-engine.js'
import type { FormEngine, FormEngineInput, ValuePath } from './runtime/form-engine.js'
import type { DatasetProjection } from './runtime/options.js'
import type { ExprValue } from './stdlib/types.js'
import { pendingSubmissionContribution } from './runtime/submission-contributions.js'
import type { SubmissionContributionRequest } from './runtime/submission-contributions.js'

export type { DatasetProjection, SubmissionContributionRequest }

export interface SubmissionFormEngine extends FormEngine {
  getPendingSubmissionContribution(): SubmissionContributionRequest | undefined
  evaluateInline(path: ValuePath): ExprValue
  prepareDatasetOptions(path: ValuePath): DatasetProjection | undefined
}

export function createSubmissionFormEngine(input: Omit<FormEngineInput, 'mode'>): SubmissionFormEngine {
  const { engine, cells, navigation } = setupFormEngine({ ...input, mode: 'submission' })
  return {
    ...engine,
    prepareDatasetOptions: path => cells.prepareDatasetOptions(path),
    getPendingSubmissionContribution: () => pendingSubmissionContribution(cells, navigation),
    evaluateInline(path) {
      const expression = input.analysis.inline.find(entry => entry.path.length === path.length &&
        path.every((segment, index) => entry.path[index] === segment))
      return expression ? cells.evaluate(expression).value : null
    },
  }
}
