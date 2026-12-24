import { v } from '@oxog/vld'
import { choicePropsSchema, optionSchema, resolveText, textSchema } from '@wrongform/schema'
import type { ChoiceProps, Option } from '@wrongform/schema'
import { sameValue } from '../stdlib/logic.js'
import { isExprList, readValue } from '../stdlib/types.js'
import type { ExprRecord, ExprValue } from '../stdlib/types.js'
import type { EvaluationBudget } from './budget.js'

export type OptionsRequest =
  | { kind: 'dataset'; key: string }
  | { kind: 'dataSource'; id: string; params: ExprRecord }

export type OptionsSupply =
  | { kind: 'dataset'; key: string; rows: readonly ExprRecord[] }
  | { kind: 'dataset'; key: string; options: readonly Option[] }
  | { kind: 'dataSource'; id: string; params: ExprRecord; options: readonly Option[] }

export const optionListSchema = v.array(optionSchema)

export function choiceSettings(props: Record<string, unknown>): ChoiceProps | undefined {
  if (props.options === undefined && props.optionsSource === undefined && props.optionsFilter === undefined) return
  return choicePropsSchema.safeParse({
    options: props.options, optionsSource: props.optionsSource, optionsFilter: props.optionsFilter,
    allowOther: props.allowOther, shuffle: props.shuffle,
  }).data
}

export function matchesRequest(request: OptionsRequest, supply: OptionsSupply): boolean {
  if (request.kind === 'dataset') return supply.kind === 'dataset' && request.key === supply.key
  return supply.kind === 'dataSource' && request.id === supply.id && sameValue(request.params, supply.params)
}

export function dynamicSource(source: { readonly kind?: unknown } | undefined): boolean {
  return source?.kind === 'dataset' || source?.kind === 'dataSource'
}

export type DatasetSource = Extract<NonNullable<ChoiceProps['optionsSource']>, { kind: 'dataset' }>

export interface DatasetProjection {
  readonly source: Readonly<DatasetSource>
  readonly selected: readonly string[]
  readonly validSelection: boolean
  project(rows: readonly Readonly<Record<string, unknown>>[]): readonly Option[] | null
}

export function datasetOptions(
  source: DatasetSource, rows: readonly ExprRecord[], locale: string, test: (row: ExprRecord) => boolean, budget: EvaluationBudget,
): Option[] {
  const options: Option[] = []
  for (const row of rows) {
    if (!budget.spend()) break
    const rawValue = readValue(row, source.valueColumn)
    const rawLabel = readValue(row, source.labelColumn)
    if ((typeof rawValue !== 'string' && typeof rawValue !== 'number') || !test(row)) continue
    const label = typeof rawLabel === 'string' ? { [locale]: rawLabel } : textSchema.safeParse(rawLabel).data
    if (label) options.push({ value: String(rawValue), label })
  }
  return options
}

export function availableSelection(value: ExprValue, options: readonly Option[]): ExprValue {
  const available = new Set(options.map(option => option.value))
  const valid = (entry: ExprValue): boolean => typeof entry === 'string' && available.has(entry)
  if (isExprList(value)) {
    const kept = value.filter(valid)
    return kept.length === value.length ? value : kept
  }
  return valid(value) ? value : null
}

export function choiceLabel(value: ExprValue, options: readonly Option[], locale: string, fallback: string): string | null {
  const selected = isExprList(value) ? value : [value]
  const labels = selected.flatMap(key => {
    const option = options.find(candidate => candidate.value === key)
    return option ? [resolveText(option.label, locale, fallback)] : []
  })
  return labels.length ? labels.join(', ') : null
}
