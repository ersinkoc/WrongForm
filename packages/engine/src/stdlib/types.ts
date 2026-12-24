import type { ExprFunctionSignature } from '../analysis/types.js'

export type ExprValue = null | boolean | number | string | readonly ExprValue[] | ExprRecord
export interface ExprRecord {
  readonly [key: string]: ExprValue
}

export interface ExprArgumentScope {
  item: ExprValue
  index: number
}

export interface ExprCallContext {
  readonly locale: string
  evaluate(argument: number, scope?: ExprArgumentScope): ExprValue
  diagnose(code: string): void
  label?(argument: number): string | null
  spend?(steps: number): boolean
}

export interface ExprFunctionDef {
  readonly name: string
  readonly signature: ExprFunctionSignature
  readonly lazy?: readonly number[]
  readonly lazyRest?: number
  readonly impl: (args: readonly ExprValue[], context: ExprCallContext) => ExprValue
}

export const MAX_LIST_ITEMS = 1_000

export function isExprList(value: ExprValue | undefined): value is readonly ExprValue[] {
  return Array.isArray(value)
}

export function isExprRecord(value: ExprValue | undefined): value is ExprRecord {
  return typeof value === 'object' && value !== null && !isExprList(value)
}

export function readValue(values: ExprRecord, key: string): ExprValue | undefined {
  return Object.hasOwn(values, key) ? values[key] : undefined
}

export function truthy(value: ExprValue): boolean {
  return value !== false && value !== null
}

export function boundedList(value: ExprValue | undefined, context: ExprCallContext): readonly ExprValue[] | undefined {
  if (!isExprList(value)) return
  if (value.length <= MAX_LIST_ITEMS) return value
  context.diagnose('expr.list_limit')
  return value.slice(0, MAX_LIST_ITEMS)
}

export function finiteNumber(value: ExprValue | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function defineFunction(
  name: string,
  signature: ExprFunctionSignature,
  impl: ExprFunctionDef['impl'],
  options: Pick<ExprFunctionDef, 'lazy' | 'lazyRest'> = {},
): ExprFunctionDef {
  return Object.freeze({ name, signature: Object.freeze(signature), impl, ...options })
}
