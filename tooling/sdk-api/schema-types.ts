function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function sortedEntries<T>(record: Readonly<Record<string, T>>): [string, T][] {
  return Object.entries(record).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
}

export function property(name: string, type: string, optional = false): string {
  return `${JSON.stringify(name)}${optional ? '?' : ''}: ${type};`
}

export function typeBlock(fields: readonly string[]): string {
  if (fields.length === 0) return '{ [key: string]: never }'
  return `{\n${fields.map(field => `  ${field.replaceAll('\n', '\n  ')}`).join('\n')}\n}`
}

function combine(types: readonly string[], operator: '|' | '&'): string {
  const unique = [...new Set(types)]
  if (unique.length > 1) return `(${unique.join(` ${operator} `)})`
  return unique[0] ?? (operator === '|' ? 'never' : 'unknown')
}

function literalType(value: unknown): string {
  if (isRecord(value)) return typeBlock(sortedEntries(value).map(([key, item]) => property(key, literalType(item))))
  if (Array.isArray(value)) return `[${value.map(literalType).join(', ')}]`
  return JSON.stringify(value) ?? 'unknown'
}

interface SchemaLocation {
  readonly value: unknown
  readonly path: readonly string[]
  readonly resource: readonly string[]
}

export function schemaTypeRenderer(document: unknown) {
  const aliases = new Map<string, { readonly name: string; readonly location: SchemaLocation }>()

  function resolveReference(reference: string, resource: readonly string[]): SchemaLocation {
    if (reference !== '#' && !reference.startsWith('#/')) throw new TypeError(`Unsupported schema reference ${reference}`)
    const segments = reference === '#' ? [] : decodeURIComponent(reference.slice(2)).split('/')
      .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
    const path = [...resource, ...segments]
    let value = document
    let scope: readonly string[] = []
    for (const [index, segment] of path.entries()) {
      if (!isRecord(value) && !Array.isArray(value)) throw new TypeError(`Unresolved schema reference ${reference}`)
      value = Object.getOwnPropertyDescriptor(value, segment)?.value as unknown
      if (isRecord(value) && typeof value.$id === 'string') scope = path.slice(0, index + 1)
    }
    if (path.length === 0 || (!isRecord(value) && typeof value !== 'boolean')) {
      throw new TypeError(`Unresolved schema reference ${reference}`)
    }
    return { value, path, resource: scope }
  }

  function referenceType(reference: string, resource: readonly string[]): string {
    const location = resolveReference(reference, resource)
    const key = JSON.stringify(location.path)
    const existing = aliases.get(key)
    if (existing) return existing.name
    const name = `Schema${aliases.size + 1}`
    aliases.set(key, { name, location })
    return name
  }

  function kindType(kind: string, schema: Record<string, unknown>, path: readonly string[], resource: readonly string[]): string {
    if (kind === 'array') {
      const itemType = render(schema.items, [...path, 'items'], resource)
      if (!Array.isArray(schema.prefixItems)) return `Array<${itemType}>`
      const minimum = typeof schema.minItems === 'number' ? schema.minItems : 0
      const items = schema.prefixItems.map((item, index) => {
        const type = render(item, [...path, 'prefixItems', String(index)], resource)
        return index >= minimum ? `(${type})?` : type
      })
      if (schema.items !== false && (typeof schema.maxItems !== 'number' || schema.maxItems > items.length)) {
        items.push(`...Array<${itemType}>`)
      }
      return `[${items.join(', ')}]`
    }
    if (kind === 'object') {
      const required = new Set(Array.isArray(schema.required) ? schema.required : [])
      const fields = isRecord(schema.properties) ? sortedEntries(schema.properties).map(([key, value]) =>
        property(key, render(value, [...path, 'properties', key], resource), !required.has(key))) : []
      if (schema.additionalProperties !== false) {
        const indexType = fields.length === 0
          ? render(schema.additionalProperties, [...path, 'additionalProperties'], resource)
          : 'unknown'
        fields.push(`[key: string]: ${indexType};`)
      }
      return typeBlock(fields)
    }
    if (kind === 'integer') return 'number'
    if (kind === 'string' && schema.format === 'binary') return 'Blob'
    return ['string', 'number', 'boolean', 'null'].includes(kind) ? kind : 'unknown'
  }

  function render(value: unknown, path: readonly string[], inherited: readonly string[] = []): string {
    if (value === true || value === undefined) return 'unknown'
    if (value === false) return 'never'
    if (!isRecord(value)) throw new TypeError(`Invalid schema at ${JSON.stringify(path)}`)
    const resource = typeof value.$id === 'string' ? path : inherited
    const types: string[] = []
    if (typeof value.$ref === 'string') types.push(referenceType(value.$ref, resource))
    if (Object.hasOwn(value, 'const')) {
      types.push(literalType(value.const))
    } else if (Array.isArray(value.enum)) {
      types.push(combine(value.enum.map(literalType), '|'))
    } else if (Array.isArray(value.type)) {
      types.push(combine(value.type.map((kind: unknown) => typeof kind === 'string' ? kindType(kind, value, path, resource) : 'unknown'), '|'))
    } else {
      const kind = typeof value.type === 'string' ? value.type : undefined
      if (kind) types.push(kindType(kind, value, path, resource))
    }
    for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
      const branches = value[key]
      if (Array.isArray(branches)) {
        types.push(combine(branches.map((branch, index) => render(branch, [...path, key, String(index)], resource)), key === 'allOf' ? '&' : '|'))
      }
    }
    return combine(types, '&')
  }

  function declarations(): string[] {
    const types: string[] = []
    for (const { name, location } of aliases.values()) {
      types.push(`type ${name} = ${render(location.value, location.path, location.resource)};`)
    }
    return types
  }

  return { render, declarations }
}
