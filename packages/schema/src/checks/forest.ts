import type { DataKey, Issue, Node, NodeId } from '../types.js'
import { DATA_KEY_PATTERN } from '../validators.js'

export interface NodeReference {
  id: NodeId
  path: Issue['path']
}

export function checkKey(key: DataKey, scope: Set<DataKey>, path: Issue['path'], issues: Issue[]): void {
  if (!DATA_KEY_PATTERN.test(key)) issues.push({ code: 'key.invalid', severity: 'error', path })
  if (scope.has(key)) issues.push({ code: 'key.duplicate', severity: 'error', path })
  scope.add(key)
}

export function inspectForest(roots: NodeReference[], nodes: Record<NodeId, Node>, rootScopes?: ReadonlyMap<NodeId, NodeId>): {
  issues: Issue[]
  topLevelKeys: Map<NodeId, DataKey>
} {
  const issues: Issue[] = []
  const visited = new Set<string>()
  const topLevelKeys = new Map<NodeId, DataKey>()
  const formScope = new Set<DataKey>()
  const repeatScopes = new Map<NodeId, Set<DataKey>>()
  const pending = roots.map(ref => {
    const repeatId = rootScopes?.get(ref.id)
    const scope = repeatId ? repeatScopes.get(repeatId) ?? new Set<DataKey>() : formScope
    if (repeatId) repeatScopes.set(repeatId, scope)
    return { ...ref, scope, depth: 0 }
  }).reverse()
  for (let next = pending.pop(); next; next = pending.pop()) {
    const { id, path, scope, depth } = next
    const node = Object.hasOwn(nodes, id) ? nodes[id] : undefined
    if (!node) {
      issues.push({ code: 'schema.invalid', severity: 'error', path })
      continue
    }
    if (visited.has(id)) {
      issues.push({ code: 'node.multi_parent', severity: 'error', path })
      continue
    }
    visited.add(id)
    if (node.kind === 'field' || node.kind === 'repeat') {
      checkKey(node.key, scope, ['nodes', id, 'key'], issues)
      if (depth === 0) topLevelKeys.set(id, node.key)
    }
    if (node.kind !== 'repeat' && node.kind !== 'section') continue
    const childScope = node.kind === 'repeat' ? new Set<DataKey>() : scope
    const childDepth = node.kind === 'repeat' ? depth + 1 : depth
    if (node.kind === 'repeat' && childDepth > 3) {
      issues.push({ code: 'schema.invalid', severity: 'error', path: ['nodes', id] })
    }
    for (let index = node.children.length - 1; index >= 0; index--) {
      const child = node.children[index]
      if (child) pending.push({ id: child, path: ['nodes', id, 'children', index], scope: childScope, depth: childDepth })
    }
  }
  for (const [id, node] of Object.entries(nodes)) {
    if (node.id !== id) issues.push({ code: 'schema.invalid', severity: 'error', path: ['nodes', id, 'id'] })
    if (!visited.has(id)) issues.push({ code: 'node.orphan', severity: 'error', path: ['nodes', id] })
  }
  return { issues, topLevelKeys }
}
