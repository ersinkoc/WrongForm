import { printableFieldNodes as printableFields } from '@wrongform/plugin-sdk/client'
import type { PdfLayoutEditorForm } from '@wrongform/plugin-sdk/client'
import { designedTemplateSchema } from '../model.js'
import type { DesignedTemplate } from '../model.js'

export { printableFields }

export function startPdfLayout({ title, schema }: PdfLayoutEditorForm): DesignedTemplate {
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
