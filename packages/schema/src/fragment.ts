import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { checkKey, inspectForest } from './checks/forest.js'
import { newId } from './ids.js'
import type { BlockFragment, BlockRef, DataKey, Issue, NodeId } from './types.js'
import { blockFragmentSchema } from './validators.js'

// Global structured clone is shared by Node and browser runtimes.
declare function structuredClone<T>(value: T): T

export interface FragmentOptions {
  existingKeys?: Iterable<DataKey>
  existingNodeIds?: Iterable<NodeId>
  rootScopes?: ReadonlyMap<NodeId, NodeId>
  block?: Pick<BlockRef, 'blockId' | 'version'>
}

export interface KeyRename {
  nodeId: NodeId
  from: DataKey
  to: DataKey
}

export interface InstantiatedFragment {
  fragment: BlockFragment
  nodeIds: ReadonlyMap<NodeId, NodeId>
  keyRenames: KeyRename[]
}

export function checkBlockFragment(fragment: BlockFragment): Issue[] {
  const { rootIds, nodes, variables = [] } = fragment
  const { issues } = inspectForest(rootIds.map((id, index) => ({ id, path: ['rootIds', index] })), nodes)
  if (!rootIds.length) issues.push({ code: 'schema.invalid', severity: 'error', path: ['rootIds'] })
  const names = new Set<DataKey>()
  variables.forEach(({ name }, index) => checkKey(name, names, ['variables', index, 'name'], issues))
  for (const [id, node] of Object.entries(nodes)) {
    if (node.blockRef) issues.push({ code: 'schema.invalid', severity: 'error', path: ['nodes', id, 'blockRef'] })
  }
  return issues
}

export function instantiateFragment(raw: unknown, options: FragmentOptions = {}): Result<InstantiatedFragment, Issue[]> {
  const result = blockFragmentSchema.safeParse(raw)
  if (!result.success) return Err(result.error.issues.map(issue => ({
    code: 'schema.invalid',
    severity: 'error',
    path: issue.path.map(key => typeof key === 'number' ? key : String(key)),
  })))

  let fragment: BlockFragment
  try {
    fragment = structuredClone(result.data)
  } catch {
    return Err([{ code: 'schema.invalid', severity: 'error', path: ['nodes'] }])
  }
  const forest = inspectForest(fragment.rootIds.map((id, index) => ({ id, path: ['rootIds', index] })), fragment.nodes, options.rootScopes)
  if (forest.issues.length) return Err(forest.issues)

  const nodes = Object.values(fragment.nodes)
  const usedIds = new Set(options.existingNodeIds)
  const nodeIds = new Map<NodeId, NodeId>()
  for (const node of nodes) usedIds.add(node.id)
  for (const node of nodes) {
    let candidate = newId('nd')
    while (usedIds.has(candidate)) candidate = newId('nd')
    usedIds.add(candidate)
    nodeIds.set(node.id, candidate)
  }
  const remapId = (id: NodeId): NodeId => nodeIds.get(id) ?? id
  const occupied = new Set(options.existingKeys)
  const reserved = new Set([...occupied, ...forest.topLevelKeys.values()])
  const keyById = new Map<NodeId, DataKey>()
  const keyRenames: KeyRename[] = []
  for (const [oldId, from] of forest.topLevelKeys) {
    if (!occupied.has(from)) {
      occupied.add(from)
      continue
    }
    let index = 2
    let to: DataKey
    do {
      const suffix = `_${index++}`
      to = from.slice(0, 64 - suffix.length) + suffix
    } while (reserved.has(to))
    reserved.add(to)
    keyById.set(oldId, to)
    keyRenames.push({ nodeId: remapId(oldId), from, to })
  }

  const roots = new Set(fragment.rootIds)
  const remapped: BlockFragment['nodes'] = {}
  for (const node of nodes) {
    const id = remapId(node.id)
    const blockRef = options.block && roots.has(node.id) ? { ...options.block, detached: false } : node.blockRef
    const copy = { id, ...(blockRef && { blockRef }) }
    switch (node.kind) {
      case 'repeat':
        remapped[id] = { ...node, ...copy, key: keyById.get(node.id) ?? node.key, children: node.children.map(remapId) }
        break
      case 'section':
        remapped[id] = { ...node, ...copy, children: node.children.map(remapId) }
        break
      case 'field':
        remapped[id] = { ...node, ...copy, key: keyById.get(node.id) ?? node.key }
        break
      case 'display':
        remapped[id] = { ...node, ...copy }
        break
    }
  }
  return Ok({
    fragment: { ...fragment, nodes: remapped, rootIds: fragment.rootIds.map(remapId) },
    nodeIds,
    keyRenames,
  })
}
