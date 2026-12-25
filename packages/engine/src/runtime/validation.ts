import type { v } from '@oxog/vld'
import { valueSchema } from '@wrongform/schema'
import type { FieldNode, PageId, Text, ValidationRef, Value } from '@wrongform/schema'
import type { EngineFieldDefinition, EngineRegistry } from '../analysis/analyze-form.js'
import type { ExprType } from '../analysis/types.js'
import { isEmpty } from '../stdlib/logic.js'
import type { ExprRecord, ExprValue } from '../stdlib/types.js'
import type { ValuePath } from './form-engine.js'
import type { RemoteResult } from './remote.js'

export type RuntimeSchema = Pick<v.Schema<unknown, unknown, unknown>, 'safeParse'>

export interface ContributionIssue {
  code: string
  message: Text | string
  params?: Readonly<Record<string, unknown>>
  path?: ValuePath
}

export interface FormIssue extends ContributionIssue {
  path: ValuePath
}

export type FieldData = Readonly<Record<string, unknown>>

export interface FieldValidationContext {
  locale: string
  now: string
  path: ValuePath
  expressionProps: ExprRecord
  readonly fieldData?: FieldData
  readonly siblingValues?: () => readonly ExprValue[]
}

export interface EngineValidator {
  paramsSchema: RuntimeSchema
  appliesTo?: readonly ExprType[] | 'any'
  readonly scope?: 'repeat'
  readonly expressions?: Readonly<Record<string, ExprType>>
  validate(value: unknown, params: unknown, context: FieldValidationContext): ContributionIssue | null
}

export type ValidationScope = 'all' | { page: PageId } | { path: ValuePath }

export interface ValidationField {
  id: string
  node: FieldNode
  page: PageId
  path: ValuePath
  visible: boolean
  enabled: boolean
  required: boolean
  value: ExprValue
  definition: EngineFieldDefinition | undefined
  props: Record<string, unknown>
  context: FieldValidationContext
  optionsPending: boolean
  remote(validator: string): RemoteResult | undefined
  cell(name: string): ExprValue
}

export interface ValidatedField {
  issues: FormIssue[]
  value?: Value
}

export function scopedField(field: ValidationField, scope: ValidationScope): boolean {
  if (scope === 'all') return true
  if ('page' in scope) return scope.page === field.page
  return scope.path.length <= field.path.length && scope.path.every((key, index) => key === field.path[index])
}

export function issue(code: string, path: ValuePath): FormIssue {
  return { code, path, message: code }
}

function contributionIssue(result: ContributionIssue, path: ValuePath, message?: Text): FormIssue {
  return { ...result, path: [...path, ...result.path ?? []], message: message ?? result.message }
}

function paramsFor(field: ValidationField, rule: ValidationRef, index: number): Record<string, unknown> {
  return Object.fromEntries(Object.entries(rule.params ?? {}).map(([name, param]) => [
    name, typeof param === 'object' && param !== null && '$expr' in param && typeof param.$expr === 'string'
      ? field.cell(`validation.${index}.params.${name}`) : param,
  ]))
}

function allowedEmpty(value: ExprValue, type: ExprType): boolean {
  if (value === null || type === 'unknown') return true
  if (typeof type === 'object' && type.kind === 'union') return type.types.some(member => allowedEmpty(value, member))
  if (typeof value === 'string') return !value.trim() && (type === 'string' || type === 'date' || type === 'datetime')
  if (Array.isArray(value)) return !value.length && (type === 'file' || (typeof type === 'object' && type.kind === 'list'))
  return typeof value === 'object' && (type === 'record' || type === 'file' || type === 'money' || (typeof type === 'object' && type.kind === 'record'))
}

export function emptyField(field: ValidationField): boolean {
  return field.definition?.isEmpty?.(field.value, field.props) ?? isEmpty(field.value)
}

export function validateField(field: ValidationField, registry: EngineRegistry): ValidatedField {
  if (!field.visible || !field.enabled) return { issues: [] }
  const issues: FormIssue[] = []
  const { path, definition } = field
  try {
    const empty = emptyField(field)
    if (empty && field.required) return { issues: [issue('core.required', path)] }
    let value: unknown = field.value
    const parseValue = (requireSchema: boolean): ValidatedField | undefined => {
      const schema = definition?.valueSchema?.(field.props)
      if (!schema) return requireSchema ? { issues: [issue('core.value_schema_missing', path)] } : undefined
      const parsed = schema.safeParse(field.value)
      if (!parsed.success) return {
        issues: parsed.error.issues.map(entry => issue('core.value_invalid', [
          ...path, ...entry.path.map(key => typeof key === 'number' ? key : String(key)),
        ])),
      }
      value = parsed.data
    }
    if (!empty || definition?.validatesEmpty?.(field.props)) {
      if (field.optionsPending) return { issues: [issue('core.options_pending', path)] }
      const invalid = parseValue(true)
      if (invalid) return invalid
      for (const result of definition?.validate?.(value, field.props, field.context) ?? []) {
        issues.push(contributionIssue(result, path))
      }
      const remoteRules: ValidationRef[] = []
      for (const [index, rule] of (empty ? [] : field.node.validations ?? []).entries()) {
        if (field.cell(`validation.${index}.when`) !== true) continue
        if (registry.remoteValidators?.has(rule.id)) {
          remoteRules.push(rule)
          continue
        }
        const validator = registry.validators?.get(rule.id)
        if (!validator) {
          issues.push(issue('core.validator_unknown', path))
          continue
        }
        const params = validator.paramsSchema.safeParse(paramsFor(field, rule, index))
        if (!params.success) {
          issues.push(issue('core.validator_params', path))
          continue
        }
        const failure = validator.validate(value, params.data, field.context)
        if (failure) issues.push(contributionIssue(failure, path, rule.message))
      }
      for (const rule of remoteRules) {
        const remote = field.remote(rule.id)
        if (remote?.status === 'done' && remote.valid === true) continue
        const code = remote?.status === 'done' ? 'core.remote_invalid'
          : remote?.status === 'error' ? 'core.remote_error' : 'core.remote_pending'
        issues.push({ code, path, message: remote?.status === 'done' ? rule.message ?? remote.messageKey ?? code : code })
      }
    } else if (!allowedEmpty(field.value, !definition ? 'unknown' : typeof definition.exprType === 'function' ? definition.exprType(field.props) : definition.exprType)) {
      const invalid = parseValue(false)
      if (invalid) return invalid
    }
    const formValue = valueSchema.safeParse(value)
    return formValue.success ? { issues, value: formValue.data } : { issues: [...issues, issue('core.value_invalid', path)] }
  } catch {
    return { issues: [...issues, issue('core.validation_fault', path)] }
  }
}
