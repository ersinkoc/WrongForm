import { v } from '@oxog/vld'
import { textSchema } from '@wrongform/plugin-sdk/client'
import type { FieldTypeDef, FormContributionRegistries } from '@wrongform/plugin-sdk/client'

const localizedText = textSchema.meta({ 'x-wrongform-ui': 'localized-text' })
const headingProps = v.strictObject({
  level: v.number().int().min(1).max(4).default(2),
  text: localizedText,
})
const paragraphProps = v.strictObject({ text: localizedText })
const calloutProps = v.strictObject({ tone: v.enum(['info', 'warning', 'success']), text: localizedText })

const imageProps = v.strictObject({
  fileId: v.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u).optional(),
  alt: localizedText,
  align: v.enum(['start', 'center', 'end']).default('center'),
})

export type ImageProps = v.infer<typeof imageProps>
export type HeadingProps = v.infer<typeof headingProps>
export type ParagraphProps = v.infer<typeof paragraphProps>
export type CalloutProps = v.infer<typeof calloutProps>

export const heading = {
  name: 'heading', kind: 'display', version: 1, category: 'display', icon: 'text',
  label: { en: 'Heading', tr: 'Başlık' }, propsSchema: headingProps,
  defaultProps: { level: 2, text: { en: 'Section title', tr: 'Bölüm başlığı' } },
  exprType: 'record', ai: { description: 'A visible heading with localizable plain text and a semantic level from 1 to 4.' },
} satisfies FieldTypeDef<HeadingProps, never>

export const divider = {
  name: 'divider', kind: 'display', version: 1, category: 'display', icon: 'text',
  label: { en: 'Divider', tr: 'Ayırıcı' }, propsSchema: v.strictObject({}), defaultProps: {},
  exprType: 'record', ai: { description: 'A horizontal rule between content or groups of fields.' },
} satisfies FieldTypeDef<Record<string, never>, never>

export const paragraph = {
  name: 'paragraph', kind: 'display', version: 1, category: 'display', icon: 'text',
  label: { en: 'Paragraph', tr: 'Paragraf' }, propsSchema: paragraphProps, textTemplates: ['text'],
  defaultProps: { text: { en: 'Add instructions for this form.', tr: 'Bu form için açıklama ekle.' } },
  exprType: 'record', ai: { description: 'Localized instructions with limited Markdown and WFX text interpolation.' },
} satisfies FieldTypeDef<ParagraphProps, never>

export const callout = {
  name: 'callout', kind: 'display', version: 1, category: 'display', icon: 'text',
  label: { en: 'Callout', tr: 'Vurgu kutusu' }, propsSchema: calloutProps,
  defaultProps: { tone: 'info', text: { en: 'Make an important note here.', tr: 'Önemli bir notu burada göster.' } },
  exprType: 'record', ai: { description: 'A visible note in information, warning or success tone.' },
} satisfies FieldTypeDef<CalloutProps, never>

export const image = {
  name: 'image', kind: 'display', version: 1, category: 'display', icon: 'file',
  label: { en: 'Content image', tr: 'İçerik görseli' }, propsSchema: imageProps,
  defaultProps: { alt: { en: '', tr: '' }, align: 'center' },
  exprType: 'record', ai: { description: 'Shows an existing image asset with localized alternative text and logical alignment.' },
} satisfies FieldTypeDef<ImageProps, never>

export function registerDisplayFields({ fields }: Pick<FormContributionRegistries, 'fields'>) {
  fields.register(heading)
  fields.register(paragraph)
  fields.register(callout)
  fields.register(divider)
  fields.register(image)
}
