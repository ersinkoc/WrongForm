import type { EngineRegistry } from '@wrongform/engine'
import type { FormSchema, Node, NodeId } from '@wrongform/schema'
import type { NodeDefinition, Op } from '../ops/types.js'
import { introducesAnalysisErrors } from './draft-diagnostics.js'
import { invalidFieldExpression } from './visual-rule.js'

export function managedValueExpression(definition: NodeDefinition | undefined, props: Node['props']): string | undefined {
  const managed = definition?.managedValueExpression
  if (!managed || !definition) return
  const parsed = definition.propsSchema.safeParse(props)
  if (parsed.success) return managed(parsed.data)
}

export function planNodeProperties(schema: FormSchema, id: NodeId, props: Node['props'], definition: NodeDefinition,
  registry: EngineRegistry): { readonly ops: readonly Op[] } | { readonly error: string } {
  const node = schema.nodes[id]
  if (!node) return { error: 'props' }
  const invalid = invalidFieldExpression(schema, id, props, registry)
  if (invalid) return { error: invalid }
  const ops: Op[] = [{ kind: 'node.set', nodeId: id, path: ['props'], value: props }]
  if (node.kind !== 'field' || !definition.managedValueExpression) return { ops }
  const managed = managedValueExpression(definition, props)
  const previous = managedValueExpression(definition, node.props)
  if (managed === undefined && previous === undefined) return { ops }
  const value = managed ?? definition.defaultValueExpression
  if (value === node.logic?.value) return { ops }
  const logic = { ...node.logic }
  if (value === undefined) {
    delete logic.value
    ops.push({ kind: 'node.unset', nodeId: id, path: ['logic', 'value'] })
  } else {
    logic.value = value
    ops.push({ kind: 'node.set', nodeId: id, path: ['logic', 'value'], value })
  }
  const updated = { ...schema, nodes: { ...schema.nodes, [id]: { ...node, props, logic } } }
  return introducesAnalysisErrors(schema, updated, registry) ? { error: 'value' } : { ops }
}
