import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldNode, FormSchema } from '@wrongform/plugin-sdk/client'
import type { DesignedBlock } from '../model.js'
import { printableFields } from './starter.js'

export const standardBlocks = [
  'heading', 'text', 'field', 'fieldsGrid', 'image', 'table', 'columns', 'conditional', 'repeat',
  'qr', 'signatureBox', 'pageBreak', 'spacer', 'divider',
] as const
export type BlockType = (typeof standardBlocks)[number]

export const blockLabels = {
  en: {
    heading: 'Heading', text: 'Text', field: 'Field', fieldsGrid: 'Field grid', image: 'Image', table: 'Table',
    columns: 'Columns', conditional: 'Condition', repeat: 'Repeat', qr: 'QR code', signatureBox: 'Signature',
    pageBreak: 'Page break', spacer: 'Space', divider: 'Divider',
  },
  tr: {
    heading: 'Başlık', text: 'Metin', field: 'Alan', fieldsGrid: 'Alan ızgarası', image: 'Görsel', table: 'Tablo',
    columns: 'Sütunlar', conditional: 'Koşul', repeat: 'Tekrar', qr: 'QR kodu', signatureBox: 'İmza',
    pageBreak: 'Sayfa sonu', spacer: 'Boşluk', divider: 'Ayırıcı',
  },
} as const

export function layoutRepeatSources(schema: FormSchema, locale: string) {
  function readFields(ids: FormSchema['pages'][number]['children']): readonly FieldNode[] {
    return ids.flatMap(id => {
      const field = schema.nodes[id]
      if (!field || field.print?.hidden === true) return []
      if (field.kind === 'section') return readFields(field.children)
      return field.kind === 'field' && !field.sensitive ? [field] : []
    })
  }
  return Object.values(schema.nodes).flatMap(node => {
    if (node.kind !== 'repeat' || node.print?.hidden === true) return []
    return [{
      key: node.key,
      label: node.label ? resolveText(node.label, locale, schema.settings.defaultLocale) || node.key : node.key,
      fields: readFields(node.children),
    }]
  })
}

export function newBlock(type: BlockType, schema: FormSchema, locale: string, label: string, fields: readonly FieldNode[] = printableFields(schema)): DesignedBlock | undefined {
  const content = { [locale]: label }
  switch (type) {
    case 'heading': return { type, level: 2, content }
    case 'text': return { type, content }
    case 'field': {
      const field = fields[0]
      return field && { type, key: field.key, display: 'labelValue' }
    }
    case 'fieldsGrid': {
      const keys = fields.slice(0, 4).map(field => field.key)
      return keys.length ? { type, keys, columns: 2 } : undefined
    }
    case 'image': return { type, source: { tenantLogo: true }, widthMm: 35 }
    case 'table': {
      const repeat = layoutRepeatSources(schema, locale)[0]
      if (!repeat) return
      const first = repeat.fields[0]
      const title = first?.label ? resolveText(first.label, locale, schema.settings.defaultLocale) : label
      return { type, source: { repeatKey: repeat.key }, columns: [
        { header: { [locale]: title }, value: first ? '$item.' + first.key : '""', widthPct: 100 },
      ] }
    }
    case 'columns': return { type, widthsPct: [50, 50], columns: [[], []] }
    case 'conditional': return { type, when: 'true', children: [] }
    case 'repeat': {
      const repeat = layoutRepeatSources(schema, locale)[0]
      return repeat && { type, source: { repeatKey: repeat.key }, children: [] }
    }
    case 'qr': return { type, content: 'verify', sizeMm: 25 }
    case 'signatureBox': return { type, label: content, widthMm: 50 }
    case 'spacer': return { type, heightMm: 5 }
    case 'pageBreak':
    case 'divider': return { type }
  }
}
