import { v } from '@oxog/vld'
import { nodeIdSchema, pageIdSchema, textSchema } from './validators.js'

const segment: v.Schema<string | number, unknown, unknown> = v.union([v.string(), v.number().int().min(0)])
const path = v.array<string | number>(segment)
const change = {
  kind: v.literal(['added', 'removed', 'changed']),
  moved: v.boolean(),
  paths: v.array(path),
  label: textSchema.exactOptional(),
}

export const formSchemaDiffSchema = v.strictObject({
  nodes: v.array(v.strictObject({ ...change, id: nodeIdSchema, key: v.string().exactOptional() })),
  pages: v.array(v.strictObject({ ...change, id: pageIdSchema, position: v.number().int().min(1) })),
  settings: v.array(path),
})
export const formVersionDiffSchema = v.strictObject({
  before: v.number().int().min(1),
  after: v.number().int().min(1),
  changes: formSchemaDiffSchema,
})

export type FormSchemaDiff = v.infer<typeof formSchemaDiffSchema>
export type FormVersionDiff = v.infer<typeof formVersionDiffSchema>
