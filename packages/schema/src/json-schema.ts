const schemaMaps = new Set(['$defs', 'properties', 'patternProperties', 'dependentSchemas'])
const schemaLists = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems'])
const nestedSchemas = new Set([
  'additionalProperties', 'contains', 'else', 'if', 'items', 'not', 'propertyNames', 'then',
  'unevaluatedItems', 'unevaluatedProperties',
])

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function pointerChild(pointer: string, segment: string): string {
  return `${pointer}/${encodeURIComponent(segment.replaceAll('~', '~0').replaceAll('/', '~1'))}`
}

function isVldJsonUnion(schema: Record<string, unknown>): boolean {
  if (!Array.isArray(schema.anyOf) || schema.anyOf.length !== 6) return false
  const types = new Set(schema.anyOf.map((branch: unknown) => isObject(branch) ? branch.type : undefined))
  if (!['string', 'number', 'boolean', 'null', 'array', 'object'].every(type => types.has(type))) return false
  return schema.anyOf.every((branch: unknown) => {
    if (!isObject(branch)) return false
    if (branch.type === 'array') return isObject(branch.items) && branch.items.$ref === '#'
    if (branch.type === 'object') return isObject(branch.additionalProperties) && branch.additionalProperties.$ref === '#'
    return true
  })
}

function normalizeTuple(schema: Record<string, unknown>): Record<string, unknown> {
  const { items, additionalItems, ...keywords } = schema
  return { ...keywords, prefixItems: items, items: additionalItems ?? true }
}

function rebaseReferences(input: unknown, pointer: string, root: string): unknown {
  if (!isObject(input) || typeof input.$id === 'string') return input
  const schema = Array.isArray(input.items) ? normalizeTuple(input) : input
  // Vld emits the same self references for a standalone or nested JSON value union.
  const referenceRoot = isVldJsonUnion(schema) ? pointer : root
  const result = { ...schema }
  if (typeof schema.$ref === 'string' && (schema.$ref === '#' || schema.$ref.startsWith('#/'))) {
    result.$ref = referenceRoot + schema.$ref.slice(1)
  }
  for (const [key, value] of Object.entries(schema)) {
    const childPointer = pointerChild(pointer, key)
    if (schemaMaps.has(key) && isObject(value)) {
      result[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [
        name, rebaseReferences(child, pointerChild(childPointer, name), referenceRoot),
      ]))
    } else if (schemaLists.has(key) && Array.isArray(value)) {
      result[key] = value.map((child, index) => rebaseReferences(child, pointerChild(childPointer, String(index)), referenceRoot))
    } else if (nestedSchemas.has(key)) {
      result[key] = rebaseReferences(value, childPointer, referenceRoot)
    }
  }
  return result
}

export function normalizeJsonSchema(schema: unknown, path: readonly string[] = []): unknown {
  const pointer = path.reduce(pointerChild, '#')
  return rebaseReferences(schema, pointer, pointer)
}
