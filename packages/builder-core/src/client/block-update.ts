import type { EngineRegistry } from '@wrongform/engine'
import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import type { DataKey, FormSchema, NodeId } from '@wrongform/schema'
import { apply, collectNodes, nodePosition, sectionGroupPosition } from '../ops/apply.js'
import type { NodeRegistry, Op, ParentRef } from '../ops/types.js'
import type { BlockCatalogEntry } from './block-insertion.js'
import { linkedBlockNodes } from './block-instance.js'
import { planClipboardPaste } from './clipboard.js'
import { MAX_DRAFT_OPS } from './draft-protocol.js'
import { introducesAnalysisErrors } from './draft-diagnostics.js'

export type BlockUpdateError = 'unavailable' | 'placement' | 'fields' | 'rules' | 'too-large'

function siblings(schema: FormSchema, parent: ParentRef): readonly NodeId[] {
  if ('page' in parent) return schema.pages.find(page => page.id === parent.page)?.children ?? []
  const node = schema.nodes[parent.node]
  return node && 'children' in node ? node.children : []
}

export function planBlockUpdate(schema: FormSchema, anchor: NodeId, block: BlockCatalogEntry, registry: NodeRegistry,
  engine: EngineRegistry): Result<{ readonly ops: readonly Op[] }, BlockUpdateError> {
  const reference = schema.nodes[anchor]?.blockRef
  if (!reference?.link || reference.detached || block.source !== 'tenant' || block.id !== reference.blockId
    || block.version <= reference.version || !block.fragment.rootIds.length) return Err('unavailable')
  const { instanceId } = reference.link
  const members = linkedBlockNodes(schema, anchor)
  const memberIds = new Set(members.map(node => node.id))
  const preferredNodeIds = new Map<NodeId, NodeId>()
  const preferredKeys = new Map<NodeId, DataKey>()
  const roots: NodeId[] = []
  for (const node of members) {
    const ref = node.blockRef
    const source = ref?.link?.sourceNodeId
    if (!ref || !source || ref.version !== reference.version || preferredNodeIds.has(source)) return Err('unavailable')
    preferredNodeIds.set(source, node.id)
    const replacement = block.fragment.nodes[source]
    if ('key' in node && replacement && 'key' in replacement) preferredKeys.set(source, node.key)
    const position = nodePosition(schema, node.id)
    if (!position) return Err('placement')
    if ('page' in position.parent || !memberIds.has(position.parent.node)) roots.push(node.id)
  }
  const location = sectionGroupPosition(schema, roots)
  const subtree = collectNodes(schema.nodes, roots)
  if (!location || subtree.length !== memberIds.size || subtree.some(node => !memberIds.has(node.id))) return Err('placement')
  const rootIds = new Set(roots)
  const slots: number[] = []
  for (const [index, id] of siblings(schema, location.parent).entries()) {
    if (rootIds.has(id)) slots.push(index - slots.length)
  }

  const ops: Op[] = []
  let preview = schema
  function applyOp(op: Op): boolean {
    const applied = apply(preview, op, registry)
    if (!applied.success) return false
    preview = applied.data.schema
    ops.push(op)
    return true
  }
  for (const id of location.members) if (!applyOp({ kind: 'node.delete', nodeId: id })) return Err('placement')
  const paste = planClipboardPaste(preview, { kind: 'wrongform/nodes', version: 1, fragment: block.fragment }, location.parent, location.index, registry,
    { blockId: block.id, version: block.version, instanceId, preferredNodeIds, preferredKeys })
  if (!paste.success) return Err('fields')
  if (ops.length + paste.data.ops.length > MAX_DRAFT_OPS) return Err('too-large')
  let inserted = 0
  for (const op of paste.data.ops) {
    let next = op
    if (op.kind === 'node.insert') {
      next = { ...op, index: (slots[inserted] ?? slots.at(-1)!) + inserted }
      inserted += 1
    }
    if (!applyOp(next)) return Err('fields')
  }
  if (introducesAnalysisErrors(schema, preview, engine)) return Err('rules')
  return Ok({ ops })
}
