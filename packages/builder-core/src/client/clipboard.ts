import { Err, Ok, v } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { blockFragmentSchema, dataKeySchema, instantiateFragment, nodeIdSchema, resolveText } from '@wrongform/schema'
import type { BlockFragment, DataKey, FormSchema, KeyRename, Locale, NodeId, Variable } from '@wrongform/schema'
import { collectNodes, nodePosition } from '../ops/apply.js'
import { parentRefSchema } from '../ops/schemas.js'
import type { NodeRegistry, Op, OpError, ParentRef } from '../ops/types.js'
import { rewriteExpression, rewriteNode } from './clipboard-expressions.js'
import type { Rebind } from './clipboard-expressions.js'
import { nodesInScope } from './scope.js'

const payloadSchema = v.json(v.strictObject({
  kind: v.literal('wrongform/nodes'), version: v.literal(1), fragment: blockFragmentSchema,
  sourceRepeats: v.record(nodeIdSchema, v.array(nodeIdSchema).min(1).max(2)).exactOptional(),
}))

export type ClipboardPayload = v.infer<typeof payloadSchema>
export const builderClipboardType = 'application/vnd.wrongform.nodes+json'

export interface PastePlan {
  readonly ops: Op[]
  readonly nodeIds: ReadonlyMap<NodeId, NodeId>
  readonly keyRenames: readonly KeyRename[]
}

interface PasteLink {
  readonly blockId: string
  readonly version: number
  readonly instanceId: string
  readonly preferredNodeIds?: ReadonlyMap<NodeId, NodeId>
  readonly preferredKeys?: ReadonlyMap<NodeId, DataKey>
}

function ancestors(schema: FormSchema, id: NodeId): NodeId[] {
  const repeats: NodeId[] = []
  let position = nodePosition(schema, id)
  while (position && 'node' in position.parent && repeats.length < 2) {
    const parent: NodeId = position.parent.node
    if (schema.nodes[parent]?.kind === 'repeat') repeats.push(parent)
    position = nodePosition(schema, parent)
  }
  return repeats
}

export function copyNodes(schema: FormSchema, selection: readonly NodeId[]): ClipboardPayload {
  const selected = new Set(selection)
  const fragment: BlockFragment = { rootIds: [], nodes: {} }
  const sourceRepeats: Record<NodeId, NodeId[]> = {}
  for (const { id } of collectNodes(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (!selected.has(id) || Object.hasOwn(fragment.nodes, id)) continue
    fragment.rootIds.push(id)
    const repeats = ancestors(schema, id)
    if (repeats.length) sourceRepeats[id] = repeats
    for (const node of collectNodes(schema.nodes, [id])) fragment.nodes[node.id] = node
  }
  return structuredClone({ kind: 'wrongform/nodes', version: 1, fragment,
    ...(Object.keys(sourceRepeats).length > 0 && { sourceRepeats }),
  })
}

export function writeBuilderClipboard(
  data: Pick<DataTransfer, 'setData'>, payload: ClipboardPayload, locale: Locale, defaultLocale: Locale = locale,
): void {
  if (!payload.fragment.rootIds.length) return
  const labels = collectNodes(payload.fragment.nodes, payload.fragment.rootIds).map(node =>
    (node.label && resolveText(node.label, locale, defaultLocale)) || ('key' in node ? node.key : node.type))
  data.setData(builderClipboardType, JSON.stringify(payload))
  data.setData('text/plain', labels.join('\n'))
}

export function readBuilderClipboard(data: Pick<DataTransfer, 'getData'>): ClipboardPayload | undefined {
  try {
    const raw: unknown = JSON.parse(data.getData(builderClipboardType))
    const parsed = payloadSchema.safeParse(raw)
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

function destination(schema: FormSchema, target: ParentRef) {
  if ('page' in target) {
    const page = schema.pages.find(page => page.id === target.page)
    return page && { children: page.children, repeat: undefined }
  }
  const node = schema.nodes[target.node]
  if (node?.kind !== 'repeat' && node?.kind !== 'section') return undefined
  return { children: node.children, repeat: node.kind === 'repeat' ? node.id : ancestors(schema, node.id)[0] }
}

function variableNames(current: readonly Variable[], incoming: readonly Variable[]): Map<string, string> | undefined {
  const names = new Set(incoming.map(variable => variable.name))
  if (names.size !== incoming.length || [...names].some(name => !dataKeySchema.safeParse(name).success)) return undefined
  const occupied = new Set(current.map(variable => variable.name))
  const reserved = new Set([...names, ...occupied])
  const renamed = new Map<string, string>()
  for (const name of names) {
    if (!occupied.has(name)) continue
    let number = 2
    let next: string
    do {
      const suffix = `_${number++}`
      next = name.slice(0, 64 - suffix.length) + suffix
    } while (reserved.has(next))
    renamed.set(name, next)
    reserved.add(next)
  }
  return renamed
}

export function pasteNodes(schema: FormSchema, raw: ClipboardPayload, target: ParentRef, index: number, registry?: NodeRegistry): Result<Op[], OpError> {
  const plan = planClipboardPaste(schema, raw, target, index, registry)
  return plan.success ? Ok(plan.data.ops) : plan
}

export function planClipboardPaste(schema: FormSchema, raw: ClipboardPayload, target: ParentRef, index: number,
  registry?: NodeRegistry, link?: PasteLink): Result<PastePlan, OpError> {
  const parsed = payloadSchema.safeParse(raw)
  const parent = parentRefSchema.safeParse(target)
  if (!parsed.success || !parent.success) return Err({ code: 'invalid_op' })
  const { fragment, sourceRepeats = {} } = parsed.data
  const roots = new Set<string>(fragment.rootIds)
  if (Object.keys(sourceRepeats).some(id => !roots.has(id))) return Err({ code: 'invalid_op' })
  if (!fragment.rootIds.length && !Object.keys(fragment.nodes).length && !fragment.variables?.length) {
    return Ok({ ops: [], nodeIds: new Map(), keyRenames: [] })
  }
  const into = destination(schema, parent.data)
  if (!into) return Err({ code: 'parent_deleted' })
  if (!Number.isSafeInteger(index) || index < 0 || index > into.children.length) return Err({ code: 'invalid_index', path: ['index'] })
  const owner = into.repeat && schema.nodes[into.repeat]
  const scope = owner && owner.kind === 'repeat' ? owner.children : schema.pages.flatMap(page => page.children)
  const existingKeys = Array.from(nodesInScope(schema.nodes, scope)).flatMap(node => 'key' in node ? [node.key] : [])
  const rootScopes = new Map<NodeId, NodeId>()
  for (const id of fragment.rootIds) {
    const repeat = sourceRepeats[id]?.[0]
    if (repeat) rootScopes.set(id, repeat)
  }
  const validated = instantiateFragment(fragment, {
    existingKeys, rootScopes, existingNodeIds: Object.values(schema.nodes).map(node => node.id),
    ...(link?.preferredNodeIds && { preferredNodeIds: link.preferredNodeIds }),
    ...(link?.preferredKeys && { preferredKeys: link.preferredKeys }),
  })
  if (!validated.success) return Err({ code: 'invalid_structure', issues: validated.error, path: validated.error[0]?.path ?? [] })
  const { fragment: copy, nodeIds, keyRenames } = validated.data
  const variables = copy.variables ?? []
  const names = variableNames(schema.variables, variables)
  if (!names) return Err({ code: 'invalid_value', path: ['fragment', 'variables'] })

  const bindings = new Map<NodeId | undefined, Map<string, string>>()
  function bindKeys(roots: readonly NodeId[], repeat: NodeId | undefined) {
    const keys = bindings.get(repeat) ?? new Map<string, string>()
    for (const node of nodesInScope(fragment.nodes, roots)) {
      const copied = copy.nodes[nodeIds.get(node.id)!]
      if ('key' in node && copied && 'key' in copied) keys.set(node.key, copied.key)
    }
    bindings.set(repeat, keys)
  }
  for (const root of fragment.rootIds) bindKeys([root], rootScopes.get(root))
  if (link?.preferredKeys?.size) {
    for (const node of Object.values(fragment.nodes)) if (node.kind === 'repeat') bindKeys(node.children, node.id)
  }

  let inaccessible = false
  const rewrite = (repeats: readonly NodeId[], depth: number) => (expression: string): string => {
    const rebind: Rebind = (reference, listItem) => {
      const { context, name } = reference
      if (context === 'var') return { context, name: names.get(name) ?? name }
      const scopeId = context === 'item' ? repeats[0] : context === 'parent' ? repeats[1] : undefined
      if (context && !scopeId) return undefined
      const key = bindings.get(scopeId)?.get(name)
      if (!key) return undefined
      if (context && scopeId && fragment.nodes[scopeId]?.kind === 'repeat') return { context, name: key }
      if (!into.repeat) return { name: key }
      if (depth === 0 && !listItem) return { context: 'item', name: key }
      if (depth === 1) return { context: 'parent', name: key }
      inaccessible = true
      return undefined
    }
    return rewriteExpression(expression, rebind)
  }

  const pending = fragment.rootIds.map(id => ({ id, repeats: sourceRepeats[id] ?? [], depth: 0 }))
  for (const entry of pending) {
    const { id, repeats, depth } = entry
    const node = fragment.nodes[id]!
    const targetId = nodeIds.get(id)!
    const childrenRepeats = node.kind === 'repeat' ? [id, ...repeats] : repeats
    const childrenDepth = node.kind === 'repeat' ? depth + 1 : depth
    const edit = rewrite(repeats, depth)
    const definition = registry?.(node.type, node.typeVersion)
    const updated = { ...rewriteNode(copy.nodes[targetId]!, edit, rewrite(childrenRepeats, childrenDepth),
      definition?.textTemplates ?? [], definition?.expressionProps) }
    if (link) updated.blockRef = { blockId: link.blockId, version: link.version, detached: false,
      link: { instanceId: link.instanceId, sourceNodeId: id } }
    else delete updated.blockRef
    copy.nodes[targetId] = updated
    if (node.kind === 'repeat' || node.kind === 'section') {
      for (const child of node.children) pending.push({ id: child, repeats: childrenRepeats, depth: childrenDepth })
    }
  }

  const rewriteVariable = rewrite([], Number.POSITIVE_INFINITY)
  const ops: Op[] = variables.map(variable => ({ kind: 'variable.upsert',
    variable: { name: names.get(variable.name) ?? variable.name, value: rewriteVariable(variable.value) },
  }))
  if (inaccessible) return Err({ code: 'invalid_value', path: ['fragment'] })
  for (const [offset, id] of copy.rootIds.entries()) {
    ops.push({ kind: 'node.insert', parent: parent.data, index: index + offset,
      node: copy.nodes[id]!, descendants: collectNodes(copy.nodes, [id]).slice(1),
    })
  }
  return Ok({ ops, nodeIds, keyRenames })
}
