import { v } from '@oxog/vld'
import { analyzeForm, compatible } from '@wrongform/engine'
import type { EngineRegistry, EngineValidator, ExprType } from '@wrongform/engine'
import { nodeTypeSchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, NodeId, ValidationRef } from '@wrongform/schema'
import { catalogProperties } from './catalog-properties.js'
import type { BuilderProperty } from './catalog-properties.js'

export interface BuilderValidator {
  readonly id: ValidationRef['id']
  readonly source?: 'tenant'
  readonly properties: readonly BuilderProperty[]
}

export interface AvailableValidator extends BuilderValidator {
  readonly paramsSchema: EngineValidator['paramsSchema']
  readonly expressionParam?: BuilderProperty
}

const fieldProps = v.record(v.unknown())
const ruleParams = v.record(v.json<unknown>())

export function parseBuilderValidator(entry: {
  readonly id: string
  readonly kind: string
  readonly paramsSchema: unknown
  readonly source?: 'tenant' | undefined
}): BuilderValidator | undefined {
  if (entry.kind !== 'local') return
  const id = nodeTypeSchema.safeParse(entry.id)
  if (id.success) return { id: id.data, properties: catalogProperties(entry.paramsSchema), ...(entry.source && { source: entry.source }) }
}

export function parseRuleParameters(json: string): ValidationRef['params'] {
  try {
    const input: unknown = JSON.parse(json)
    return ruleParams.safeParse(input).data
  } catch {
    return undefined
  }
}

export function fieldAnswerType(node: FieldNode, registry: Pick<EngineRegistry, 'fields'>): ExprType | undefined {
  const field = registry.fields.get(node.type)
  if (!field || field.version !== undefined && field.version !== node.typeVersion) return
  if (typeof field.exprType !== 'function') return field.exprType
  try {
    const parsed = field.propsSchema?.safeParse(node.props)
    if (parsed && !parsed.success) return
    const props = parsed ? fieldProps.safeParse(parsed.data).data : node.props
    if (props) return field.exprType(props)
  } catch {
    return
  }
}

export function validatorsForField(node: FieldNode, catalog: readonly BuilderValidator[], registry: EngineRegistry, inRepeat = false): readonly AvailableValidator[] {
  const type = fieldAnswerType(node, registry)
  if (!type) return []
  return catalog.flatMap((entry): AvailableValidator[] => {
    if (entry.source === 'tenant') return [{ ...entry, paramsSchema: ruleParams }]
    const validator = registry.validators?.get(entry.id)
    if (!validator || validator.scope === 'repeat' && !inRepeat) return []
    const { appliesTo, paramsSchema, expressions } = validator
    if (appliesTo && appliesTo !== 'any' && appliesTo.every(expected => compatible(type, expected) === 'invalid')) return []
    const field = entry.properties.length === 1 ? entry.properties[0] : undefined
    const expected = field && expressions && Object.hasOwn(expressions, field.name) ? expressions[field.name] : undefined
    const expressionParam = field && (expected === 'number' && (field.kind === 'integer' || field.kind === 'number')
      || expected === 'boolean' && field.kind === 'validation-predicate') ? field : undefined
    return [{ ...entry, paramsSchema, ...(expressionParam && { expressionParam }) }]
  })
}

export function invalidValidatorExpressions(
  schema: FormSchema, target: NodeId, rules: readonly ValidationRef[], index: number, registry: EngineRegistry,
): ReadonlySet<'when' | 'params'> {
  const invalid = new Set<'when' | 'params'>()
  const field = schema.nodes[target]
  if (field?.kind !== 'field') return invalid
  const result = analyzeForm({ ...schema, nodes: { ...schema.nodes, [target]: { ...field, validations: [...rules] } } }, registry)
  if (!result.success) for (const { path, severity } of result.error) {
    if (severity !== 'error' || path[0] !== 'nodes' || path[1] !== target || path[2] !== 'validations' || path[3] !== index) continue
    if (path[4] === 'when' || path[4] === 'params') invalid.add(path[4])
  }
  return invalid
}
