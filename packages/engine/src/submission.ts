import { valueSchema } from '@wrongform/schema'
import type { FormValues, PageId } from '@wrongform/schema'
import { setupFormEngine } from './runtime/form-engine.js'
import type { FormEngine, FormEngineInput, ValuePath } from './runtime/form-engine.js'
import type { DatasetProjection, OptionsRequest } from './runtime/options.js'
import type { ValidationField } from './runtime/validation.js'
import type { ExprValue } from './stdlib/types.js'
import { pendingSubmissionContribution } from './runtime/submission-contributions.js'
import type { SubmissionContributionRequest } from './runtime/submission-contributions.js'

export type { DatasetProjection, SubmissionContributionRequest }

export interface SubmissionFormEngine extends FormEngine {
  getPendingSubmissionContribution(): SubmissionContributionRequest | undefined
  getActiveSubmission(): {
    readonly fields: readonly Pick<ValidationField, 'id' | 'node' | 'context'>[]
    readonly values: FormValues
    readonly pages: readonly PageId[]
  } | undefined
  evaluateInline(path: ValuePath): ExprValue
  prepareDataSourceOptions(path: ValuePath): Extract<OptionsRequest, { kind: 'dataSource' }> | undefined
  prepareDatasetOptions(path: ValuePath): DatasetProjection | undefined
}

export function createSubmissionFormEngine(input: Omit<FormEngineInput, 'mode'>): SubmissionFormEngine {
  const { engine, cells, navigation } = setupFormEngine({ ...input, mode: 'submission' })
  return {
    ...engine,
    prepareDataSourceOptions: path => cells.prepareDataSourceOptions(path),
    prepareDatasetOptions: path => cells.prepareDatasetOptions(path),
    getPendingSubmissionContribution: () => pendingSubmissionContribution(cells, navigation),
    getActiveSubmission() {
      const route = navigation.replay()
      if (route.exhausted || route.cycle || cells.exhausted()) return
      const fields = [...cells.fields()].filter(field => route.pages.has(field.page) && field.visible && field.enabled)
      if (cells.exhausted()) return
      const values = new Map<string, FormValues[string]>()
      for (const { id, value } of fields) {
        const parsed = valueSchema.safeParse(value)
        if (parsed.success) values.set(id, parsed.data)
      }
      return { pages: [...route.pages], values: cells.project(route.pages, values),
        fields: fields.map(({ id, node, context }) => ({ id, node, context })) }
    },
    evaluateInline(path) {
      const expression = input.analysis.inline.find(entry => entry.path.length === path.length &&
        path.every((segment, index) => entry.path[index] === segment))
      return expression ? cells.evaluate(expression).value : null
    },
  }
}
