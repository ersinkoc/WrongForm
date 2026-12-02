import { v } from '@oxog/vld'
import type { EngineRegistry } from '@wrongform/engine'
import type { FieldNode, FormSchema } from '@wrongform/schema'
import type { NodeDefinition, NodeRegistry, Op } from '../ops/types.js'
import { managedValueExpression } from './managed-value.js'
import { introducesAnalysisErrors } from './draft-diagnostics.js'
import type { BuilderField } from './palette.js'

export type FieldTypeError = 'conflict' | 'invalid' | 'references'
const jsonProps = v.json(v.record(v.unknown()))

function optionsFor(node: FieldNode, choice: BuilderField, definition: NodeDefinition): FieldNode['props'] | undefined {
  function parse(props: unknown) {
    const checked = definition.propsSchema.safeParse(props)
    if (checked.success) return jsonProps.safeParse(checked.data).data
  }
  try {
    if (node.type === choice.id && node.typeVersion !== choice.version && definition.migrateProps) {
      return parse(definition.migrateProps(node.typeVersion, node.props))
    }
    let options = parse(choice.defaultProps)
    if (!options) return
    const supported = new Set([...Object.keys(options), ...(choice.properties ?? []).map(property => property.name)])
    const shared = Object.entries(node.props).filter(([key]) => supported.has(key))
    const together = parse({ ...options, ...Object.fromEntries(shared) })
    if (together) return together
    for (const [key, value] of shared) options = parse({ ...options, [key]: value }) ?? options
    return options
  } catch {
    return
  }
}

export function planFieldType(
  schema: FormSchema, original: Pick<FieldNode, 'id' | 'type' | 'typeVersion'>, choice: BuilderField,
  registry: NodeRegistry, engine: EngineRegistry,
): { readonly ops: readonly Op[] } | { readonly error: FieldTypeError } {
  const node = schema.nodes[original.id]
  if (node?.kind !== 'field' || node.type !== original.type || node.typeVersion !== original.typeVersion) return { error: 'conflict' }
  if (choice.id === node.type && choice.version === node.typeVersion) return { ops: [] }
  const definition = registry(choice.id, choice.version)
  if (definition?.kind !== 'field') return { error: 'invalid' }
  const props = optionsFor(node, choice, definition)
  if (!props) return { error: 'invalid' }
  let updated: FieldNode = { ...node, type: choice.id, typeVersion: choice.version, props }
  const ops: Op[] = [{ kind: 'node.changeType', nodeId: node.id, type: choice.id, typeVersion: choice.version, props }]
  const managed = managedValueExpression(definition, props)
  const formula = managed ?? definition.defaultValueExpression ?? choice.defaultValueExpression
  if (formula !== undefined && (node.logic?.value === undefined || managed !== undefined && node.logic.value !== managed)) {
    updated = { ...updated, logic: { ...node.logic, value: formula } }
    ops.push({ kind: 'node.set', nodeId: node.id, path: ['logic', 'value'], value: formula })
  } else if (formula === undefined && registry(node.type, node.typeVersion)?.defaultValueExpression !== undefined && node.logic?.value !== undefined) {
    const logic = { ...node.logic }
    delete logic.value
    updated = { ...updated, logic }
    ops.push({ kind: 'node.unset', nodeId: node.id, path: ['logic', 'value'] })
  }
  if (introducesAnalysisErrors(schema, { ...schema, nodes: { ...schema.nodes, [node.id]: updated } }, engine)) return { error: 'references' }
  return { ops }
}
