import { v } from '@oxog/vld'
import { analyzeForm, compatible } from '@wrongform/engine'
import type { EngineRegistry, EngineValidator, ExprType } from '@wrongform/engine'
import { nodeTypeSchema } from '@wrongform/schema'
import type { FieldNode, FormSchema, NodeId, ValidationRef } from '@wrongform/schema'
import { catalogProperties } from './catalog-properties.js'
import type { BuilderProperty } from './catalog-properties.js'

export interface BuilderValidator {
  readonly id: ValidationRef['id']
  readonly properties: readonly BuilderProperty[]
}

export interface AvailableValidator extends BuilderValidator {
  readonly paramsSchema: EngineValidator['paramsSchema']
}

const fieldProps = v.record(v.unknown())

export function parseBuilderValidator(entry: { readonly id: string; readonly kind: string; readonly paramsSchema: unknown }): BuilderValidator | undefined {
  if (entry.kind !== 'local') return
  const id = nodeTypeSchema.safeParse(entry.id)
  if (id.success) return { id: id.data, properties: catalogProperties(entry.paramsSchema) }
}

function answerType(node: FieldNode, registry: EngineRegistry): ExprType | undefined {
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

export function validatorsForField(node: FieldNode, catalog: readonly BuilderValidator[], registry: EngineRegistry): readonly AvailableValidator[] {
  const type = answerType(node, registry)
  if (!type) return []
  return catalog.flatMap((entry): AvailableValidator[] => {
    const validator = registry.validators?.get(entry.id)
    if (!validator) return []
    const { appliesTo, paramsSchema } = validator
    if (appliesTo && appliesTo !== 'any' && appliesTo.every(expected => compatible(type, expected) === 'invalid')) return []
    return [{ ...entry, paramsSchema }]
  })
}

export function validValidatorCondition(
  schema: FormSchema, target: NodeId, rules: readonly ValidationRef[], index: number, registry: EngineRegistry,
): boolean {
  const field = schema.nodes[target]
  if (field?.kind !== 'field') return false
  const result = analyzeForm({ ...schema, nodes: { ...schema.nodes, [target]: { ...field, validations: [...rules] } } }, registry)
  return result.success || !result.error.some(({ path, severity }) => severity === 'error'
    && path[0] === 'nodes' && path[1] === target && path[2] === 'validations' && path[3] === index && path[4] === 'when')
}
