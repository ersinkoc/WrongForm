import { parseExpression, printExpression, standardFunctions } from '@wrongform/engine'
import type { Expression } from '@wrongform/engine'
import { parseInterpolation, textSchema } from '@wrongform/schema'
import type { Node, Text } from '@wrongform/schema'
import { isRecord } from '../ops/validate.js'

type Context = 'item' | 'parent' | 'var'
interface Reference { readonly context?: Context; readonly name: string }
export type Rebind = (reference: Reference, listItem: boolean) => Reference | undefined
type Rewrite = (source: string) => string

const scopedArguments = new Map(standardFunctions.map(fn => [fn.name, fn.signature.itemArgs]))

export function rewriteExpression(source: string, rebind: Rebind): string {
  const parsed = parseExpression(source)
  if (!parsed.success) return source
  let changed = false
  function replace(expression: Expression, reference: Reference, listItem: boolean): Expression {
    const binding = rebind(reference, listItem)
    if (!binding || (reference.name === binding.name && reference.context === binding.context)) return expression
    changed = true
    return binding.context ? { kind: 'member', object: { kind: 'contextRef', name: binding.context }, property: binding.name }
      : { kind: 'ref', name: binding.name }
  }
  function visit(expression: Expression, listItem: boolean): Expression {
    const next = (child: Expression) => visit(child, listItem)
    switch (expression.kind) {
      case 'ref': return replace(expression, { name: expression.name }, listItem)
      case 'contextRef':
      case 'literal': return expression
      case 'list': return { ...expression, items: expression.items.map(next) }
      case 'call': {
        const scopes = scopedArguments.get(expression.name)
        return { ...expression, args: expression.args.map((arg, index) => visit(arg, listItem || scopes?.[index] !== undefined)) }
      }
      case 'member':
      case 'index': {
        const { object } = expression
        const context = object.kind === 'contextRef' ? object.name : undefined
        const name = expression.kind === 'member' ? expression.property
          : expression.index.kind === 'literal' && typeof expression.index.value === 'string' ? expression.index.value : undefined
        if (name !== undefined && (context === 'parent' || context === 'var' || (context === 'item' && !listItem))) {
          return replace(expression, { context, name }, listItem)
        }
        return expression.kind === 'member' ? { ...expression, object: next(object) }
          : { ...expression, object: next(object), index: next(expression.index) }
      }
      case 'unary': return { ...expression, operand: next(expression.operand) }
      case 'binary':
      case 'logical': return { ...expression, left: next(expression.left), right: next(expression.right) }
      case 'ternary': return { ...expression, condition: next(expression.condition), consequent: next(expression.consequent),
        alternate: next(expression.alternate) }
    }
  }
  const updated = visit(parsed.data, false)
  return changed ? printExpression(updated) : source
}

export function rewriteText(text: Text, rewrite: Rewrite): Text {
  return Object.fromEntries(Object.entries(text).map(([locale, source]) => {
    let updated = ''
    let cursor = 0
    for (const part of parseInterpolation(source)) {
      if (part.kind === 'text') {
        updated += part.value
        cursor += part.value.length
        continue
      }
      const start = source.indexOf(part.source, cursor + 2)
      const end = start + part.source.length
      const close = source.indexOf('}}', end) + 2
      updated += source.slice(cursor, start) + rewrite(part.source) + source.slice(end, close)
      cursor = close
    }
    return [locale, updated]
  }))
}

function rewriteSource(source: unknown, rewrite: Rewrite): unknown {
  if (!isRecord(source)) return source
  if (source.kind === 'dataset' && typeof source.filter === 'string') return { ...source, filter: rewrite(source.filter) }
  if (source.kind !== 'dataSource' || !isRecord(source.params)) return source
  return { ...source, params: Object.fromEntries(Object.entries(source.params)
    .map(([key, value]) => [key, typeof value === 'string' ? rewrite(value) : value])) }
}

// `rows.*.visible` names one member of every item in a list property.
function rewriteProps(props: Node['props'], pattern: string, rewrite: Rewrite): Node['props'] {
  const [key = '', member] = pattern.split('.*.')
  const value = props[key]
  const edit = (source: unknown) => typeof source === 'string' ? rewrite(source) : source
  if (member === undefined) return typeof value === 'string' ? { ...props, [key]: rewrite(value) } : props
  if (!Array.isArray(value)) return props
  return { ...props, [key]: value.map((item: unknown) => isRecord(item) && Object.hasOwn(item, member) ? { ...item, [member]: edit(item[member]) } : item) }
}

export function rewriteNode(node: Node, rewrite: Rewrite, rewriteRepeatText: Rewrite, textTemplates: readonly string[],
  expressionProps: readonly string[] = []): Node {
  const next = { ...node, props: { ...node.props } }
  for (const pattern of expressionProps) next.props = { ...rewriteProps(next.props, pattern, rewrite) }
  for (const key of ['label', 'description', 'help'] as const) {
    const text = node[key]
    if (text) next[key] = rewriteText(text, rewrite)
  }
  if (node.print) next.print = { ...node.print,
    ...(typeof node.print.hidden === 'string' && { hidden: rewrite(node.print.hidden) }),
    ...(node.print.label && { label: rewriteText(node.print.label, rewrite) }) }
  if (node.logic) {
    const logic = { ...node.logic }
    for (const key of ['visible', 'enabled', 'required', 'readonly', 'value', 'default'] as const) {
      const source = logic[key]
      if (typeof source === 'string') logic[key] = rewrite(source)
    }
    next.logic = logic
  }
  if (next.kind === 'repeat') {
    if (typeof next.props.count === 'string') next.props.count = rewrite(next.props.count)
    const caption = textSchema.safeParse(next.props.itemLabel)
    if (caption.success) next.props.itemLabel = rewriteText(caption.data, rewriteRepeatText)
  }
  const templates = next.kind === 'repeat' ? [...textTemplates, 'addLabel'] : textTemplates
  for (const key of templates) {
    if (!Object.hasOwn(next.props, key)) continue
    const text = textSchema.safeParse(next.props[key])
    if (text.success) next.props[key] = rewriteText(text.data, rewrite)
  }
  if (next.kind === 'field') {
    if (typeof next.props.optionsFilter === 'string') next.props.optionsFilter = rewrite(next.props.optionsFilter)
    if (Object.hasOwn(next.props, 'optionsSource')) next.props.optionsSource = rewriteSource(next.props.optionsSource, rewrite)
    if (next.placeholder) next.placeholder = rewriteText(next.placeholder, rewrite)
    if (next.validations) next.validations = next.validations.map(validation => ({
      ...validation,
      ...(validation.when !== undefined && { when: rewrite(validation.when) }),
      ...(validation.message && { message: rewriteText(validation.message, rewrite) }),
      ...(validation.params && { params: Object.fromEntries(Object.entries(validation.params).map(([key, value]) => [key,
        isRecord(value) && typeof value.$expr === 'string' ? { ...value, $expr: rewrite(value.$expr) } : value])) }),
    }))
  }
  return next
}
