import type { EngineRegistry, ExprFunctionSignature, ExprType } from '@wrongform/engine'
import type { FormSchema, NodeId, Text } from '@wrongform/schema'
import { nodesInScope } from './scope.js'

export type RuleReference =
  | { readonly kind: 'field'; readonly name: string; readonly nodeId: NodeId; readonly label?: Text }
  | { readonly kind: 'function'; readonly name: string; readonly signature: string; readonly takesArguments: boolean }
  | { readonly kind: 'context'; readonly name: string }

const commonContexts = [
  '$form.id', '$form.title', '$form.locale', '$form.version', '$link.params',
  '$link.device.browser', '$link.device.os', '$link.device.type',
  '$now', '$today', '$session.verified.email', '$session.verified.phone',
]

function typeName(type: ExprType): string {
  if (typeof type === 'string') return type
  if (type.kind === 'list') return `list<${typeName(type.item)}>`
  if (type.kind === 'union') return type.types.map(typeName).join(' | ')
  return type.kind
}

function describe({ params, returns, variadic }: ExprFunctionSignature): string {
  const args = params.map(({ type, optional }, index) =>
    `${variadic && index === params.length - 1 ? '…' : ''}${typeName(type)}${optional ? '?' : ''}`).join(', ')
  return `(${args}) → ${typeof returns === 'function' ? 'unknown' : typeName(returns)}`
}

export function ruleReferences(schema: FormSchema, target: NodeId | undefined, registry: EngineRegistry): readonly RuleReference[] {
  const scope = [...nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))]
  if (target !== undefined && !scope.some(node => node.id === target && (node.kind === 'field' || node.kind === 'repeat'))) return []
  const fields: RuleReference[] = scope.flatMap(node => {
    if (node.id === target || node.kind !== 'field' && node.kind !== 'repeat') return []
    const definition = registry.fields.get(node.type)
    if (!definition || definition.version !== undefined && definition.version !== node.typeVersion) return []
    return [{ kind: 'field', name: node.key, nodeId: node.id, ...(node.label !== undefined && { label: node.label }) }]
  })
  const functions: RuleReference[] = [...registry.functions.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, fn]) => {
    const signature = 'signature' in fn ? fn.signature : fn
    return { kind: 'function', name, signature: describe(signature), takesArguments: signature.params.length > 0 }
  })
  const contexts: RuleReference[] = [...commonContexts, ...schema.variables.map(variable => `$var.${variable.name}`)]
    .map(name => ({ kind: 'context', name }))
  return [...fields, ...functions, ...contexts]
}
