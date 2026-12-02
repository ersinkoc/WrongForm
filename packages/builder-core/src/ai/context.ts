import { resolveText } from '@wrongform/schema'
import type { FormSchema, Node, NodeId, PageId, Text } from '@wrongform/schema'
import { formLogicGraph } from '../client/logic-graph.js'
import { collectNodes } from '../ops/apply.js'

interface FormFocus {
  readonly selection: readonly NodeId[]
  readonly registry: Parameters<typeof formLogicGraph>[1]
}

interface DescribeFormOptions {
  readonly title?: string
  readonly focus?: FormFocus
}

function children(node: Node): readonly NodeId[] {
  return node.kind === 'section' || node.kind === 'repeat' ? node.children : []
}

function detailedNodes(schema: FormSchema, focus: FormFocus): ReadonlySet<string> {
  const parents = new Map<string, NodeId | PageId>()
  for (const page of schema.pages) for (const id of page.children) parents.set(id, page.id)
  for (const node of Object.values(schema.nodes)) {
    for (const id of children(node)) parents.set(id, node.id)
  }
  const sources = new Map<string, string[]>()
  for (const edge of formLogicGraph(schema, focus.registry).edges) {
    if (edge.kind !== 'dependency') continue
    const list = sources.get(edge.to) ?? []
    list.push(edge.from)
    sources.set(edge.to, list)
  }
  const detail = new Set<string>()
  const pending: string[] = collectNodes(schema.nodes, focus.selection).map(node => node.id)
  while (pending.length > 0) {
    const id = pending.pop()
    if (id === undefined || detail.has(id)) continue
    detail.add(id)
    const parent = parents.get(id)
    if (parent) pending.push(parent)
    for (const source of sources.get(id) ?? []) pending.push(source)
  }
  return detail
}

function property(name: string, value: unknown): string {
  return value === undefined ? '' : ` ${name}=${JSON.stringify(value)}`
}

function nodeDetails(node: Node, localize: (value: Text) => string): string {
  const label = (name: string, value: Text | undefined) => property(name, value && localize(value))
  return ` kind=${node.kind} version=${node.typeVersion}`
    + ('key' in node ? ` key=${node.key}` : '')
    + label('description', node.description) + label('help', node.help)
    + ('placeholder' in node ? label('placeholder', node.placeholder) : '')
    + property('props', Object.keys(node.props).length > 0 ? node.props : undefined)
    + property('layout', node.layout.span !== 12 || node.layout.start !== undefined || node.layout.newRow ? node.layout : undefined)
    + property('logic', node.logic)
    + property('validations', node.kind === 'field' ? node.validations : undefined)
    + property('sensitive', node.kind === 'field' && node.sensitive ? true : undefined)
    + property('print', node.print)
}

export function describeForm(schema: FormSchema, locale: string, { title, focus }: DescribeFormOptions = {}): string {
  const { defaultLocale, locales, mode } = schema.settings
  const localize = (value: Text) => resolveText(value, locale, defaultLocale)
  const detail = focus?.selection.length ? detailedNodes(schema, focus) : undefined
  const lines = [`form${title === undefined ? '' : ' ' + JSON.stringify(title)} locales=[${locales.join(',')}] default=${defaultLocale} mode=${mode}`]
  if (focus?.selection.length) lines.push(`selection=[${focus.selection.join(',')}]`)
  for (const page of schema.pages) {
    let line = `page ${page.id}`
    if (page.title) line += ' ' + JSON.stringify(localize(page.title))
    if (!detail || detail.has(page.id)) {
      line += property('description', page.description && localize(page.description))
        + property('visible', page.visible) + property('next', page.next)
    }
    lines.push(line)
    const pending = page.children.toReversed().map(id => ({ id, depth: 1 }))
    const visited = new Set<NodeId>()
    while (pending.length > 0) {
      const current = pending.pop()
      if (!current || visited.has(current.id)) continue
      visited.add(current.id)
      const node = schema.nodes[current.id]
      if (!node) continue
      let record = '  '.repeat(current.depth) + `${node.id} ${node.type}`
      record += property('label', node.label && localize(node.label))
      if (!detail || detail.has(node.id)) record += nodeDetails(node, localize)
      lines.push(record)
      for (const id of children(node).toReversed()) pending.push({ id, depth: current.depth + 1 })
    }
  }
  for (const { name, value } of schema.variables) {
    const id = `$var.${name}`
    lines.push(`variable ${id}` + (!detail || detail.has(id) ? property('value', value) : ''))
  }
  return lines.join('\n')
}
