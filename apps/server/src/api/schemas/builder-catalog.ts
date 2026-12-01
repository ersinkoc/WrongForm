import { v } from '@oxog/vld'
import { blockFragmentSchema, textSchema } from '@wrongform/kernel'
import { revisionSchema } from './drafts.js'

export const nodeKindSchema = v.enum(['field', 'display', 'section', 'repeat'])
const id = v.string().min(1)
export const jsonObjectSchema: v.Schema<Record<string, unknown>, unknown, unknown> = v.json(v.record(v.string(), v.unknown()))
const aiFieldSchema = v.strictObject({ description: v.string(), propsHint: v.string().exactOptional() })
const fields = v.strictObject({
  id, kind: nodeKindSchema, version: v.number().int().positive(), category: v.string(), icon: v.string(),
  label: textSchema, propsSchema: jsonObjectSchema, defaultProps: jsonObjectSchema, ai: aiFieldSchema,
})
const validators = v.strictObject({
  id, kind: v.enum(['local', 'remote']), paramsSchema: jsonObjectSchema, messageKey: v.string().exactOptional(),
})
const functions = v.strictObject({ id, name: v.string(), signature: jsonObjectSchema })
const blocks = v.strictObject({
  id, source: v.enum(['plugin', 'tenant']), label: textSchema, fragment: blockFragmentSchema,
  description: v.string().exactOptional(), category: v.string().exactOptional(), version: v.number().int().positive().exactOptional(),
})
export const builderCatalogSchema = v.strictObject({
  fields: v.array(fields), validators: v.array(validators), functions: v.array(functions), blocks: v.array(blocks),
})

const pathSegment: v.Schema<string | number, unknown, unknown> = v.union([v.string(), v.number()])
export const checkIssueSchema = v.strictObject({
  code: v.string().min(1), severity: v.enum(['error', 'warning']), path: v.array<string | number>(pathSegment),
  message: v.string().exactOptional(), start: v.number().int().min(0).exactOptional(), end: v.number().int().min(0).exactOptional(),
  cycle: v.array(v.string()).exactOptional(),
})
export const checkResultSchema = v.strictObject({ rev: revisionSchema, valid: v.boolean(), issues: v.array(checkIssueSchema) })
