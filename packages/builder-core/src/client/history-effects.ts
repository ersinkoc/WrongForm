import type { FormSchema, Node, Page } from '@wrongform/schema'
import { collectNodes, nodePosition } from '../ops/apply.js'
import { listChanges, listIds } from '../ops/positions.js'
import type { Op, ParentRef } from '../ops/types.js'

export interface Write {
  readonly entity: 'node' | 'page' | 'form' | 'variable' | 'snapshot'
  readonly id: string
  readonly path: readonly string[]
}

export interface HistoryStep {
  readonly opId: string
  readonly op: Op
  readonly writes: readonly Write[]
  readonly gap?: { readonly list: string; readonly id: string; readonly right: readonly string[] }
  blocked?: boolean
}

const node = (id: Node['id'], path: readonly string[] = []): Write => ({ entity: 'node', id, path })
const page = (id: Page['id'], path: readonly string[] = []): Write => ({ entity: 'page', id, path })
const variable = (id: string): Write => ({ entity: 'variable', id, path: [] })

function children(parent: ParentRef | undefined): Write[] {
  if (!parent) return []
  return ['node' in parent ? node(parent.node, ['$children']) : page(parent.page, ['$children'])]
}

export function operationWrites(schema: FormSchema, op: Op, includeParents: boolean): Write[] {
  switch (op.kind) {
    case 'node.set':
    case 'node.unset': return [node(op.nodeId, op.path)]
    case 'node.changeType': return [node(op.nodeId, ['props']), node(op.nodeId, ['$type'])]
    case 'node.move': return [node(op.nodeId, ['$position']), ...(includeParents
      ? [...children(nodePosition(schema, op.nodeId)?.parent), ...children(op.parent)] : [])]
    case 'node.insert': return [node(op.node.id), ...op.descendants.map(child => node(child.id)),
      ...(includeParents ? children(op.parent) : [])]
    case 'node.delete': return [...collectNodes(schema.nodes, [op.nodeId]).map(child => node(child.id)),
      ...(includeParents ? children(nodePosition(schema, op.nodeId)?.parent) : [])]
    case 'page.insert': return [page(op.page.id), ...(op.nodes ?? []).map(child => node(child.id))]
    case 'page.delete': return [page(op.pageId), ...collectNodes(schema.nodes,
      schema.pages.find(item => item.id === op.pageId)?.children ?? []).map(child => node(child.id))]
    case 'page.move': return [page(op.pageId, ['$position'])]
    case 'page.set':
    case 'page.unset': return [page(op.pageId, op.path)]
    case 'form.set':
    case 'form.unset': return [{ entity: 'form', id: '', path: op.path }]
    case 'form.restore': return [{ entity: 'snapshot', id: '', path: [] }]
    case 'form.locale.add': return [{ entity: 'form', id: '', path: ['settings', 'locales'] }]
    case 'variable.upsert': return [variable(op.variable.name)]
    case 'variable.delete': return [variable(op.name)]
  }
}

export function overlaps({ entity, id, path }: Write, other: Write): boolean {
  if (entity === 'snapshot' || other.entity === 'snapshot') return true
  return entity === other.entity && id === other.id && (path.length <= other.path.length
    ? path.every((key, index) => key === other.path[index])
    : other.path.every((key, index) => key === path[index]))
}

export function historyStep(before: FormSchema, after: FormSchema, opId: string, op: Op): HistoryStep {
  const place = listChanges(after, op, [op]).insert
  const gap = place && { list: place.list, id: place.id,
    right: listIds(before, place.list).filter(id => id !== place.id).slice(place.index),
  }
  return { opId, op, writes: operationWrites(after, op, false), ...(gap && { gap }) }
}

export function projectHistoryStep(schema: FormSchema, { op, gap, writes, blocked }: HistoryStep): Op | undefined {
  if (blocked) return undefined
  if (op.kind === 'node.delete' || op.kind === 'page.delete') {
    // A prior partial undo can leave additional children inside a previously inserted subtree.
    if (operationWrites(schema, op, false).some(write => !writes.some(original => overlaps(original, write)))) return undefined
  }
  if (gap && 'index' in op) {
    const siblings = listIds(schema, gap.list).filter(id => id !== gap.id)
    const right = gap.right.find(id => siblings.includes(id))
    return { ...op, index: right === undefined ? siblings.length : siblings.indexOf(right) }
  }
  if (op.kind === 'variable.upsert') return { kind: 'variable.upsert', variable: op.variable }
  return op
}
