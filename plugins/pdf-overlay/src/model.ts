import { v } from '@oxog/vld'
import { dataKeySchema, exprSchema, parseExpression } from '@wrongform/plugin-sdk'
import type { PdfOverlayFontFamily } from '@wrongform/plugin-sdk'

export const overlayMaxPages = 50
const overlayFontFamilies = ['sans', 'serif', 'mono'] as const satisfies readonly PdfOverlayFontFamily[]
export type OverlayFontFamily = (typeof overlayFontFamilies)[number]
const pageIndex = v.number().int().min(0).max(overlayMaxPages - 1)
const size = v.number().finite().positive()
const offset = v.number().finite().min(0)
const fontSize = v.number().finite().min(1).max(144)
const printableFormat = v.string().min(1).max(128)
const expression = exprSchema.refine(source => parseExpression(source).success, 'Expected valid WFX syntax.')
const binding = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('field'), key: dataKeySchema, format: printableFormat.exactOptional() }),
  v.strictObject({ kind: v.literal('expr'), expr: expression }),
  v.strictObject({ kind: v.literal('check'), key: dataKeySchema, equals: v.union([v.string(), v.boolean()]), mark: v.enum(['x', 'check', 'fill']) }),
  v.strictObject({ kind: v.literal('image'), key: dataKeySchema }),
  v.strictObject({ kind: v.literal('qr'), content: expression }),
])
const page = v.strictObject({ index: pageIndex, widthPt: size, heightPt: size })
const rect = v.strictObject({ xPt: offset, yPt: offset, widthPt: size, heightPt: size })
const placement = v.strictObject({
  id: v.string().min(1).max(128), page: pageIndex, rect, binding,
  align: v.enum(['left', 'center', 'right']), fit: v.enum(['shrink', 'wrap', 'clip']),
  fontSizePt: fontSize.exactOptional(), charSpacingPt: size.exactOptional(),
})
const fieldName = v.string().min(1).max(512).refine(name => !name.includes('\0'), 'Expected a valid PDF field name.')
const formMapping = v.record(fieldName, binding).refine(mapping => Object.keys(mapping).length <= 500, 'Expected at most 500 PDF field bindings.')

const template = v.strictObject({
  baseFileId: v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u),
  pages: v.array(page).min(1).max(overlayMaxPages)
    .refine(pages => pages.every((page, index) => page.index === index), 'Expected consecutive page indices.'),
  placements: v.array(placement).max(1_000)
    .refine(placements => new Set(placements.map(placement => placement.id)).size === placements.length, 'Expected distinct placement IDs.'),
  acroForm: v.strictObject({ mapping: formMapping }).exactOptional(),
  font: v.strictObject({ family: v.enum(overlayFontFamilies), sizePt: fontSize, color: v.string().regex(/^#[0-9a-f]{6}$/iu) }),
})

export const overlayTemplateSchema = template.refine(({ pages, placements }) => placements.every(({ page: index, rect }) => {
  const page = pages[index]
  return page !== undefined && rect.xPt + rect.widthPt <= page.widthPt + 0.000_001
    && rect.yPt + rect.heightPt <= page.heightPt + 0.000_001
}), 'Every placement must fit within its page.')

export type OverlayTemplate = v.infer<typeof template>
export type OverlayPlacement = v.infer<typeof placement>
export type OverlayBinding = v.infer<typeof binding>
