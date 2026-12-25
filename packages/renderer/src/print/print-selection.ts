import type { NodeState } from '@wrongform/engine'
import type { PrintModel } from '@wrongform/plugin-sdk/client'
import { fileRefSchema } from '@wrongform/schema'
import type { DisplayNode, FieldNode, FileRef, Node, NodeId, PageId, RepeatNode, Text } from '@wrongform/schema'

export type PrintNode =
  | { kind: 'field'; node: FieldNode; value: unknown; options: NodeState['options']; expressionProps?: NodeState['expressionProps']; files: readonly FileRef[] }
  | { kind: 'display'; node: DisplayNode }
  | { kind: 'section'; node: Extract<Node, { kind: 'section' }>; children: PrintNode[] }
  | { kind: 'repeat'; node: RepeatNode; rows: { index: number; children: PrintNode[] }[] }

export interface PrintSelection {
  readonly pages: readonly { id: PageId; title: Text | undefined; nodes: readonly PrintNode[] }[]
  readonly attachments: readonly { type: string; ref: FileRef }[]
  readonly displays: ReadonlyMap<NodeId, DisplayNode>
  /** Items left out because their print condition could not be evaluated. */
  readonly failedConditions: readonly NodeId[]
}

function fileReferences(value: unknown): readonly FileRef[] {
  const refs: FileRef[] = []
  const items: readonly unknown[] = Array.isArray(value) ? value : [value]
  for (const item of items) {
    if (!item || typeof item !== 'object' || !('fileId' in item)) return []
    const ref = fileRefSchema.safeParse(item)
    if (!ref.success) return []
    refs.push(ref.data)
  }
  return refs
}

export function selectPrintContent(model: PrintModel, designOnly?: (node: FieldNode) => boolean): PrintSelection {
  const attachments: { type: string; ref: FileRef }[] = []
  const displays = new Map<NodeId, DisplayNode>()
  const failedConditions: NodeId[] = []
  const failedCells = new Set(model.state.diagnostics.map(({ cell }) => cell))
  function hiddenInPrint(node: Node, state: NodeState, suffix: string) {
    if (typeof node.print?.hidden !== 'string') return node.print?.hidden === true
    if (state.printHidden !== undefined && !failedCells.has(`${node.id}.printHidden${suffix}`)) return state.printHidden
    failedConditions.push(node.id)
    return true
  }
  function selectNodes(ids: readonly NodeId[], values: Readonly<Record<string, unknown>>, path: readonly (string | number)[]): PrintNode[] {
    const suffix = path.length ? `@${path.join('.')}` : ''
    return ids.flatMap<PrintNode>(id => {
      const node = model.schema.nodes[id]
      const state = model.state.nodes.get(id + suffix)
      if (!node || !state?.visible || !state.enabled || hiddenInPrint(node, state, suffix)) return []
      if (node.kind === 'display') {
        displays.set(id, node)
        return [{ kind: 'display', node }]
      }
      if (node.kind === 'section') return [{ kind: 'section', node, children: selectNodes(node.children, values, path) }]
      const value = node.kind === 'field' && node.logic?.value !== undefined
        ? state.value : Object.hasOwn(values, node.key) ? values[node.key] : undefined
      if (node.kind === 'repeat') {
        const rows = Array.isArray(value) ? value.flatMap((row: unknown, index) => {
          if (!row || typeof row !== 'object' || Array.isArray(row)) return []
          const children = selectNodes(node.children, Object.fromEntries(Object.entries(row)), [...path, node.key, index])
          return [{ index, children }]
        }) : []
        return [{ kind: 'repeat', node, rows }]
      }
      if (node.sensitive || designOnly?.(node)) return []
      const files = fileReferences(value)
      if (node.logic?.value === undefined) {
        for (const ref of files) attachments.push({ type: node.type, ref })
      }
      return [{ kind: 'field', node, value, options: state.options, expressionProps: state.expressionProps, files }]
    })
  }
  const pages = model.schema.pages.flatMap(({ id, title, children }) => {
    const state = model.state.pages.get(id)
    if (!state?.visible || (model.schema.settings.mode === 'wizard' && !state.visited)) return []
    return [{ id, title, nodes: selectNodes(children, model.values, []) }]
  })
  return { pages, attachments, displays, failedConditions }
}
