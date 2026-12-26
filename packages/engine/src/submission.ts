import { Err } from '@oxog/vld'
import { valueSchema } from '@wrongform/schema'
import type { FormValues, PageId } from '@wrongform/schema'
import { setupFormEngine } from './runtime/form-engine.js'
import type { FormEngine, FormEngineInput, ValuePath } from './runtime/form-engine.js'
import type { DatasetProjection, OptionsRequest } from './runtime/options.js'
import { emptyField, issue } from './runtime/validation.js'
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

const scalarTypes: ReadonlySet<unknown> = new Set(['string', 'number', 'boolean', 'date', 'datetime'])

/** A field can count a value of the wrong type as empty, but other expressions would still read it. */
function wrongType(field: ValidationField): boolean {
  const { value, definition, props } = field
  if (value === null || !definition || !emptyField(field)) return false
  if (typeof value === 'string' && !value.trim()) return false
  const type = typeof definition.exprType === 'function' ? definition.exprType(props) : definition.exprType
  if (typeof value === 'object' && !scalarTypes.has(type)) return false
  return definition.valueSchema?.(props).safeParse(value).success === false
}

export function createSubmissionFormEngine(input: Omit<FormEngineInput, 'mode'>): SubmissionFormEngine {
  const { engine, cells, navigation } = setupFormEngine({ ...input, mode: 'submission' })
  return {
    ...engine,
    collectSubmission() {
      const result = engine.collectSubmission()
      if (!result.success) return result
      const { pages } = navigation.replay()
      const issues = [...cells.fields()]
        .filter(field => pages.has(field.page) && field.visible && field.enabled && wrongType(field))
        .map(field => issue('core.value_invalid', field.path))
      return issues.length ? Err(issues) : result
    },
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
