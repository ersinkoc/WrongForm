import { v } from '@oxog/vld'
import { digitizeFieldType } from '@wrongform/kernel'
import type { PageExtraction } from './page-extraction.js'

const text = v.string().trim().min(1)
const coordinate = v.number().int().min(0).max(1_000)
const box = v.array(coordinate).min(4).max(4)
  .refine(([left, top, right, bottom]) => left !== undefined && top !== undefined && right !== undefined && bottom !== undefined
    && left < right && top < bottom, 'Expected left, top, right and bottom coordinates in reading order.')

const fieldDetails = {
  label: text, type: digitizeFieldType, section: text.exactOptional(), hint: text.exactOptional(),
  required: v.boolean().exactOptional(), options: v.array(text).exactOptional(),
  tableColumns: v.array(text).exactOptional(), boxes: v.number().int().positive().exactOptional(),
}
const validTableColumns = ({ type, tableColumns }: { type: string; tableColumns?: readonly string[] | undefined }) =>
  type === 'table' || tableColumns === undefined
const visualField = v.strictObject({ ...fieldDetails, box: box.nullable() })
  .refine(validTableColumns, 'Set columns only for table items.')
const textField = v.strictObject({ ...fieldDetails, box: v.literal(null) })
  .refine(validTableColumns, 'Set columns only for table items.')

export const visualPageReply = v.strictObject({ title: v.string().trim(), fields: v.array(visualField) })
export const textPageReply = v.strictObject({ title: v.string().trim(), fields: v.array(textField) })

export function toPageExtraction({ title, fields }: v.infer<typeof visualPageReply>): PageExtraction {
  const sections: PageExtraction['sections'] = []
  for (const { section, type, box, ...item } of fields) {
    const previous = sections.at(-1)
    const [left = 0, top = 0, right = 0, bottom = 0] = box ?? []
    const bbox = box ? { x: left / 1_000, y: top / 1_000, w: (right - left) / 1_000, h: (bottom - top) / 1_000 } : undefined
    const field = { ...item, inferredType: type, ...(bbox && { bbox }) }
    if (previous && previous.title === section) previous.items.push(field)
    else sections.push({ ...(section && { title: section }), items: [field] })
  }
  return { ...(title && { title }), sections }
}
