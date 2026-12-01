import type { FormSchema, NodeId } from '@wrongform/schema'

export type SelectionMode = 'replace' | 'add' | 'toggle'

export function activeSelection(schema: FormSchema, ids: readonly NodeId[]): NodeId[] {
  return ids.filter(id => Object.hasOwn(schema.nodes, id))
}

export function changeSelection(
  schema: FormSchema, previous: readonly NodeId[], ids: readonly NodeId[], mode: SelectionMode,
): NodeId[] {
  const selected = new Set(mode === 'replace' ? [] : previous)
  for (const id of new Set(activeSelection(schema, ids))) {
    if (mode === 'toggle' && selected.has(id)) selected.delete(id)
    else selected.add(id)
  }
  return [...selected]
}
