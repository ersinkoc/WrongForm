import { v } from '@oxog/vld'
import { blockFragmentSchema, pluginIdSchema, textSchema } from '@wrongform/kernel'
export { draftCheckIssueSchema as checkIssueSchema, draftCheckResultSchema as checkResultSchema } from '@wrongform/builder-core'

export const nodeKindSchema = v.enum(['field', 'display', 'section', 'repeat'])
const id = v.string().min(1)
export const jsonObjectSchema: v.Schema<Record<string, unknown>, unknown, unknown> = v.json(v.record(v.string(), v.unknown()))
const aiFieldSchema = v.strictObject({ description: v.string(), propsHint: v.string().exactOptional() })
const fields = v.strictObject({
  id, kind: nodeKindSchema, version: v.number().int().positive(), category: v.string(), icon: v.string(),
  label: textSchema, propsSchema: jsonObjectSchema, defaultProps: jsonObjectSchema, ai: aiFieldSchema,
  pii: v.boolean().exactOptional(),
})
const validators = v.strictObject({
  id, kind: v.enum(['local', 'remote']), paramsSchema: jsonObjectSchema, messageKey: v.string().exactOptional(),
  source: v.literal('tenant').exactOptional(),
})
const functions = v.strictObject({ id, name: v.string(), signature: jsonObjectSchema })
const blocks = v.strictObject({
  id, source: v.enum(['plugin', 'tenant']), label: textSchema, fragment: blockFragmentSchema,
  description: v.string().exactOptional(), category: v.string().exactOptional(), version: v.number().int().positive().exactOptional(),
})
export const builderCatalogSchema = v.strictObject({
  lintPlugins: v.array(pluginIdSchema).exactOptional(),
  panelPlugins: v.array(pluginIdSchema).exactOptional(),
  fields: v.array(fields), validators: v.array(validators), functions: v.array(functions), blocks: v.array(blocks),
})
