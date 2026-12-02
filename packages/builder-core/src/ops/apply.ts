import { Err, Ok } from '@oxog/vld'
import type { Result } from '@oxog/vld'
import { formSettingsSchema, hasLocale, nodeSchema, pageSchema, printSettingsSchema, submitSettingsSchema } from '@wrongform/schema'
import type { ContainerNode, FormSchema, Node, NodeId, Page } from '@wrongform/schema'
import { planFormRestore } from '../diff.js'
import { editProperty, undoFormProperty, undoNodeProperty, undoPageProperty } from './inverse.js'
import { opSchema } from './schemas.js'
import type { AppliedOp, NodeRegistry, Op, OpError, ParentRef } from './types.js'
import { accepts, structureError, validateProps } from './validate.js'

type ApplyResult = Result<AppliedOp, OpError>
type NodeTable = FormSchema['nodes']
type Parent = { readonly kind: 'page'; readonly page: Page; readonly index: number } | { readonly kind: 'node'; readonly node: ContainerNode }

function nodeAt(nodes: NodeTable, id: NodeId): Node | undefined {
  return Object.hasOwn(nodes, id) ? nodes[id] : undefined
}

function isContainer(node: Node | undefined): node is ContainerNode {
  return node?.kind === 'section' || node?.kind === 'repeat'
}

function resolveParent(schema: FormSchema, reference: ParentRef): Parent | undefined {
  if ('node' in reference) {
    const node = nodeAt(schema.nodes, reference.node)
    return isContainer(node) ? { kind: 'node', node } : undefined
  }
  const index = schema.pages.findIndex(page => page.id === reference.page)
  const page = schema.pages[index]
  return page ? { kind: 'page', page, index } : undefined
}

function findParent(schema: FormSchema, child: NodeId): Parent | undefined {
  const index = schema.pages.findIndex(page => page.children.includes(child))
  const page = schema.pages[index]
  if (page) return { kind: 'page', page, index }
  const owner = Object.values(schema.nodes).find((node): node is ContainerNode => isContainer(node) && node.children.includes(child))
  return owner ? { kind: 'node', node: owner } : undefined
}

function childrenOf(parent: Parent): NodeId[] {
  return parent.kind === 'page' ? parent.page.children : parent.node.children
}

function parentRef(parent: Parent): ParentRef {
  return parent.kind === 'page' ? { page: parent.page.id } : { node: parent.node.id }
}

export function nodePosition(schema: FormSchema, nodeId: NodeId): { readonly parent: ParentRef; readonly index: number } | undefined {
  const found = findParent(schema, nodeId)
  return found && { parent: parentRef(found), index: childrenOf(found).indexOf(nodeId) }
}

export type NodeDropTarget = { readonly anchor: NodeId } | { readonly container: ParentRef }

export function sectionGroupPosition(schema: FormSchema, selection: readonly NodeId[]): {
  readonly parent: ParentRef
  readonly index: number
  readonly members: readonly NodeId[]
} | undefined {
  const [first] = selection
  const parent = first && findParent(schema, first)
  if (!parent) return
  const chosen = new Set(selection)
  const siblings = childrenOf(parent)
  const members = siblings.filter(id => chosen.has(id))
  const [earliest] = members
  if (!earliest || members.length !== chosen.size) return
  return { parent: parentRef(parent), index: siblings.indexOf(earliest), members }
}

export function siblingDropTarget(schema: FormSchema, id: NodeId, direction: -1 | 1): NodeDropTarget | undefined {
  const parent = findParent(schema, id)
  if (!parent) return
  const siblings = childrenOf(parent)
  const anchor = siblings[siblings.indexOf(id) + direction]
  return anchor === undefined ? undefined : { anchor }
}

export function nodeDropPosition(
  schema: FormSchema, target: NodeDropTarget, moving?: NodeId,
): { readonly parent: ParentRef; readonly index: number } | undefined {
  const parent = 'container' in target ? resolveParent(schema, target.container) : findParent(schema, target.anchor)
  if (!parent) return
  const children = childrenOf(parent)
  let index = 'container' in target ? children.length : children.indexOf(target.anchor)
  if (moving !== undefined) {
    const source = findParent(schema, moving)
    if (!source || (parent.kind === 'node' && collectNodes(schema.nodes, [moving]).some(node => node.id === parent.node.id))) return
    const sameParent = parent.kind === 'page' ? source.kind === 'page' && source.page.id === parent.page.id
      : source.kind === 'node' && source.node.id === parent.node.id
    if (sameParent && 'container' in target) index -= 1
    if (sameParent && children.indexOf(moving) === index) return
  }
  return { parent: parentRef(parent), index }
}

function replaceChildren(schema: FormSchema, parent: Parent, children: NodeId[]): FormSchema {
  if (parent.kind === 'page') return { ...schema, pages: schema.pages.with(parent.index, { ...parent.page, children }) }
  return { ...schema, nodes: { ...schema.nodes, [parent.node.id]: { ...parent.node, children } } }
}

export function collectNodes(nodes: NodeTable, rootIds: readonly NodeId[]): Node[] {
  const seen = new Set<NodeId>()
  const result: Node[] = []
  const remaining = rootIds.toReversed()
  for (let id = remaining.pop(); id; id = remaining.pop()) {
    if (seen.has(id)) continue
    seen.add(id)
    const node = nodeAt(nodes, id)
    if (!node) continue
    result.push(node)
    if (isContainer(node)) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        const child = node.children[i]
        if (child) remaining.push(child)
      }
    }
  }
  return result
}

function addNodes(current: NodeTable, additions: readonly Node[], registry: NodeRegistry): Result<NodeTable, OpError> {
  if (additions.length === 0) return Ok(current)
  const next = { ...current }
  for (const node of additions) {
    if (Object.hasOwn(next, node.id)) return Err({ code: 'id_conflict', path: ['nodes', node.id] })
    const error = validateProps(node, registry, false, [])
    if (error) return Err(error)
    next[node.id] = node
  }
  return Ok(next)
}

function removeNodes(current: NodeTable, removed: readonly Node[]): NodeTable {
  if (removed.length === 0) return current
  const next = { ...current }
  for (const node of removed) delete next[node.id]
  return next
}

function applied(schema: FormSchema, ...inverse: Op[]): ApplyResult {
  const invalid = structureError(schema)
  return invalid ? Err(invalid) : Ok({ schema, inverse })
}

function editNode(schema: FormSchema, op: Extract<Op, { kind: 'node.set' | 'node.unset' }>, registry: NodeRegistry): ApplyResult {
  const current = nodeAt(schema.nodes, op.nodeId)
  if (!current) return Err({ code: 'target_deleted', path: ['nodes', op.nodeId] })
  const result = editProperty(current, op.path, op.kind === 'node.set' ? { value: op.value } : {})
  if (!result.success) return result
  const { value, restore } = result.data
  if (!restore) return applied(schema)
  if (!accepts(nodeSchema, value)) return Err({ code: 'invalid_value', path: ['nodes', op.nodeId, ...op.path] })
  if (op.path[0] === 'props') {
    const reversePath = 'value' in restore.previous ? restore.path.slice(1) : undefined
    const error = validateProps(value, registry, true, op.kind === 'node.set' ? op.path.slice(1) : undefined)
      ?? validateProps(current, registry, true, reversePath)
    if (error) return Err(error)
  }
  return applied({ ...schema, nodes: { ...schema.nodes, [op.nodeId]: value } }, undoNodeProperty(op.nodeId, restore))
}

function editPage(schema: FormSchema, op: Extract<Op, { kind: 'page.set' | 'page.unset' }>): ApplyResult {
  const index = schema.pages.findIndex(page => page.id === op.pageId)
  const current = schema.pages[index]
  if (!current) return Err({ code: 'target_deleted', path: ['pages', op.pageId] })
  const result = editProperty(current, op.path, op.kind === 'page.set' ? { value: op.value } : {})
  if (!result.success) return result
  const { value, restore } = result.data
  if (!restore) return applied(schema)
  if (!accepts(pageSchema, value)) return Err({ code: 'invalid_value', path: ['pages', op.pageId, ...op.path] })
  return applied({ ...schema, pages: schema.pages.with(index, value) }, undoPageProperty(op.pageId, restore))
}

function editForm(schema: FormSchema, op: Extract<Op, { kind: 'form.set' | 'form.unset' }>): ApplyResult {
  const result = editProperty(schema, op.path, op.kind === 'form.set' ? { value: op.value } : {})
  if (!result.success) return result
  const { value, restore } = result.data
  if (!restore) return applied(schema)
  const [section] = op.path
  const changed = value[section]
  const inverse = undoFormProperty(restore)
  if (section === 'settings' && accepts(formSettingsSchema, changed)) return applied({ ...schema, settings: changed }, inverse)
  if (section === 'print' && accepts(printSettingsSchema, changed)) return applied({ ...schema, print: changed }, inverse)
  if (section === 'submit' && accepts(submitSettingsSchema, changed)) return applied({ ...schema, submit: changed }, inverse)
  return Err({ code: 'invalid_value', path: op.path })
}

function moveNode(schema: FormSchema, op: Extract<Op, { kind: 'node.move' }>): ApplyResult {
  const source = findParent(schema, op.nodeId)
  if (!source) return Err({ code: 'target_deleted', path: ['nodes', op.nodeId] })
  const destination = resolveParent(schema, op.parent)
  if (!destination) return Err({ code: 'parent_deleted' })
  if ('node' in op.parent) {
    const target = op.parent.node
    if (collectNodes(schema.nodes, [op.nodeId]).some(node => node.id === target)) return Err({ code: 'cycle' })
  }
  const sourceChildren = childrenOf(source)
  const position = sourceChildren.indexOf(op.nodeId)
  const sameParent = source.kind === 'page' ? destination.kind === 'page' && source.index === destination.index
    : destination.kind === 'node' && source.node.id === destination.node.id
  const remaining = sourceChildren.toSpliced(position, 1)
  const targetChildren = sameParent ? remaining : childrenOf(destination)
  if (op.index > targetChildren.length) return Err({ code: 'invalid_index', path: ['index'] })
  if (sameParent && position === op.index) return applied(schema)
  const detached = sameParent ? schema : replaceChildren(schema, source, remaining)
  const moved = replaceChildren(detached, destination, targetChildren.toSpliced(op.index, 0, op.nodeId))
  return applied(moved, { kind: 'node.move', nodeId: op.nodeId, parent: parentRef(source), index: position })
}

function run(schema: FormSchema, op: Op, registry: NodeRegistry): ApplyResult {
  switch (op.kind) {
    case 'node.set':
    case 'node.unset': return editNode(schema, op, registry)
    case 'page.set':
    case 'page.unset': return editPage(schema, op)
    case 'form.set':
    case 'form.unset': return editForm(schema, op)
    case 'form.restore': {
      const nodes = { ...schema.nodes }
      for (const [id, node] of Object.entries(op.nodes) as [NodeId, Node | null][]) {
        if (node) nodes[id] = node
        else delete nodes[id]
      }
      const restored = { ...schema, ...op.form, nodes, pages: op.pages ?? schema.pages }
      const inverse = planFormRestore(restored, schema)
      return inverse ? applied(restored, inverse) : applied(schema)
    }
    case 'form.locale.add': {
      const { locales } = schema.settings
      return hasLocale(locales, op.locale) ? applied(schema)
        : applied({ ...schema, settings: { ...schema.settings, locales: [...locales, op.locale] } },
          { kind: 'form.set', path: ['settings', 'locales'], value: locales })
    }
    case 'node.move': return moveNode(schema, op)
    case 'node.changeType': {
      const current = nodeAt(schema.nodes, op.nodeId)
      if (!current) return Err({ code: 'target_deleted', path: ['nodes', op.nodeId] })
      const next = { ...current, type: op.type, typeVersion: op.typeVersion, props: op.props }
      const invalid = validateProps(next, registry, true, []) ?? validateProps(current, registry, true, [])
      if (invalid) return Err(invalid)
      return applied({ ...schema, nodes: { ...schema.nodes, [op.nodeId]: next } }, {
        kind: 'node.changeType', nodeId: op.nodeId, type: current.type, typeVersion: current.typeVersion, props: current.props,
      })
    }
    case 'node.insert': {
      const parent = resolveParent(schema, op.parent)
      if (!parent) return Err({ code: 'parent_deleted' })
      const children = childrenOf(parent)
      if (op.index > children.length) return Err({ code: 'invalid_index', path: ['index'] })
      const nodes = addNodes(schema.nodes, [op.node, ...op.descendants], registry)
      if (!nodes.success) return nodes
      return applied(replaceChildren({ ...schema, nodes: nodes.data }, parent, children.toSpliced(op.index, 0, op.node.id)),
        { kind: 'node.delete', nodeId: op.node.id })
    }
    case 'node.delete': {
      const current = nodeAt(schema.nodes, op.nodeId)
      const parent = findParent(schema, op.nodeId)
      if (!current || !parent) return Err({ code: 'target_deleted', path: ['nodes', op.nodeId] })
      const removed = collectNodes(schema.nodes, [op.nodeId])
      const children = childrenOf(parent)
      const index = children.indexOf(op.nodeId)
      const detached = replaceChildren(schema, parent, children.toSpliced(index, 1))
      return applied({ ...detached, nodes: removeNodes(detached.nodes, removed) }, {
        kind: 'node.insert', node: current, descendants: removed.slice(1), parent: parentRef(parent), index,
      })
    }
    case 'page.insert': {
      if (schema.pages.some(page => page.id === op.page.id)) return Err({ code: 'id_conflict', path: ['pages', op.page.id] })
      if (op.index > schema.pages.length) return Err({ code: 'invalid_index', path: ['index'] })
      const nodes = addNodes(schema.nodes, op.nodes ?? [], registry)
      if (!nodes.success) return nodes
      return applied({ ...schema, pages: schema.pages.toSpliced(op.index, 0, op.page), nodes: nodes.data },
        { kind: 'page.delete', pageId: op.page.id })
    }
    case 'page.move':
    case 'page.delete': {
      const index = schema.pages.findIndex(page => page.id === op.pageId)
      const page = schema.pages[index]
      if (!page) return Err({ code: 'target_deleted', path: ['pages', op.pageId] })
      const pages = schema.pages.toSpliced(index, 1)
      if (op.kind === 'page.move') {
        if (op.index > pages.length) return Err({ code: 'invalid_index', path: ['index'] })
        if (op.index === index) return applied(schema)
        return applied({ ...schema, pages: pages.toSpliced(op.index, 0, page) }, { ...op, index })
      }
      const nodes = collectNodes(schema.nodes, page.children)
      return applied({ ...schema, pages, nodes: removeNodes(schema.nodes, nodes) }, { kind: 'page.insert', index, page, nodes })
    }
    case 'variable.upsert':
    case 'variable.delete': {
      const name = op.kind === 'variable.upsert' ? op.variable.name : op.name
      const index = schema.variables.findIndex(variable => variable.name === name)
      const current = schema.variables[index]
      if (op.kind === 'variable.delete') {
        if (!current) return Err({ code: 'target_deleted', path: ['variables', name] })
        return applied({ ...schema, variables: schema.variables.toSpliced(index, 1) }, { kind: 'variable.upsert', variable: current, index })
      }
      const position = op.index ?? (current ? index : schema.variables.length)
      if (position > schema.variables.length || (current && index !== position)) return Err({ code: 'invalid_index', path: ['index'] })
      const variables = schema.variables.toSpliced(position, current ? 1 : 0, op.variable)
      return applied({ ...schema, variables }, current ? { kind: 'variable.upsert', variable: current, index }
        : { kind: 'variable.delete', name })
    }
  }
}

export function apply(schema: FormSchema, operation: unknown, registry: NodeRegistry = () => undefined): ApplyResult {
  let op: Op
  try {
    const parsed = opSchema.safeParse(operation)
    if (!parsed.success) return Err({ code: 'invalid_op', path: parsed.error.issues[0]?.path.map(key => typeof key === 'number' ? key : String(key)) ?? [] })
    op = parsed.data
  } catch {
    return Err({ code: 'invalid_op' })
  }
  try {
    return run(schema, op, registry)
  } catch {
    return Err({ code: 'invalid_value' })
  }
}
