import { v } from '@oxog/vld'
import { parseInterpolation, printSettingsSchema } from '@wrongform/plugin-sdk'
import type { PdfLayoutEditorForm } from '@wrongform/plugin-sdk'
import { printableFields, startPdfLayout } from './builder/starter.js'
import type { DesignedBlock, DesignedTemplate } from './model.js'

const caption = v.string().trim().min(1).max(240)
const title = caption.refine(value =>
  parseInterpolation(value).some(part => part.kind === 'text' && /[\p{L}\p{N}]/u.test(part.value)),
'The title must contain visible text.')
const section = v.strictObject({
  heading: caption.exactOptional(), note: v.string().trim().min(1).max(800).exactOptional(),
  fields: v.array(v.string().trim().min(1).max(64)).max(24).exactOptional(),
  columns: v.union([v.literal(1), v.literal(2), v.literal(3)]).exactOptional(), newPage: v.boolean().exactOptional(),
})
const outline = v.strictObject({
  title, paper: printSettingsSchema.shape.paper, orientation: printSettingsSchema.shape.orientation,
  sections: v.array(section).max(8), letterhead: caption.exactOptional(), footer: caption.exactOptional(),
  signature: caption.exactOptional(), logo: v.boolean().exactOptional(),
})

export function prepareGeneratedTemplate(form: PdfLayoutEditorForm) {
  const { locale, schema } = form
  const allowed = new Set(printableFields(schema).map(field => field.key))
  const base = startPdfLayout(form)
  const text = (value: string) => ({ [locale]: value })
  return { schema: outline, toDefinition(input: unknown): DesignedTemplate {
    const proposal = outline.parse(input)
    const header: DesignedBlock[] = []
    const body: DesignedBlock[] = [{ type: 'heading', level: 1, content: text(proposal.title) }]
    const footer = [...base.footer]
    let hasFields = false
    if (proposal.logo) header.push({ type: 'image', source: { tenantLogo: true }, widthMm: 35 })
    if (proposal.letterhead) header.push({ type: 'text', content: text(proposal.letterhead), align: 'end' })
    for (const section of proposal.sections) {
      const fields = [...new Set((section.fields ?? []).filter(key => allowed.has(key)))]
      if (!fields.length && !section.heading && !section.note) continue
      if (section.newPage) body.push({ type: 'pageBreak' })
      if (section.heading) body.push({ type: 'heading', level: 2, content: text(section.heading) })
      if (section.note) body.push({ type: 'text', content: text(section.note) })
      if (fields.length) {
        body.push({ type: 'fieldsGrid', keys: fields, columns: section.columns ?? 2 })
        hasFields = true
      }
    }
    if (!hasFields) body.push(...base.body.filter(block => block.type === 'fieldsGrid'))
    if (proposal.signature) body.push({ type: 'signatureBox', label: text(proposal.signature), widthMm: 55 })
    if (proposal.footer) footer.unshift({ type: 'text', content: text(proposal.footer) })
    return { ...base, paper: proposal.paper, orientation: proposal.orientation, header, body, footer }
  } }
}
