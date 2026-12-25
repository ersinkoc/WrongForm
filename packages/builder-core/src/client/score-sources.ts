import type { EngineRegistry } from '@wrongform/engine'
import type { FormSchema, Node, NodeId, Text } from '@wrongform/schema'
import { inputRowsSchema } from './catalog-properties.js'
import { nodesInScope } from './scope.js'
import { ruleFields } from './visual-rule.js'

interface Item { readonly value: string; readonly label: Text }

/** A question that can add points, with the answers that the points depend on. */
export interface ScoreSource {
  readonly node: Extract<Node, { kind: 'field' }>
  readonly source: string
  readonly kind: 'options' | 'boolean' | 'number' | 'cells'
  readonly options?: readonly Item[]
  readonly rows?: readonly Item[]
}

export function scoreSources(schema: FormSchema, target: NodeId, registry: Pick<EngineRegistry, 'fields'>): readonly ScoreSource[] {
  const fields = new Map(ruleFields(schema, target, registry)?.map(field => [field.node.id, field]))
  if (!fields.size) return []
  return Array.from(nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))).flatMap((node): ScoreSource[] => {
    if (node.kind !== 'field' || node.id === target) return []
    if (node.type === 'core-fields/matrix') {
      const [rows, options] = [node.props.rows, node.props.columns].map(list => inputRowsSchema.safeParse(list).data)
      return rows?.length && options?.length ? [{ node, source: node.key, kind: 'cells', rows, options }] : []
    }
    if (node.type === 'core-fields/radio-comment' || node.type === 'core-fields/checkboxes-comment') {
      const options = inputRowsSchema.safeParse(node.props.choices).data
      return options?.length ? [{ node, source: `${node.key}.selected`, kind: 'options', options }] : []
    }
    const field = fields.get(node.id)
    if (field?.type === 'number' || field?.type === 'boolean') return [{ node, source: node.key, kind: field.type }]
    return field?.options ? [{ node, source: node.key, kind: 'options', options: field.options }] : []
  })
}
