import { v } from '@oxog/vld'
import { dataKeySchema } from '@wrongform/kernel'

export const datasetIdSchema = v.string().regex(/^ds_[0-9A-HJKMNP-TV-Z]{26}$/u)
const name = v.string().trim().min(1).max(120)
const column = v.strictObject({ key: dataKeySchema, label: name, type: v.enum(['string', 'number', 'boolean', 'date']) })
const columns = v.array(column).min(1).max(64)
  .refine(items => new Set(items.map(item => item.key)).size === items.length, 'Column keys must be distinct.')
const time = v.iso.datetime()

export const createDatasetSchema = v.strictObject({ key: dataKeySchema, name, columns, rowKeyColumn: dataKeySchema })
export const updateDatasetSchema = v.strictObject({
  name: name.exactOptional(), columns: columns.exactOptional(), rowKeyColumn: dataKeySchema.exactOptional(),
  archived: v.literal(false).exactOptional(),
})
export const datasetSchema = createDatasetSchema.extend({
  id: datasetIdSchema, activeVersion: v.number().int().min(0), rowCount: v.number().int().min(0).max(100_000),
  archivedAt: time.nullable(), createdAt: time, updatedAt: time,
})
export const datasetPageSchema = v.strictObject({ items: v.array(datasetSchema), nextCursor: v.string().nullable() })
