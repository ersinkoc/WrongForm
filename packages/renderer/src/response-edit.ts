import type { ExprRecord } from '@wrongform/engine'
import type { FormSchema, NodeId } from '@wrongform/schema'

const attachmentTypes = new Set(['core-fields/file', 'core-fields/image', 'core-fields/signature', 'core-fields/drawing'])

export function responseEditorSchema(schema: FormSchema, lockedKeys: readonly string[], editable?: ReadonlySet<string>): FormSchema {
  const locked = new Set(lockedKeys)
  const excluded = new Set<NodeId>()
  if (editable) {
    function mark(ids: readonly NodeId[], allowed?: boolean) {
      for (const id of ids) {
        const node = schema.nodes[id]
        if (!node) continue
        const canEdit = allowed ?? ('key' in node ? editable?.has(node.key) : undefined)
        if (canEdit === false) excluded.add(id)
        if (node.kind === 'section' || node.kind === 'repeat') mark(node.children, canEdit)
      }
    }
    mark(schema.pages.flatMap(page => page.children))
  }
  const nodes = Object.fromEntries(Object.entries(schema.nodes).map(([id, node]) => {
    const readonly = 'key' in node && (locked.has(node.key) || attachmentTypes.has(node.type) || excluded.has(node.id))
    return [id, readonly ? { ...node, logic: { ...node.logic, readonly: true } } : node]
  }))
  return { ...schema, nodes }
}

export function changedResponseValues(original: ExprRecord, current: ExprRecord): ExprRecord {
  return Object.fromEntries([...new Set([...Object.keys(original), ...Object.keys(current)])].flatMap(key => {
    const value = current[key] ?? null
    return JSON.stringify(original[key] ?? null) === JSON.stringify(value) ? [] : [[key, value] as const]
  }))
}
