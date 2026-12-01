import { newId, nodeTypeSchema, resolveText } from '@wrongform/schema'
import type { FieldNode, NodeType, Page, Text } from '@wrongform/schema'
import { catalogProperties } from './catalog-properties.js'
import type { BuilderProperty } from './catalog-properties.js'

export interface BuilderField {
  readonly id: NodeType
  readonly version: number
  readonly category?: string
  readonly icon?: string
  readonly label: Text
  readonly defaultProps: FieldNode['props']
  readonly properties?: readonly BuilderProperty[]
}

export function parseBuilderField(entry: Omit<BuilderField, 'id' | 'properties'> & { readonly id: string; readonly propsSchema?: unknown }): BuilderField | undefined {
  const type = nodeTypeSchema.safeParse(entry.id)
  if (!type.success) return
  const properties = catalogProperties(entry.propsSchema)
  return { id: type.data, version: entry.version, label: entry.label, defaultProps: entry.defaultProps,
    ...(entry.category && { category: entry.category }), ...(entry.icon && { icon: entry.icon }), ...(properties.length && { properties }) }
}

export function paletteLabel(label: Text, locale: string): string {
  return resolveText(label, locale, 'en') || Object.values(label)[0] || ''
}

export function newBuilderField(field: BuilderField, locale: string): FieldNode {
  const id = newId('nd')
  const name = field.id.split('/').at(-1)?.replace(/[^a-z0-9_]+/giu, '_').toLowerCase() || 'field'
  return {
    id, kind: 'field', type: field.id, typeVersion: field.version,
    key: `f_${name.slice(0, 20)}_${id.slice(-12).toLowerCase()}`,
    label: { [locale]: paletteLabel(field.label, locale) }, props: structuredClone(field.defaultProps), layout: { span: 12 },
  }
}

export function newBuilderPage(): Page {
  return { id: newId('pg'), children: [] }
}
