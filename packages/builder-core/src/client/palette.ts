import { v } from '@oxog/vld'
import { newId, nodeTypeSchema, resolveText } from '@wrongform/schema'
import type { FieldNode, Node, NodeId, NodeType, Page, Text } from '@wrongform/schema'
import { catalogProperties } from './catalog-properties.js'
import type { BuilderProperty } from './catalog-properties.js'

/** A ready-made starting point of a field type, for example a gender question. */
export interface BuilderFieldPreset {
  readonly name: string
  readonly label: Text
  readonly help?: Text
  readonly props: FieldNode['props']
  readonly sensitive?: boolean
}

export interface BuilderField {
  readonly id: NodeType
  readonly kind?: Node['kind']
  readonly version: number
  readonly category?: string
  readonly icon?: string
  readonly pii?: boolean
  readonly label: Text
  readonly defaultProps: FieldNode['props']
  readonly defaultValueExpression?: string
  readonly properties?: readonly BuilderProperty[]
  readonly help?: Text
  readonly presets?: readonly BuilderFieldPreset[]
}

export interface PaletteEntry extends BuilderField { readonly key: string }

export function parseBuilderField(entry: Omit<BuilderField, 'id' | 'properties' | 'pii' | 'kind'> & {
  readonly id: string
  readonly kind?: string
  readonly propsSchema?: unknown
  readonly pii?: boolean | undefined
}): BuilderField | undefined {
  const type = nodeTypeSchema.safeParse(entry.id)
  const kind = (['field', 'section', 'repeat', 'display'] as const).find(candidate => candidate === entry.kind)
  if (!type.success || entry.kind !== undefined && !kind) return
  const properties = catalogProperties(entry.propsSchema)
  return { id: type.data, version: entry.version, label: entry.label, defaultProps: entry.defaultProps,
    ...(kind && { kind }),
    ...(entry.category && { category: entry.category }), ...(entry.icon && { icon: entry.icon }),
    ...(entry.pii !== undefined && { pii: entry.pii }), ...(properties.length && { properties }) }
}

export function paletteLabel(label: Text, locale: string): string {
  return resolveText(label, locale, 'en') || Object.values(label)[0] || ''
}

const presetProps = v.json(v.record(v.unknown()))

/** Drops a preset whose settings the field type does not accept. */
export function parseFieldPresets(presets: readonly (Omit<BuilderFieldPreset, 'props'> & { readonly props: unknown })[],
  propsSchema: { safeParse(value: unknown): { readonly success: boolean; readonly data?: unknown } }): readonly BuilderFieldPreset[] {
  return presets.flatMap(preset => {
    const parsed = propsSchema.safeParse(preset.props)
    const props = parsed.success ? presetProps.safeParse(parsed.data).data : undefined
    return props ? [{ ...preset, props }] : []
  })
}

/** Lists every field type followed by its presets, as separate palette items. */
export function paletteEntries(fields: readonly BuilderField[]): readonly PaletteEntry[] {
  return fields.flatMap(({ presets = [], ...field }) => [{ ...field, key: field.id }, ...presets.map(preset => ({
    ...field, key: `${field.id}:${preset.name}`, label: preset.label, defaultProps: preset.props,
    ...(preset.help && { help: preset.help }), ...(preset.sensitive !== undefined && { pii: preset.sensitive }),
  }))])
}

function nodeDefaults(field: BuilderField, locale: string) {
  return {
    id: newId('nd'), type: field.id, typeVersion: field.version,
    label: { [locale]: paletteLabel(field.label, locale) }, props: structuredClone(field.defaultProps), layout: { span: 12 as const },
  }
}

function answerKey(type: NodeType, id: NodeId) {
  const name = type.split('/').at(-1)?.replace(/[^a-z0-9_]+/giu, '_').toLowerCase() || 'field'
  return `f_${name.slice(0, 20)}_${id.slice(-12).toLowerCase()}`
}

export function newBuilderField(field: BuilderField, locale: string): FieldNode {
  const defaults = nodeDefaults(field, locale)
  return {
    ...defaults, kind: 'field', ...(field.help && { help: { [locale]: paletteLabel(field.help, locale) } }),
    key: answerKey(field.id, defaults.id),
    ...(field.defaultValueExpression !== undefined && { logic: { value: field.defaultValueExpression } }),
    ...(field.pii && { sensitive: true }),
  }
}

export function newBuilderNode(field: BuilderField, locale: string): Node {
  if (!field.kind || field.kind === 'field') return newBuilderField(field, locale)
  const defaults = nodeDefaults(field, locale)
  if (field.kind === 'display') return { ...defaults, kind: 'display' }
  return field.kind === 'repeat'
    ? { ...defaults, kind: 'repeat', key: answerKey(field.id, defaults.id), children: [] }
    : { ...defaults, kind: 'section', children: [] }
}

export function newBuilderPage(): Page {
  return { id: newId('pg'), children: [] }
}
