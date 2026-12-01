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
