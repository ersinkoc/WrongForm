import { v } from '@oxog/vld'
import type { FieldCheckIssue, FormSchema } from '@wrongform/plugin-sdk/client'

type Node = FormSchema['nodes'][keyof FormSchema['nodes']]
const items = v.array(v.object({ value: v.string(), visible: v.string().optional() }))
const propsShape = v.object({ rows: items, columns: items.default([]) })
// The accessor is matched ahead, so `$item.matrix["row"]` is read as both `item.matrix` and `matrix["row"]`.
const memberAccess = /([A-Za-z_]\w*)(?=(?:\.([A-Za-z_]\w*)|\[\s*(?:"([^"]*)"|'([^']*)')\s*\]))/gu
const textKeys = new Set(['label', 'description', 'help', 'placeholder', 'title', 'message'])

function readRows(source: unknown, key: string, rows: Set<string>): void {
  if (typeof source === 'string') {
    for (const [, name, member, double, single] of source.matchAll(memberAccess)) {
      const row = member ?? double ?? single
      if (name === key && row !== undefined) rows.add(row)
    }
  } else if (typeof source === 'object' && source !== null) {
    for (const [name, value] of Object.entries(source)) if (!textKeys.has(name)) readRows(value, key, rows)
  }
}

/** Warns when a required matrix can lose every choice and when another rule reads a row that can be hidden. */
export function checkMatrixRules(node: Node, schema: FormSchema): readonly FieldCheckIssue[] {
  const props = propsShape.safeParse(node.props).data
  if (node.kind !== 'field' || !props) return []
  const issues: FieldCheckIssue[] = []
  const required = node.logic?.required
  for (const list of ['rows', 'columns'] as const) {
    if (required !== undefined && required !== false && props[list].length && props[list].every(item => item.visible !== undefined)) issues.push({
      code: 'core-fields.matrix_required_hidden', severity: 'warning', path: ['nodes', node.id, 'props', list],
      message: `The required matrix ${node.key} cannot be answered while all of its ${list} are hidden.`,
    })
  }
  if (props.rows.some(row => row.visible !== undefined)) {
    const read = new Set<string>()
    readRows({ ...schema, nodes: Object.fromEntries(Object.entries(schema.nodes).filter(([id]) => id !== node.id)) }, node.key, read)
    for (const [index, { value, visible }] of props.rows.entries()) if (visible !== undefined && read.has(value)) issues.push({
      code: 'core-fields.matrix_hidden_row_read', severity: 'warning', path: ['nodes', node.id, 'props', 'rows', index, 'visible'],
      message: `Another rule reads the row ${value} of ${node.key}. It has no value while the row is hidden.`,
    })
  }
  return issues
}
