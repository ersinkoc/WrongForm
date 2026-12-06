import { v } from '@oxog/vld'

export const fieldPrintTableSchema = v.strictObject({
  rows: v.array(v.strictObject({ label: v.string(), values: v.array(v.string()) })).min(1),
})

export type FieldPrintTable = v.infer<typeof fieldPrintTableSchema>

const fieldPrintChecklistSchema = v.strictObject({ items: v.array(v.strictObject({ label: v.string(), checked: v.boolean() })).min(1) })
export type FieldPrintChecklist = v.infer<typeof fieldPrintChecklistSchema>

export const fieldPrintValueSchema: v.Schema<string | FieldPrintTable | FieldPrintChecklist, unknown, unknown> =
  v.union([v.string(), fieldPrintTableSchema, fieldPrintChecklistSchema])
export type FieldPrintValue = v.infer<typeof fieldPrintValueSchema>
