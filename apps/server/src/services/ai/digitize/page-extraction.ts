import { v } from '@oxog/vld'

const unit = v.number().min(0).max(1)
const size = v.number().positive().max(1)
const text = v.string().trim().min(1)
const bbox = v.strictObject({ x: unit, y: unit, w: size, h: size }).refine(
  ({ x, y, w, h }) => x + w <= 1 && y + h <= 1, 'Keep the entire box inside the page.',
)
const extractionItem = v.strictObject({
  label: text, hint: text.exactOptional(), required: v.boolean().exactOptional(),
  inferredType: v.enum(['text', 'textarea', 'number', 'date', 'email', 'phone', 'select', 'radio', 'checkboxes', 'checkbox', 'signature',
    'file', 'address', 'id-number', 'money', 'table']),
  options: v.array(text).exactOptional(), tableColumns: v.array(text).exactOptional(),
  bbox: bbox.exactOptional(), boxes: v.number().int().positive().exactOptional(),
}).refine(({ inferredType, tableColumns }) => inferredType === 'table' || tableColumns === undefined, 'Set columns only for table items.')
const extractionSection = v.strictObject({ title: text.exactOptional(), items: v.array(extractionItem) })
export const pageExtractionSchema = v.strictObject({ title: text.exactOptional(), sections: v.array(extractionSection) })
export type PageExtraction = v.infer<typeof pageExtractionSchema>

type Origin = { readonly page: number; readonly bbox?: v.infer<typeof bbox> }
export type ExtractedItem = Omit<v.infer<typeof extractionItem>, 'bbox'> & { readonly origins: readonly Origin[] }
interface ExtractedSection {
  readonly title?: string
  readonly items: readonly ExtractedItem[]
}

function normalized(text: string) {
  return text.normalize().trim().replace(/\s+/gu, ' ')
}

function tableContinues(previous: ExtractedItem, next: ExtractedItem): boolean {
  const columns: readonly string[] | undefined = previous.tableColumns
  const nextColumns: readonly string[] | undefined = next.tableColumns
  return previous.inferredType === 'table' && next.inferredType === 'table' && normalized(previous.label) === normalized(next.label)
    && columns !== undefined && columns.length > 0 && columns.length === nextColumns?.length
    && columns.every((column, index) => {
      const nextColumn = nextColumns[index]
      return nextColumn !== undefined && normalized(column) === normalized(nextColumn)
    })
}

export function mergePageExtractions(pages: readonly PageExtraction[]): { readonly title?: string; readonly sections: readonly ExtractedSection[] } {
  const sections: ExtractedSection[] = []
  let title: string | undefined
  for (const [pageIndex, page] of pages.entries()) {
    title ??= page.title
    for (const [sectionIndex, section] of page.sections.entries()) {
      const items = section.items.map(({ bbox, ...item }): ExtractedItem => ({
        ...item, origins: [{ page: pageIndex + 1, ...(bbox && { bbox }) }],
      }))
      const previous = sections.at(-1)
      const last = previous?.items.at(-1)
      const first = items[0]
      if (sectionIndex === 0 && previous && last && first && last.origins.at(-1)?.page === pageIndex
        && (!previous.title || !section.title || normalized(previous.title) === normalized(section.title)) && tableContinues(last, first)) {
        sections[sections.length - 1] = { ...previous, items: [...previous.items.slice(0, -1), { ...last, origins: [...last.origins, ...first.origins] }, ...items.slice(1)] }
      } else {
        sections.push({ ...(section.title && { title: section.title }), items })
      }
    }
  }
  return { ...(title && { title }), sections }
}
