import { v } from '@oxog/vld'

export const fieldPrintTableSchema = v.strictObject({
  rows: v.array(v.strictObject({ label: v.string(), values: v.array(v.string()) })).min(1),
})

export type FieldPrintTable = v.infer<typeof fieldPrintTableSchema>

export const fieldPrintValueSchema: v.Schema<string | FieldPrintTable, unknown, unknown> = v.union([v.string(), fieldPrintTableSchema])
export type FieldPrintValue = v.infer<typeof fieldPrintValueSchema>
