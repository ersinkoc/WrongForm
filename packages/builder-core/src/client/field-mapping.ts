import type { EngineRegistry } from '@wrongform/engine'
import type { FieldNode, FormSchema, NodeId } from '@wrongform/schema'
import { fieldAnswerType } from './validators.js'

export function sensitiveTextFields(schema: FormSchema, registry: Pick<EngineRegistry, 'fields'>): readonly FieldNode[] {
  const pending = schema.pages.flatMap(page => page.children).reverse()
  const visited = new Set<NodeId>()
  const available: FieldNode[] = []
  for (let id = pending.pop(); id; id = pending.pop()) {
    if (visited.has(id)) continue
    visited.add(id)
    const node = schema.nodes[id]
    if (node?.kind === 'section') {
      for (const child of node.children.toReversed()) pending.push(child)
    } else if (node?.kind === 'field' && node.sensitive && node.type !== 'core-fields/hidden' &&
      node.logic?.visible?.trim() !== 'false' && node.logic?.enabled?.trim() !== 'false' && fieldAnswerType(node, registry) === 'string') {
      available.push(node)
    }
  }
  return available
}
