import { overlayCharacterPitch } from '@wrongform/plugin-sdk/client'
import type { PdfOverlayTemplateSerializer } from '@wrongform/plugin-sdk/client'
import { overlayTemplateSchema } from '../model.js'

export const serializeOverlayTemplate: PdfOverlayTemplateSerializer = draft => {
  const placements = []
  for (const { id, page, rect, binding, style } of draft.placements) {
    if (!binding) return
    const text = binding.kind === 'field' || binding.kind === 'expr'
    const charSpacingPt = text ? overlayCharacterPitch(rect, style?.boxes) : undefined
    if (charSpacingPt !== undefined && charSpacingPt > rect.widthPt + 0.000_001) return
    placements.push({ id, page, rect, binding, align: style?.align ?? 'left', fit: style?.fit ?? 'shrink',
      ...(text && style?.fontSizePt !== undefined && { fontSizePt: style.fontSizePt }),
      ...(charSpacingPt !== undefined && { charSpacingPt }),
    })
  }
  const parsed = overlayTemplateSchema.safeParse({
    baseFileId: draft.baseFileId, pages: draft.pages, placements, font: draft.font,
    ...(draft.mappings.size && { acroForm: { mapping: Object.fromEntries(draft.mappings) } }),
  })
  return parsed.success ? parsed.data : undefined
}
