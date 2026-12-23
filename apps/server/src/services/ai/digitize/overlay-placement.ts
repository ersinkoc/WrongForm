import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { FieldNode, FormSchema } from '@wrongform/builder-core'
import { digitizeFieldType, nodeTypeSchema, resolveText } from '@wrongform/kernel'

const point = v.number().min(0).max(1)
const bbox = v.strictObject({ x: point, y: point, w: point.positive(), h: point.positive() })
  .refine(({ x, y, w, h }) => x + w <= 1 && y + h <= 1, 'Keep the source box within the page.')
const sourceItem = v.object({
  label: v.string().min(1), inferredType: digitizeFieldType, sensitive: v.boolean(),
  target: v.object({ type: nodeTypeSchema, version: v.number().int().positive() }).exactOptional(),
  origins: v.array(v.object({ page: v.number().int().min(1).max(20), bbox: bbox.exactOptional() })).min(1).max(20),
})
const extractionPlan = v.object({ sections: v.array(v.object({ items: v.array(sourceItem) })) })
const textFields = new Set<v.infer<typeof digitizeFieldType>>(['text', 'textarea', 'number', 'date', 'email', 'phone', 'money'])

interface Page {
  readonly index: number
  readonly widthPt: number
  readonly heightPt: number
}

function printableFields(schema: FormSchema) {
  const nodes = Object.fromEntries(Object.entries(schema.nodes).filter(([, node]) => node.print?.hidden !== true && node.kind !== 'repeat'))
  return Array.from(nodesInScope(nodes, schema.pages.flatMap(({ children }) => children)))
    .filter((node): node is FieldNode => node.kind === 'field' && !node.sensitive && node.logic?.visible?.trim() !== 'false')
}

function fieldSignature(label: string, type: string, version: number, locale: string) {
  const normalized = label.normalize('NFKC').toLocaleLowerCase(locale).replace(/[\p{P}\p{Z}\s]+/gu, ' ').trim()
  return normalized ? JSON.stringify([normalized, type, version]) : undefined
}

export function prepareDigitizedOverlayPlacements(original: FormSchema, current: FormSchema, extraction: unknown, pages: readonly Page[], locale: string) {
  const originalFields = new Map<string, FieldNode[]>()
  for (const field of printableFields(original)) {
    if (!field.label) continue
    const label = resolveText(field.label, locale, original.settings.defaultLocale)
    const key = fieldSignature(label, field.type, field.typeVersion, locale)
    if (!key) continue
    const group = originalFields.get(key) ?? []
    group.push(field)
    originalFields.set(key, group)
  }
  const currentFields = new Map(printableFields(current).map(field => [field.id, field]))
  const items = extractionPlan.parse(extraction).sections.flatMap(section => section.items)
  const signatures = items.map(({ label, target }) => target && fieldSignature(label, target.type, target.version, locale))
  const counts = new Map<string, number>()
  for (const key of signatures) if (key) counts.set(key, (counts.get(key) ?? 0) + 1)
  let skipped = 0

  const placements = items.flatMap((item, index) => {
    const signature = signatures[index]
    const matches = signature ? originalFields.get(signature) : undefined
    const originalField = matches?.length === 1 ? matches[0] : undefined
    const field = originalField && currentFields.get(originalField.id)
    if (item.sensitive || !signature || counts.get(signature) !== 1 || !originalField || !field ||
      field.type !== originalField.type || field.typeVersion !== originalField.typeVersion ||
      (item.inferredType !== 'checkbox' && !textFields.has(item.inferredType))) {
      skipped++
      return []
    }

    const binding = item.inferredType === 'checkbox'
      ? { kind: 'check', key: field.key, equals: true, mark: 'check' } as const
      : { kind: 'field', key: field.key } as const
    const entries = item.origins.flatMap(({ page: sourcePage, bbox }, origin) => {
      const page = pages[sourcePage - 1]
      if (!bbox || page?.index !== sourcePage - 1) return []
      return [{
        id: `digitized-${index + 1}-${origin + 1}`, page: page.index, binding,
        rect: { xPt: bbox.x * page.widthPt, yPt: bbox.y * page.heightPt, widthPt: bbox.w * page.widthPt, heightPt: bbox.h * page.heightPt },
      }]
    })
    if (!entries.length) skipped++
    return entries
  })
  return { placements, skipped }
}
