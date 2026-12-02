import { analyzeForm } from '@wrongform/engine'
import type { AnalyzedExpression, FormCell } from '@wrongform/engine'
import type { FormSchema, NodeId, PageId } from '@wrongform/schema'

export type LogicGraphNode = { readonly kind: 'page'; readonly id: PageId }
  | { readonly kind: 'field'; readonly id: NodeId }
  | { readonly kind: 'variable'; readonly id: string }
  | { readonly kind: 'submit'; readonly id: '$submit' }

export type LogicGraphEdge = { readonly kind: 'dependency'; readonly from: string; readonly to: string; readonly cyclic: boolean;
  readonly expressions: readonly string[] }
  | { readonly kind: 'transition'; readonly from: PageId; readonly to: PageId | '$submit'; readonly order: number; readonly condition: string }

export interface LogicGraph {
  readonly nodes: readonly LogicGraphNode[]
  readonly edges: readonly LogicGraphEdge[]
  readonly diagnostics: number
}

function authored(cell: FormCell, schema: FormSchema): boolean {
  if (typeof cell.source === 'string') return true
  const [type, id, prop, key] = cell.path
  if (type !== 'nodes' || prop !== 'logic' || typeof id !== 'string' || typeof key !== 'string') return false
  const logic = schema.nodes[id as NodeId]?.logic
  return logic !== undefined && Object.hasOwn(logic, key)
}

export function formLogicGraph(schema: FormSchema, registry: Parameters<typeof analyzeForm>[1]): LogicGraph {
  const candidates = new Map<string, LogicGraphNode>()
  const active = new Set<string>()
  for (const page of schema.pages) {
    candidates.set(page.id, { kind: 'page', id: page.id })
    active.add(page.id)
  }
  for (const node of Object.values(schema.nodes)) candidates.set(node.id, { kind: 'field', id: node.id })
  for (const variable of schema.variables) {
    const id = `$var.${variable.name}`
    candidates.set(id, { kind: 'variable', id })
  }
  candidates.set('$submit', { kind: 'submit', id: '$submit' })

  const transitions: LogicGraphEdge[] = []
  for (const page of schema.pages) for (const [index, rule] of (page.next ?? []).entries()) {
    if (!candidates.has(rule.goto)) continue
    active.add(rule.goto)
    transitions.push({ kind: 'transition', from: page.id, to: rule.goto, order: index + 1, condition: rule.when })
  }

  const result = analyzeForm(schema, registry, { graph: true })
  const issues = result.success ? result.data.diagnostics : result.error
  const dependencies = new Map<string, { from: string; to: string; cyclic: boolean; expressions: Set<string> }>()
  function owner(cell: string) {
    if (cell.startsWith('$var.')) return candidates.has(cell) ? cell : undefined
    const id = cell.slice(0, cell.indexOf('.'))
    return candidates.has(id) ? id : undefined
  }
  function rootOf(path: AnalyzedExpression['path']) {
    const [context, key] = path
    if (context === 'nodes' && typeof key === 'string') return candidates.get(key)?.id
    if (context === 'pages' && typeof key === 'number') return schema.pages[key]?.id
  }
  function link(from: string, to: string, source?: string, cyclic = false) {
    if (from === to && !cyclic) return
    active.add(from)
    active.add(to)
    const key = `${from}:${to}`
    const existing = dependencies.get(key) ?? { from, to, cyclic: false, expressions: new Set<string>() }
    if (source !== undefined) existing.expressions.add(source)
    if (cyclic) existing.cyclic = true
    dependencies.set(key, existing)
  }
  function include(to: string, cell: AnalyzedExpression, refs: readonly string[]) {
    if (!to.startsWith('$var.') || refs.length) active.add(to)
    for (const reference of refs) {
      const from = owner(reference)
      if (from) link(from, to, String(cell.source))
    }
  }
  if (result.success) {
    const { cells, inline, references } = result.data
    for (const cell of cells.values()) {
      const to = owner(cell.id)
      if (to && authored(cell, schema)) include(to, cell, references?.get(cell.id) ?? [])
    }
    for (const cell of inline) {
      const to = rootOf(cell.path)
      if (to) include(to, cell, cell.dependencies)
    }
    for (const { cycle } of issues) {
      if (!cycle) continue
      const owners = cycle.flatMap(cell => owner(cell) ?? [])
      const self = new Set(owners).size === 1
      for (let index = 1; index < cycle.length; index++) {
        const source = cycle[index]
        const destination = cycle[index - 1]
        if (!source || !destination) continue
        const from = owner(source)
        const to = owner(destination)
        if (from && to && (from !== to || self)) {
          const expression = cells.get(destination)?.source
          link(from, to, typeof expression === 'string' ? expression : undefined, true)
        }
      }
    }
  }
  const nodes = [...candidates.values()].filter(node => active.has(node.id))
  const edges: LogicGraphEdge[] = [...dependencies.values()].map(({ expressions, ...edge }) => ({ kind: 'dependency', ...edge,
    expressions: [...expressions] }))
  return { nodes, edges: [...edges, ...transitions], diagnostics: issues.filter(issue => issue.severity === 'error').length }
}
