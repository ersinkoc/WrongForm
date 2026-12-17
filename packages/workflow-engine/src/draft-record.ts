import { v } from '@oxog/vld'
import { dataKeySchema, nodeIdSchema, optionSchema, textSchema } from '@wrongform/schema'
import { workflowDefinitionSchema, workflowStepSchema } from './definition.js'

export const workflowIdSchema = v.string().regex(/^wfl_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const workflowNameSchema = v.string().trim().min(1).max(120).refine(value => !value.includes('\0'), 'Invalid workflow name.')
export const workflowSummarySchema = v.strictObject({
  id: workflowIdSchema, name: workflowNameSchema, status: v.enum(['draft', 'published', 'archived']),
  currentVersion: v.number().int().positive().nullable(),
})
export const workflowDraftSchema = workflowSummarySchema.extend({ draft: workflowDefinitionSchema })
export const workflowListSchema = v.strictObject({ items: v.array(workflowSummarySchema), nextCursor: v.string().nullable() })

export const workflowVersionSummarySchema = v.strictObject({
  version: v.number().int().positive().max(2_147_483_647), publishedAt: v.iso.datetime({ offset: true }),
})
export const workflowVersionDetailSchema = workflowVersionSummarySchema.extend({ definition: workflowDefinitionSchema })
export const workflowVersionListSchema = v.strictObject({ items: v.array(workflowVersionSummarySchema), nextCursor: v.string().nullable() })

export type WorkflowVersionDetail = v.infer<typeof workflowVersionDetailSchema>
export type WorkflowVersionList = v.infer<typeof workflowVersionListSchema>

export type WorkflowSummary = v.infer<typeof workflowSummarySchema>
export type WorkflowDraft = v.infer<typeof workflowDraftSchema>
export type WorkflowList = v.infer<typeof workflowListSchema>

export const workflowStepCatalogueEntrySchema = v.strictObject({
  type: workflowStepSchema.shape.type,
  label: textSchema,
  icon: v.string().min(1).max(64),
  category: v.enum(['human', 'automatic', 'control']),
  defaultConfig: v.record(v.json<unknown>()),
})
const conditionField = v.strictObject({
  node: v.strictObject({ key: dataKeySchema, label: textSchema.exactOptional() }),
  type: v.enum(['string', 'number', 'boolean', 'list']), options: v.array(optionSchema).exactOptional(),
})
const conditionReference = v.discriminatedUnion('kind', [
  v.strictObject({ kind: v.literal('field'), name: dataKeySchema, nodeId: nodeIdSchema, label: textSchema.exactOptional() }),
  v.strictObject({ kind: v.literal('function'), name: v.string(), signature: v.string(), takesArguments: v.boolean() }),
])
export const workflowStepCatalogueSchema = v.strictObject({
  steps: v.array(workflowStepCatalogueEntrySchema),
  conditionFields: v.array(conditionField).exactOptional(),
  conditionReferences: v.array(conditionReference).exactOptional(),
  fields: v.array(v.strictObject({ key: v.string().min(1), label: textSchema })),
  summaryFields: v.array(v.strictObject({ key: v.string().min(1), label: textSchema })).exactOptional(),
  statuses: v.array(v.strictObject({ key: v.string().min(1), label: textSchema })).exactOptional(),
  members: v.array(v.strictObject({ id: v.string().min(1), name: v.string() })).exactOptional(),
  webhooks: v.array(v.strictObject({ url: v.url(), name: v.string() })).exactOptional(),
  slackAvailable: v.boolean().exactOptional(),
  roles: v.array(v.strictObject({ key: v.string().min(1), name: v.string() })).exactOptional(),
})
export type WorkflowStepCatalogue = v.infer<typeof workflowStepCatalogueSchema>
