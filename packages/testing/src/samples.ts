import type { PluginConfigSchema } from '@wrongform/kernel'
import type { EventData } from '@wrongform/plugin-sdk'

export function asRecord(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Readonly<Record<string, unknown>>
    : undefined
}

function jsonExample(schema: unknown, depth = 0): unknown {
  const definition = asRecord(schema)
  if (!definition || depth > 8) return undefined
  if ('default' in definition) return definition.default
  if ('const' in definition) return definition.const
  if (Array.isArray(definition.examples) && definition.examples.length) return definition.examples[0]
  if (Array.isArray(definition.enum)) return definition.enum[0]
  const alternatives = definition.anyOf ?? definition.oneOf
  if (Array.isArray(alternatives)) {
    for (const entry of alternatives) {
      const sample = jsonExample(entry, depth + 1)
      if (sample !== undefined) return sample
    }
  }
  switch (definition.type) {
    case 'object': {
      const properties = asRecord(definition.properties) ?? {}
      const required: readonly unknown[] = Array.isArray(definition.required) ? definition.required : []
      return Object.fromEntries(required.flatMap(key => typeof key === 'string'
        ? [[key, jsonExample(properties[key], depth + 1)]] : []))
    }
    case 'array': {
      const count = typeof definition.minItems === 'number' ? definition.minItems : 1
      if (!Number.isSafeInteger(count) || count < 0 || count > 32) return undefined
      return Array.from({ length: count }, () => jsonExample(definition.items, depth + 1))
    }
    case 'string': {
      if (definition.format === 'date') return '2026-01-01'
      if (definition.format === 'date-time') return '2026-01-01T00:00:00Z'
      if (definition.format === 'email') return 'example@example.test'
      if (definition.format === 'uri') return 'https://example.test'
      const length = typeof definition.minLength === 'number' ? definition.minLength : 1
      return Number.isSafeInteger(length) && length >= 0 && length <= 256 ? 'a'.repeat(length) : undefined
    }
    case 'integer':
    case 'number':
      return typeof definition.minimum === 'number' ? definition.minimum
        : typeof definition.exclusiveMinimum === 'number' ? Math.floor(definition.exclusiveMinimum) + 1
          : typeof definition.maximum === 'number' ? Math.min(0, definition.maximum) : 0
    case 'boolean': return false
    case 'null': return null
    default: return undefined
  }
}

export function schemaSample(schema: PluginConfigSchema) {
  for (const candidate of [undefined, {}, jsonExample(schema.toJSONSchema()), [], '', 0, false, null]) {
    const result = schema.safeParse(candidate)
    if (result.success) return { input: candidate, output: result.data }
  }
  return undefined
}

export function expressionSample(type: unknown, depth = 0): EventData {
  if (depth > 8) return null
  const definition = asRecord(type)
  if (definition?.kind === 'list') return [expressionSample(definition.item, depth + 1)]
  if (definition?.kind === 'record') return Object.fromEntries(Object.entries(asRecord(definition.fields) ?? {})
    .map(([key, value]) => [key, expressionSample(value, depth + 1)]))
  if (definition?.kind === 'union' && Array.isArray(definition.types)) return expressionSample(definition.types[0], depth + 1)
  switch (type) {
    case 'string': return 'sample'
    case 'number': return 1
    case 'boolean': return true
    case 'date': return '2026-01-01'
    case 'datetime': return '2026-01-01T00:00:00Z'
    case 'money': return { amountMinor: 100, currency: 'EUR' }
    case 'file': return { fileId: 'fil_example', name: 'sample.txt', size: 1, mime: 'text/plain' }
    case 'record': return {}
    default: return null
  }
}
