import { analyzeForm } from '@wrongform/engine'
import type { EngineRegistry } from '@wrongform/engine'
import { dataKeySchema } from '@wrongform/schema'
import type { FormSchema, Node, NodeId, Text } from '@wrongform/schema'
import type { FormPath, NodePath, Op, PagePath } from '../ops/types.js'
import { rewriteExpression, rewriteNode, rewriteText } from './clipboard-expressions.js'

export type FieldKeyError = 'invalid' | 'duplicate' | 'conflict' | 'references'
type Confirmation = FormSchema['submit']['confirmation']
type Rewrite = (source: string) => string

function nodeScopes(schema: FormSchema): ReadonlyMap<NodeId, readonly NodeId[]> {
  const scopes = new Map<NodeId, readonly NodeId[]>()
  const pending = schema.pages.flatMap(page => page.children.map(id => ({ id, repeats: [] as readonly NodeId[] })))
  for (const { id, repeats } of pending) {
    const node = schema.nodes[id]
    if (!node || scopes.has(id)) continue
    scopes.set(id, repeats)
    if (node.kind === 'section' || node.kind === 'repeat') {
      const nested = node.kind === 'repeat' ? [id, ...repeats] : repeats
      pending.push(...node.children.map(id => ({ id, repeats: nested })))
    }
  }
  return scopes
}

function changed(before: unknown, after: unknown): boolean {
  return JSON.stringify(before) !== JSON.stringify(after)
}

function diagnostics(schema: FormSchema, registry: EngineRegistry): readonly string[] {
  const result = analyzeForm(schema, registry)
  return (result.success ? result.data.diagnostics : result.error).filter(issue => issue.severity === 'error')
    .map(({ code, path, message }) => JSON.stringify([code, path, message]))
}

function nodeWrites(original: Node, updated: Node): Op[] {
  const ops: Op[] = []
  function write(path: NodePath, before: unknown, value: unknown) {
    if (changed(before, value)) ops.push({ kind: 'node.set', nodeId: original.id, path, value })
  }
  for (const key of ['label', 'description', 'help', 'logic', 'print', 'props'] as const) {
    write([key], original[key], updated[key])
  }
  if (original.kind === 'field' && updated.kind === 'field') {
    write(['placeholder'], original.placeholder, updated.placeholder)
    write(['validations'], original.validations, updated.validations)
  }
  return ops
}

function rootExpressions(schema: FormSchema, rewrite: Rewrite) {
  const text = (value: Text) => rewriteText(value, rewrite)
  const pages = schema.pages.map(page => ({
    ...page, ...(page.visible !== undefined && { visible: rewrite(page.visible) }),
    ...(page.title && { title: text(page.title) }), ...(page.description && { description: text(page.description) }),
    ...(page.next && { next: page.next.map(rule => ({ ...rule, when: rewrite(rule.when) })) }),
  }))
  const variables = schema.variables.map(variable => ({ ...variable, value: rewrite(variable.value) }))
  const confirmation = (value: Confirmation): Confirmation => value.kind === 'redirect'
    ? { ...value, url: rewrite(value.url) }
    : { ...value, title: text(value.title), body: text(value.body) }
  const submit = {
    ...schema.submit, confirmation: confirmation(schema.submit.confirmation),
    ...(schema.submit.buttonLabel && { buttonLabel: text(schema.submit.buttonLabel) }),
    ...(schema.submit.rules && { rules: schema.submit.rules.map(rule => ({ when: rewrite(rule.when), confirmation: confirmation(rule.confirmation) })) }),
  }
  const print = { ...schema.print, ...(schema.print.header && { header: text(schema.print.header) }),
    ...(schema.print.footer && { footer: text(schema.print.footer) }) }
  const settings = { ...schema.settings, statuses: schema.settings.statuses.map(status => ({ ...status, label: text(status.label) })),
    limits: { ...schema.settings.limits, ...(schema.settings.limits.closedMessage && { closedMessage: text(schema.settings.limits.closedMessage) }) },
  }
  return { pages, variables, submit, print, settings }
}

export function planFieldKey(
  schema: FormSchema, target: NodeId, original: string, value: string, registry: EngineRegistry,
): { readonly ops: readonly Op[] } | { readonly error: FieldKeyError } {
  const node = schema.nodes[target]
  if (!node || !('key' in node) || node.key !== original) return { error: 'conflict' }
  const parsed = dataKeySchema.safeParse(value.trim())
  if (!parsed.success) return { error: 'invalid' }
  const key = parsed.data
  if (key === original) return { ops: [] }
  const scopes = nodeScopes(schema)
  const owner = scopes.get(target)?.[0]
  if (Object.values(schema.nodes).some(item => item.id !== target && 'key' in item && item.key === key
    && scopes.get(item.id)?.[0] === owner)) return { error: 'duplicate' }
  const bind = (repeats: readonly NodeId[]): Rewrite => source => rewriteExpression(source, ({ context, name }) => {
    if (name !== original) return
    if ((!context && owner === undefined) || (owner !== undefined
      && (context === 'item' && repeats[0] === owner || context === 'parent' && repeats[1] === owner))) {
      return context ? { context, name: key } : { name: key }
    }
  })
  const ops: Op[] = [{ kind: 'node.set', nodeId: target, path: ['key'], value: key }]
  const nodes = { ...schema.nodes }
  for (const [id, repeats] of scopes) {
    const current = schema.nodes[id]
    if (!current) continue
    const entry = registry.fields.get(current.type)
    const rowScope = current.kind === 'repeat' ? [id, ...repeats] : repeats
    const updated = rewriteNode(current, bind(repeats), bind(rowScope), entry?.textTemplates ?? [], Object.keys(entry?.expressions ?? {}))
    nodes[id] = id === target && 'key' in updated ? { ...updated, key } : updated
    ops.push(...nodeWrites(current, updated))
  }
  const next = { ...schema, nodes, ...(owner === undefined && rootExpressions(schema, bind([]))) }
  const prior = new Set(diagnostics(schema, registry))
  if (diagnostics(next, registry).some(issue => !prior.has(issue))) return { error: 'references' }
  if (owner === undefined) {
    const pageFields = ['title', 'description', 'visible', 'next'] as const
    for (const [index, original] of schema.pages.entries()) {
      const page = next.pages[index]!
      for (const field of pageFields) if (changed(original[field], page[field])) {
        const path: PagePath = [field]
        ops.push({ kind: 'page.set', pageId: page.id, path, value: page[field] })
      }
    }
    for (const [index, variable] of next.variables.entries()) {
      if (variable.value !== schema.variables[index]?.value) ops.push({ kind: 'variable.upsert', variable })
    }
    function write(path: FormPath, before: unknown, value: unknown) {
      if (changed(before, value)) ops.push({ kind: 'form.set', path, value })
    }
    for (const field of ['header', 'footer'] as const) write(['print', field], schema.print[field], next.print[field])
    for (const field of ['confirmation', 'rules', 'buttonLabel'] as const) write(['submit', field], schema.submit[field], next.submit[field])
    for (const field of ['statuses', 'limits'] as const) write(['settings', field], schema.settings[field], next.settings[field])
  }
  return { ops }
}
