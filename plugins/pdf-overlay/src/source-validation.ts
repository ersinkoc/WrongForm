import { listOverlayFields } from './acroform.js'
import type { OverlayTemplate } from './model.js'
import { openOverlayPdf } from './source.js'
import type { OverlaySourcePage } from './source.js'

export function matchesOverlayPages(expected: OverlayTemplate['pages'], actual: readonly OverlaySourcePage[]): boolean {
  return actual.length === expected.length && actual.every((page, index) => {
    const saved = expected[index]
    return saved?.widthPt === page.widthPt && saved.heightPt === page.heightPt
  })
}

export async function validateOverlaySource(template: OverlayTemplate, bytes: Uint8Array, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted()
  const { document, pages } = await openOverlayPdf(bytes)
  signal.throwIfAborted()
  if (!matchesOverlayPages(template.pages, pages)) return false
  if (!template.acroForm) return true
  const fields = new Map(listOverlayFields(document).map(field => [field.name, field]))
  return Object.entries(template.acroForm.mapping).every(([name, binding]) => {
    const field = fields.get(name)
    if (!field || field.readOnly || field.kind === 'unsupported') return false
    return field.kind === 'checkbox' ? binding.kind === 'check' : binding.kind === 'field' || binding.kind === 'expr'
  })
}
