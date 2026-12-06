import { overlayCharacterPitch } from '@wrongform/plugin-sdk/client'
import type { PdfOverlayAcroBinding, PdfOverlayBinding, PdfOverlayTemplateDeserializer, PdfOverlayTemplateSerializer } from '@wrongform/plugin-sdk/client'
import { overlayTemplateSchema } from '../model.js'
import type { OverlayBinding } from '../model.js'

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


function editorBinding(binding: OverlayBinding): PdfOverlayBinding {
  if (binding.kind !== 'field') return binding
  const { kind, key, format } = binding
  return { kind, key, ...(format !== undefined && { format }) }
}

export const deserializeOverlayTemplate: PdfOverlayTemplateDeserializer = definition => {
  const parsed = overlayTemplateSchema.safeParse(definition)
  if (!parsed.success) return
  const { baseFileId, pages, placements, font, acroForm } = parsed.data
  const mappings = new Map<string, PdfOverlayAcroBinding>()
  for (const [name, stored] of Object.entries(acroForm?.mapping ?? {})) {
    const binding = editorBinding(stored)
    if (binding.kind === 'image' || binding.kind === 'qr') return
    mappings.set(name, binding)
  }
  return { baseFileId, pages, mappings, font, placements: placements.map(({ id, page, rect, binding, align, fit, fontSizePt, charSpacingPt }) => ({
    id, page, rect, binding: editorBinding(binding), style: { align, fit,
      ...(fontSizePt !== undefined && { fontSizePt }),
      ...(charSpacingPt !== undefined && { boxes: { kind: 'pitch', pitchPt: charSpacingPt } }),
    },
  })) }
}
