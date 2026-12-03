import { v } from '@oxog/vld'
import { dataKeySchema } from '@wrongform/schema'

const date = v.iso.datetime({ offset: true })
export const datasetColumn = v.strictObject({ key: dataKeySchema, label: v.string(), type: v.enum(['string', 'number', 'boolean', 'date']) })
export const datasetRecord = v.strictObject({
  id: v.string(), key: dataKeySchema, name: v.string(), columns: v.array(datasetColumn), rowKeyColumn: dataKeySchema,
  activeVersion: v.number().int().min(0), rowCount: v.number().int().min(0),
  createdAt: date, updatedAt: date, archivedAt: date.nullable(),
})
export const datasetPage = v.strictObject({ items: v.array(datasetRecord), nextCursor: v.string().nullable() })

export type DatasetColumn = v.infer<typeof datasetColumn>
export type DatasetRecord = v.infer<typeof datasetRecord>
export type DatasetCreate = Pick<DatasetRecord, 'key' | 'name' | 'columns' | 'rowKeyColumn'>
export type DatasetUpdate = Partial<Omit<DatasetCreate, 'key'>>

const datasetRow = v.strictObject({ rowKey: v.string(), data: v.record(v.union([v.string(), v.number(), v.boolean(), v.null()])) })
export const datasetRowsPage = v.strictObject({ version: v.number().int().min(0), items: v.array(datasetRow), nextCursor: v.string().nullable() })
export type DatasetRow = v.infer<typeof datasetRow>
export type DatasetRowsPage = v.infer<typeof datasetRowsPage>
export type DatasetImportMode = 'replace' | 'upsert'
export type DatasetImportFormat = 'csv' | 'json'
