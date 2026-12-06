import fontkit from '@pdf-lib/fontkit'
import type { PDFDocument, PDFFont } from 'pdf-lib'
import type { OverlayFontFamily } from './model.js'

export type { OverlayFontFamily } from './model.js'
export type OverlayFontSources = Partial<Readonly<Record<OverlayFontFamily, Uint8Array>>>

const subsetNames = { sans: 'WFNTSN+NotoSans-Regular', serif: 'WFNTSE+NotoSerif-Regular', mono: 'WFNTMO+NotoSansMono-Regular' }

export class OverlayFontError extends Error {
  constructor(readonly code: 'missing_font' | 'unsupported_glyph') {
    super(code === 'missing_font' ? 'The overlay font is unavailable' : 'The overlay font does not cover this text')
    this.name = 'OverlayFontError'
  }
}

export async function embedOverlayFont(document: PDFDocument, family: OverlayFontFamily, sources: OverlayFontSources) {
  const bytes = sources[family]
  if (!bytes?.length) throw new OverlayFontError('missing_font')
  document.registerFontkit(fontkit)
  return document.embedFont(bytes, { subset: true, customName: subsetNames[family] })
}

export function ensureOverlayGlyphs(font: PDFFont, text: string) {
  const characterSet = new Set(font.getCharacterSet())
  for (const glyph of text) {
    const code = glyph.codePointAt(0)
    if (code !== undefined && code !== 9 && code !== 10 && code !== 13 && !characterSet.has(code)) {
      throw new OverlayFontError('unsupported_glyph')
    }
  }
}
