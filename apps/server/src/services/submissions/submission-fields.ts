import { nodesInScope } from '@wrongform/builder-core'
import type { FieldNode, FormSchema, NodeId } from '@wrongform/builder-core'
import type { ValuePath } from '@wrongform/engine'

interface ProjectedField {
  readonly node: FieldNode
  readonly path: ValuePath
  readonly value: unknown
}

function valueRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function* fieldsInScope(schema: FormSchema, ids: readonly NodeId[], values: Readonly<Record<string, unknown>>,
  parent: ValuePath): Iterable<ProjectedField> {
  for (const node of nodesInScope(schema.nodes, ids)) {
    if (!('key' in node) || !Object.hasOwn(values, node.key)) continue
    const path = [...parent, node.key]
    const value = values[node.key]
    if (node.kind === 'field') yield { node, path, value }
    if (node.kind !== 'repeat' || !Array.isArray(value)) continue
    const rows: readonly unknown[] = value
    for (const [index, item] of rows.entries()) {
      if (valueRecord(item)) yield* fieldsInScope(schema, node.children, item, [...path, index])
    }
  }
}

export function projectedFields(schema: FormSchema, values: Readonly<Record<string, unknown>>) {
  return fieldsInScope(schema, schema.pages.flatMap(page => page.children), values, [])
}
