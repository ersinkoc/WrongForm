import type { FieldNode, FormSchema, PdfLayoutEditorForm } from '@wrongform/plugin-sdk/client'
import { designedTemplateSchema } from '../model.js'

export function printableFields(schema: FormSchema) {
  function from(ids: FormSchema['pages'][number]['children']): readonly FieldNode[] {
    return ids.flatMap(id => {
      const field = schema.nodes[id]
      if (!field || field.print?.hidden) return []
      if (field.kind === 'section') return from(field.children)
      if (field.kind === 'field' && !field.sensitive) return [field]
      return []
    })
  }
  return schema.pages.flatMap(page => from(page.children))
}

export function startPdfLayout({ title, schema }: PdfLayoutEditorForm): Record<string, unknown> {
  const language = schema.settings.defaultLocale
  const keys = printableFields(schema).slice(0, 8).map(field => field.key)
  return designedTemplateSchema.parse({
    paper: schema.print.paper, orientation: schema.print.orientation, marginsMm: schema.print.marginsMm,
    styles: { fontFamily: 'sans', baseSizePt: 11, textColor: '#182038', accentColor: '#2743CE', lineHeight: 1.4 },
    header: [], footer: [{ type: 'text', content: { [language]: '{{ $page }} / {{ $pages }}' }, align: 'end' }],
    body: [{ type: 'heading', level: 1, content: { [language]: title } },
      ...(keys.length ? [{ type: 'fieldsGrid', keys, columns: 2 }] : [])],
  })
}
