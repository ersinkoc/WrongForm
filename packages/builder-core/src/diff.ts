import type { FormSchema, FormSchemaDiff, Node, NodeId, PageId } from '@wrongform/schema'
import type { Op } from './ops/types.js'

type Path = (string | number)[]
type ContainerId = NodeId | PageId

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function unionKeys<T>(before: Iterable<T>, after: Iterable<T>): T[] {
  return [...new Set([...before, ...after])].sort()
}

function changedPaths(before: unknown, after: unknown, omit: readonly string[]): Path[] {
  const paths: Path[] = []
  const pending: { before: unknown; after: unknown; path: Path }[] = [{ before, after, path: [] }]
  while (pending.length) {
    const entry = pending.pop()
    if (!entry || Object.is(entry.before, entry.after)) continue
    const { before: a, after: b, path } = entry
    if (Array.isArray(a) && Array.isArray(b)) {
      for (let index = Math.max(a.length, b.length) - 1; index >= 0; index--) {
        pending.push({ before: a[index], after: b[index], path: [...path, index] })
      }
    } else if (isRecord(a) && isRecord(b)) {
      for (const key of unionKeys(Object.keys(a), Object.keys(b)).reverse()) {
        if (path.length === 0 && omit.includes(key)) continue
        pending.push({ before: Object.hasOwn(a, key) ? a[key] : undefined,
          after: Object.hasOwn(b, key) ? b[key] : undefined, path: [...path, key] })
      }
    } else paths.push(path)
  }
  return paths
}

function recordOrderChanges<T>(before: readonly T[], after: readonly T[], moved: Set<T>) {
  const beforeSet = new Set(before)
  const afterSet = new Set(after)
  const oldOrder = before.filter(id => afterSet.has(id))
  const newOrder = after.filter(id => beforeSet.has(id))
  newOrder.forEach((id, index) => {
    if (oldOrder[index] !== id) moved.add(id)
  })
}

function containers(schema: FormSchema): Map<ContainerId, NodeId[]> {
  const lists = new Map<ContainerId, NodeId[]>(schema.pages.map(page => [page.id, page.children]))
  for (const node of Object.values(schema.nodes)) {
    if ('children' in node) lists.set(node.id, node.children)
  }
  return lists
}

function parents(lists: Map<ContainerId, NodeId[]>): Map<NodeId, ContainerId> {
  const result = new Map<NodeId, ContainerId>()
  for (const [parent, children] of lists) {
    for (const child of children) result.set(child, parent)
  }
  return result
}

export function diff(before: FormSchema, after: FormSchema): FormSchemaDiff {
  const nodes: FormSchemaDiff['nodes'] = []
  const pages: FormSchemaDiff['pages'] = []
  const beforeLists = containers(before)
  const afterLists = containers(after)
  const beforeParents = parents(beforeLists)
  const afterParents = parents(afterLists)
  const movedNodes = new Set<NodeId>()
  for (const [parent, children] of beforeLists) {
    recordOrderChanges(children, afterLists.get(parent) ?? [], movedNodes)
  }
  const oldNodes = new Map(Object.values(before.nodes).map(node => [node.id, node]))
  const newNodes = new Map(Object.values(after.nodes).map(node => [node.id, node]))
  for (const id of unionKeys(oldNodes.keys(), newNodes.keys())) {
    const a = oldNodes.get(id)
    const b = newNodes.get(id)
    const node = b ?? a
    if (!node) continue
    const moved = Boolean(a && b && (beforeParents.get(id) !== afterParents.get(id) || movedNodes.has(id)))
    const paths = a && b ? changedPaths(a, b, ['id', 'children']) : []
    if (a && b && !moved && !paths.length) continue
    nodes.push({
      id, kind: !a ? 'added' : !b ? 'removed' : 'changed', moved, paths,
      ...(node.label !== undefined && { label: node.label }),
      ...('key' in node && { key: node.key }),
    })
  }

  const oldPages = new Map(before.pages.map((page, index) => [page.id, { page, position: index + 1 }]))
  const newPages = new Map(after.pages.map((page, index) => [page.id, { page, position: index + 1 }]))
  const movedPages = new Set<PageId>()
  recordOrderChanges([...oldPages.keys()], [...newPages.keys()], movedPages)
  for (const id of unionKeys(oldPages.keys(), newPages.keys())) {
    const a = oldPages.get(id)
    const b = newPages.get(id)
    const selected = b ?? a
    if (!selected) continue
    const moved = movedPages.has(id)
    const paths = a && b ? changedPaths(a.page, b.page, ['id', 'children']) : []
    if (a && b && !moved && !paths.length) continue
    pages.push({
      id, position: selected.position, kind: !a ? 'added' : !b ? 'removed' : 'changed', moved, paths,
      ...(selected.page.title !== undefined && { label: selected.page.title }),
    })
  }
  return { nodes, pages, settings: changedPaths(before, after, ['nodes', 'pages']) }
}

export function planFormRestore(before: FormSchema, after: FormSchema): Extract<Op, { kind: 'form.restore' }> | undefined {
  const nodes: Record<NodeId, Node | null> = {}
  for (const id of unionKeys(Object.keys(before.nodes) as NodeId[], Object.keys(after.nodes) as NodeId[])) {
    const previous = before.nodes[id]
    const next = after.nodes[id]
    if (changedPaths(previous, next, []).length) nodes[id] = next ?? null
  }
  const pages = changedPaths(before.pages, after.pages, []).length ? after.pages : undefined
  const { schemaVersion, settings, variables, print, submit, plugins } = after
  const form = { schemaVersion, settings, variables, print, submit, plugins }
  const rootChanged = changedPaths(before, after, ['nodes', 'pages']).length > 0
  if (!Object.keys(nodes).length && !pages && !rootChanged) return
  return { kind: 'form.restore', nodes, ...(pages && { pages }), ...(rootChanged && { form }) }
}
