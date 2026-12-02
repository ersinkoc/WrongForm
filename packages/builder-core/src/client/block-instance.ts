import type { FormSchema, Node, NodeId } from '@wrongform/schema'
import type { Op } from '../ops/types.js'

export function linkedBlockNodes(schema: FormSchema, id: NodeId): readonly Node[] {
  const node = schema.nodes[id]
  const ref = node?.blockRef
  if (!node || !ref || ref.detached) return []
  const instanceId = ref.link?.instanceId
  if (!instanceId) return [node]
  return Object.values(schema.nodes).filter(peer => {
    const candidate = peer.blockRef
    return candidate && !candidate.detached && candidate.blockId === ref.blockId && candidate.link?.instanceId === instanceId
  })
}

export function planBlockDetach(schema: FormSchema, id: NodeId): readonly Op[] {
  return linkedBlockNodes(schema, id).map(node => ({
    kind: 'node.set', nodeId: node.id, path: ['blockRef'], value: { ...node.blockRef, detached: true },
  }))
}
