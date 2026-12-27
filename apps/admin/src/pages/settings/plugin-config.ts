import { v } from '@oxog/vld'
import type { JsonValue } from '@wrongform/sdk'

const jsonObject = v.record(v.json<JsonValue>())
const localized = v.record(v.string()).optional().catch(undefined)
const fieldMetadata = v.object({
  title: v.string().optional(), description: v.string().optional(), type: v.string().optional().catch(undefined),
  enum: v.array(v.json<JsonValue>()).optional(), default: v.json<JsonValue>().optional(),
  minimum: v.number().optional(), maximum: v.number().optional(),
  'x-wrongform-label': localized, 'x-wrongform-help': localized,
  'x-wrongform-options': v.record(v.record(v.string())).optional().catch(undefined),
})
const schemaProperties = v.object({ properties: v.record(v.unknown()).optional(), type: v.string().optional() })
type Metadata = v.infer<typeof fieldMetadata>
type EditorKind = 'string' | 'boolean' | 'number' | 'integer' | 'enum' | 'json'

export function localText(text: Record<string, string>, locale: string, fallback: string) {
  return text[locale] ?? text.en ?? fallback
}

/** The name, help and choices of a setting in the language of the panel. */
export function settingText({ name, metadata }: Pick<PluginFieldDefinition, 'name' | 'metadata'>, locale: string) {
  const options = metadata['x-wrongform-options']
  return {
    label: localText(metadata['x-wrongform-label'] ?? {}, locale, metadata.title ?? name),
    help: localText(metadata['x-wrongform-help'] ?? {}, locale, metadata.description ?? ''),
    option: (value: string | number | boolean) => localText(options && Object.hasOwn(options, String(value)) ? options[String(value)] ?? {} : {}, locale, String(value)),
  }
}

export interface PluginFieldDefinition {
  readonly name: string
  readonly key: string
  readonly kind: EditorKind
  readonly metadata: Metadata
}

function compatible(type: string, existing: JsonValue | undefined) {
  if (existing === undefined) return true
  return type === 'integer' ? typeof existing === 'number' && Number.isInteger(existing) : typeof existing === type
}

function editorKind(metadata: Metadata, existing: JsonValue | undefined): EditorKind {
  if (metadata.enum?.length && metadata.enum.every(value => value === null || typeof value !== 'object') &&
    (existing === undefined || metadata.enum.some(value => value === existing))) return 'enum'
  const { type } = metadata
  if (!metadata.enum && (type === 'string' || type === 'boolean' || type === 'number' || type === 'integer') && compatible(type, existing)) return type
  return 'json'
}

export function pluginFields(schema: Record<string, unknown>, config: Record<string, JsonValue>): readonly PluginFieldDefinition[] {
  const result = schemaProperties.safeParse(schema)
  if (!result.success || result.data.type !== 'object' || !result.data.properties) return []
  return Object.entries(result.data.properties).map(([name, definition], index) => {
    const parsed = fieldMetadata.safeParse(definition)
    const metadata = parsed.success ? parsed.data : {}
    return { name, key: `plugin-field-${index}`, metadata, kind: editorKind(metadata, Object.hasOwn(config, name) ? config[name] : undefined) }
  })
}

/** Every configurable property, followed by stored ones that the schema does not name. */
export function pluginValues(schema: Record<string, unknown>, config: Record<string, JsonValue>, locale: string) {
  const fields = pluginFields(schema, config)
  const known = new Set(fields.map(field => field.name))
  return [
    ...fields.map(field => {
      const { name, metadata } = field
      const { label, option } = settingText(field, locale)
      const inherited = !Object.hasOwn(config, name)
      const value = inherited ? metadata.default : config[name]
      return { name, label, value: metadata.enum && (typeof value === 'string' || typeof value === 'number') ? option(value) : value, inherited }
    }),
    ...Object.entries(config).filter(([name]) => !known.has(name)).map(([name, value]) => ({ name, label: name, value, inherited: false })),
  ]
}

export function initialPluginField(field: PluginFieldDefinition, value: JsonValue | undefined): string {
  if (value === undefined) return ''
  if (field.kind === 'enum') return String(field.metadata.enum?.indexOf(value) ?? -1)
  if (field.kind === 'json') return JSON.stringify(value, null, 2)
  return String(value)
}

function readValue(field: PluginFieldDefinition, value: unknown): JsonValue | undefined {
  if (typeof value !== 'string') return undefined
  switch (field.kind) {
    case 'string': return value
    case 'boolean': return value === 'true' ? true : value === 'false' ? false : undefined
    case 'number':
    case 'integer': {
      if (!value.trim()) return undefined
      const number = Number(value)
      if (!Number.isFinite(number) || (field.kind === 'integer' && !Number.isInteger(number))) return undefined
      return number
    }
    case 'enum': return /^[0-9]+$/u.test(value) ? field.metadata.enum?.[Number(value)] : undefined
    case 'json': {
      const parsed = v.json<JsonValue>().safeParse(readJson(value))
      return parsed.success ? parsed.data : undefined
    }
  }
}

function readJson(raw: string): unknown {
  try { return JSON.parse(raw) } catch { return undefined }
}

export function parsePluginJson(raw: unknown): Record<string, JsonValue> | null {
  if (typeof raw !== 'string') return null
  const result = jsonObject.safeParse(readJson(raw))
  return result.success ? result.data : null
}

export function buildPluginConfig(fields: readonly PluginFieldDefinition[], original: Record<string, JsonValue>, draft: Record<string, unknown>) {
  const entries = new Map(Object.entries(original))
  for (const field of fields) {
    if (draft[`${field.key}-override`] !== true) { entries.delete(field.name); continue }
    const value = readValue(field, draft[field.key])
    if (value === undefined) return null
    entries.set(field.name, value)
  }
  return Object.fromEntries(entries)
}
