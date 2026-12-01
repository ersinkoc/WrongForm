import type { v } from '@oxog/vld'
import { checkStructural } from '@wrongform/schema'
import type { FormSchema, Node } from '@wrongform/schema'
import type { NodeRegistry, OpError } from './types.js'

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === null || prototype === Object.prototype
}

export function accepts<T>(schema: Pick<v.Schema<T, unknown, unknown>, 'safeParse'>, value: unknown): value is T {
  return schema.safeParse(value).success
}

function valueAt(value: unknown, path: readonly string[]): unknown {
  for (const key of path) {
    if (!isRecord(value) || !Object.hasOwn(value, key)) return undefined
    value = value[key]
  }
  return value
}

// Some object schemas strip unrecognized keys. Such keys cannot be introduced by an edit.
function includesShape(input: unknown, output: unknown): boolean {
  if (isRecord(input)) return isRecord(output) && Object.keys(input).every(key =>
    Object.hasOwn(output, key) && includesShape(input[key], output[key]))
  if (Array.isArray(input)) return Array.isArray(output) && input.length === output.length &&
    input.every((item, index) => includesShape(item, output[index]))
  return output !== undefined
}

export function validateProps(node: Node, registry: NodeRegistry, required: boolean, writtenPath?: readonly string[]): OpError | undefined {
  const definition = registry(node.type, node.typeVersion)
  if (!definition) return required ? { code: 'unknown_type', path: ['nodes', node.id, 'type'] } : undefined
  const invalid = { code: 'invalid_value', path: ['nodes', node.id, 'props', ...writtenPath ?? []] } as const
  if (definition.kind !== node.kind) return invalid
  const parsed = definition.propsSchema.safeParse(node.props)
  if (!parsed.success) return invalid
  if (writtenPath && !includesShape(valueAt(node.props, writtenPath), valueAt(parsed.data, writtenPath))) return invalid
  return undefined
}

export function structureError(schema: FormSchema): OpError | undefined {
  const issues = checkStructural(schema).filter(issue => issue.severity === 'error')
  return issues.length > 0 ? { code: 'invalid_structure', issues } : undefined
}
