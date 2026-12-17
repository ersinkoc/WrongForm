import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { checkKey, inspectForest } from './checks/forest.js'
import { newId } from './ids.js'
import { checkoutFieldMappingSchema } from './payments.js'
import type { BlockFragment, BlockRef, DataKey, Issue, NodeId } from './types.js'
import { blockFragmentSchema, dataKeySchema, nodeIdSchema } from './validators.js'

// Global structured clone is shared by Node and browser runtimes.
declare function structuredClone<T>(value: T): T

export interface FragmentOptions {
  existingKeys?: Iterable<DataKey>
  existingNodeIds?: Iterable<NodeId>
  rootScopes?: ReadonlyMap<NodeId, NodeId>
  block?: Pick<BlockRef, 'blockId' | 'version'>
  preferredNodeIds?: ReadonlyMap<NodeId, NodeId>
  preferredKeys?: ReadonlyMap<NodeId, DataKey>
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

function scopeKeys(fragment: BlockFragment, roots: readonly NodeId[]): Map<NodeId, DataKey> {
  const keys = new Map<NodeId, DataKey>()
  const remaining = roots.toReversed()
  while (remaining.length) {
    const node = fragment.nodes[remaining.pop()!]
    if (!node) continue
    if ('key' in node) keys.set(node.id, node.key)
    if (node.kind === 'section') for (const child of node.children.toReversed()) remaining.push(child)
  }
  return keys
}

function allocateKeys(keys: ReadonlyMap<NodeId, DataKey>, existingKeys: Iterable<DataKey>,
  preferred: ReadonlyMap<NodeId, DataKey> | undefined, names: Map<NodeId, DataKey>): Issue | undefined {
  const occupied = new Set(existingKeys)
  const reserved = new Set([...occupied, ...keys.values()])
  for (const id of keys.keys()) {
    const wanted = preferred?.get(id)
    if (wanted === undefined) continue
    const path = ['nodes', id, 'key']
    if (!dataKeySchema.safeParse(wanted).success) return { code: 'key.invalid', severity: 'error', path }
    if (occupied.has(wanted)) return { code: 'key.duplicate', severity: 'error', path }
    occupied.add(wanted)
    reserved.add(wanted)
    names.set(id, wanted)
  }
  for (const [id, from] of keys) {
    if (names.has(id)) continue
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
    names.set(id, to)
  }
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
  for (const { id } of nodes) {
    const wanted = options.preferredNodeIds?.get(id)
    if (wanted === undefined) continue
    if (usedIds.has(wanted) || !nodeIdSchema.safeParse(wanted).success) {
      return Err([{ code: 'schema.invalid', severity: 'error', path: ['nodes', id, 'id'] }])
    }
    usedIds.add(wanted)
    nodeIds.set(id, wanted)
  }
  for (const node of nodes) usedIds.add(node.id)
  for (const node of nodes) {
    if (nodeIds.has(node.id)) continue
    let candidate = newId('nd')
    while (usedIds.has(candidate)) candidate = newId('nd')
    usedIds.add(candidate)
    nodeIds.set(node.id, candidate)
  }
  const remapId = (id: NodeId): NodeId => nodeIds.get(id) ?? id
  const keyById = new Map<NodeId, DataKey>()
  const scopes = [forest.topLevelKeys]
  if (options.preferredKeys?.size) {
    for (const node of nodes) if (node.kind === 'repeat') scopes.push(scopeKeys(fragment, node.children))
  }
  const keyRenames: KeyRename[] = []
  for (const [index, keys] of scopes.entries()) {
    const issue = allocateKeys(keys, index === 0 ? options.existingKeys ?? [] : [], options.preferredKeys, keyById)
    if (issue) return Err([issue])
    for (const [id, from] of keys) {
      const to = keyById.get(id)
      if (to !== undefined && to !== from) keyRenames.push({ nodeId: remapId(id), from, to })
    }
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
      case 'field': {
        const mapping = /^payment-[a-z][a-z0-9-]*\/payment$/u.test(node.type)
          ? checkoutFieldMappingSchema.safeParse(node.props.checkoutFields).data : undefined
        const props = mapping ? { ...node.props, checkoutFields: Object.fromEntries(
          Object.entries(mapping).map(([name, source]) => [name, remapId(source)]),
        ) } : node.props
        remapped[id] = { ...node, ...copy, key: keyById.get(node.id) ?? node.key, props }
        break
      }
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
