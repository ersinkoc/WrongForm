import { v } from '@oxog/vld'
import { queryFieldSchema } from '@wrongform/builder-core/query'
import { textSchema } from '@wrongform/kernel'
import { formVersionDetailSchema } from './form-publication.js'
import { formIdSchema } from './forms.js'
import { queryKinds } from '../../services/submissions/query-fields.js'

export const submissionIdSchema = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{1,26}$/u)
export const submissionSummarySchema = v.strictObject({
  id: submissionIdSchema, formId: formIdSchema, versionId: formVersionDetailSchema.shape.id,
  version: v.number().int().positive(), number: v.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  status: v.string(), createdAt: v.iso.datetime(), updatedAt: v.iso.datetime(),
  assigneeId: v.string().nullable(), tags: v.array(v.string()), respondentEmail: v.string().nullable(),
  meta: v.strictObject({ locale: v.string().nullable(), country: v.string().nullable(), device: v.string().nullable(), source: v.string().nullable() }),
})
export const submissionQueryFieldSchema = v.strictObject({
  field: queryFieldSchema, kind: v.enum(queryKinds), label: textSchema.exactOptional(),
})
export const submissionListItemSchema = submissionSummarySchema.extend({
  cells: v.record(v.string(), v.unknown()), truncatedColumns: v.array(queryFieldSchema),
})
export const submissionsPageSchema = v.strictObject({
  items: v.array(submissionListItemSchema), nextCursor: v.string().nullable(), fields: v.array(submissionQueryFieldSchema),
})
