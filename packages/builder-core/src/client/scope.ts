import type { FormSchema, Node, NodeId } from '@wrongform/schema'

// A section shares its scope. A repeat declares one key and introduces a child scope.
export function* nodesInScope(nodes: FormSchema['nodes'], roots: readonly NodeId[]): Generator<Node> {
  const pending = roots.toReversed()
  while (pending.length) {
    const id = pending.pop()!
    const node = nodes[id]
    if (!node) continue
    yield node
    if (node.kind === 'section') {
      for (const child of node.children.toReversed()) pending.push(child)
    }
  }
}

export function repeatedFields(schema: FormSchema): ReadonlySet<NodeId> {
  const fields = new Set<NodeId>()
  for (const node of Object.values(schema.nodes)) {
    if (node.kind !== 'repeat') continue
    for (const child of nodesInScope(schema.nodes, node.children)) {
      if (child.kind === 'field') fields.add(child.id)
    }
  }
  return fields
}
