import { v } from '@oxog/vld'

const tableShape = v.strictObject({
  /** Heads one column per value. Without it the values of a row share one cell. */
  columns: v.array(v.string()).min(1).exactOptional(),
  rows: v.array(v.strictObject({ label: v.string(), values: v.array(v.string()) })).min(1),
})
export type FieldPrintTable = v.infer<typeof tableShape>
export const fieldPrintTableSchema: v.Schema<FieldPrintTable, unknown, unknown> = tableShape.refine(({ columns, rows }) => !columns || rows.every(row => row.values.length === columns.length), 'Expected one value per column.')

const fieldPrintChecklistSchema = v.strictObject({ items: v.array(v.strictObject({ label: v.string(), checked: v.boolean() })).min(1) })
export type FieldPrintChecklist = v.infer<typeof fieldPrintChecklistSchema>

export const fieldPrintValueSchema: v.Schema<string | FieldPrintTable | FieldPrintChecklist, unknown, unknown> =
  v.union([v.string(), fieldPrintTableSchema, fieldPrintChecklistSchema])
export type FieldPrintValue = v.infer<typeof fieldPrintValueSchema>
