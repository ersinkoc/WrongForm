import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { checkBlockFragment, emptySchema, newId } from '@wrongform/schema'
import type { BlockFragment, FormSchema, Node, NodeId, Text, Variable } from '@wrongform/schema'
import type { NodeRegistry, OpError, ParentRef } from '../ops/types.js'
import { copyNodes, planClipboardPaste } from './clipboard.js'
import type { PastePlan } from './clipboard.js'
import { rewriteExpression, rewriteNode } from './clipboard-expressions.js'
import type { Rebind } from './clipboard-expressions.js'

export type BlockCatalogEntry = {
  readonly id: string
  readonly label: Text
  readonly category?: string
  readonly description?: string
  readonly fragment: BlockFragment
} & ({ readonly source: 'plugin' } | { readonly source: 'tenant'; readonly version: number })

function referencedVariables(fragment: BlockFragment, variables: readonly Variable[], registry: NodeRegistry): Variable[] {
  const available = new Map(variables.map(variable => [variable.name, variable]))
  const referenced = new Set<string>()
  const pending: Variable[] = []
  const keep: Rebind = ({ context, name }) => {
    const variable = available.get(name)
    if (context !== 'var' || !variable || referenced.has(name)) return
    referenced.add(name)
    pending.push(variable)
  }
  const inspect = (source: string) => rewriteExpression(source, keep)
  for (const node of Object.values(fragment.nodes)) {
    const definition = registry(node.type, node.typeVersion)
    rewriteNode(node, inspect, inspect, definition?.textTemplates ?? [], definition?.expressionProps)
  }
  for (const variable of pending) inspect(variable.value)
  return variables.filter(variable => referenced.has(variable.name))
}

export function packBlockSelection(schema: FormSchema, selection: readonly NodeId[], registry: NodeRegistry, blockId?: string): Result<BlockFragment, OpError> {
  const payload = copyNodes(schema, selection)
  if (!payload.fragment.rootIds.length) return Err({ code: 'invalid_value', path: ['rootIds'] })
  const variables = referencedVariables(payload.fragment, schema.variables, registry)
  const source = { ...payload, fragment: { ...payload.fragment, variables } }
  const blank = emptySchema(schema.settings.defaultLocale)
  const page = blank.pages[0]!
  const plan = planClipboardPaste(blank, source, { page: page.id }, 0, registry)
  if (!plan.success) return plan
  const originals = new Map<NodeId, NodeId>()
  const seen = new Set<NodeId>()
  for (const [sourceId, destination] of plan.data.nodeIds) {
    const ref = payload.fragment.nodes[sourceId]?.blockRef
    const id = ref && ref.blockId === blockId ? ref.link?.sourceNodeId ?? sourceId : sourceId
    if (seen.has(id)) return Err({ code: 'id_conflict', path: ['nodes', sourceId] })
    seen.add(id)
    originals.set(destination, id)
  }
  const normalized: Variable[] = []
  const fragment: BlockFragment = { rootIds: [], nodes: {}, variables: normalized }
  const restoreId = (id: NodeId) => originals.get(id) ?? id
  function collect(node: Node) {
    const id = restoreId(node.id)
    fragment.nodes[id] = 'children' in node ? { ...node, id, children: node.children.map(restoreId) } : { ...node, id }
  }
  for (const op of plan.data.ops) {
    if (op.kind === 'variable.upsert') normalized.push(op.variable)
    if (op.kind === 'node.insert') {
      fragment.rootIds.push(restoreId(op.node.id))
      collect(op.node)
      op.descendants.forEach(collect)
    }
  }
  const issues = checkBlockFragment(fragment)
  return issues.length ? Err({ code: 'invalid_structure', issues, path: issues[0]?.path ?? [] }) : Ok(fragment)
}

export function planBlockInsertion(schema: FormSchema, block: BlockCatalogEntry, parent: ParentRef, index: number,
  registry: NodeRegistry): Result<PastePlan, OpError> {
  if (!block.fragment.rootIds.length) return Err({ code: 'invalid_value', path: ['rootIds'] })
  const link = block.source === 'tenant' ? { blockId: block.id, version: block.version, instanceId: newId('bki') } : undefined
  return planClipboardPaste(schema, { kind: 'wrongform/nodes', version: 1, fragment: block.fragment }, parent, index, registry, link)
}
