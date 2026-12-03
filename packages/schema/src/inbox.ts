import { v } from '@oxog/vld'
import { queryFieldSchema } from './query.js'
import { formSchema, formSettingsSchema, pluginIdSchema, textSchema } from './validators.js'

const formIdSchema = v.string().regex(/^frm_[0-9A-HJKMNP-TV-Z]{26}$/u)
const versionIdSchema = v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u)
const fileIdSchema = v.string().regex(/^fil_[0-9A-HJKMNP-TV-Z]{26}$/u)
export const queryKinds = ['number', 'text', 'email', 'boolean', 'date', 'timestamp', 'tags', 'textList', 'json'] as const
export type QueryKind = (typeof queryKinds)[number]

export const submissionIdSchema = v.string().regex(/^sub_[0-9A-HJKMNP-TV-Z]{1,26}$/u)
export const submissionSummarySchema = v.strictObject({
  id: submissionIdSchema, formId: formIdSchema, versionId: versionIdSchema,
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
  form: v.strictObject({ id: formIdSchema, title: v.string(), statuses: formSettingsSchema.shape.statuses }),
})


export const submissionEventIdSchema = v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{1,26}$/u)
const responseRecord = v.record(v.string(), v.unknown())
export const submissionEventSchema = v.strictObject({
  id: submissionEventIdSchema, type: v.string(), actor: responseRecord, data: responseRecord, createdAt: v.iso.datetime(),
})
export const submissionAttachmentSchema = v.strictObject({
  fileId: fileIdSchema, name: v.string(), mime: v.string(), size: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  status: v.enum(['clean', 'quarantined', 'rejected']),
})
const publication = v.strictObject({
  id: versionIdSchema, version: v.number().int().positive(), schema: formSchema, pluginLock: v.record(pluginIdSchema, v.string().min(1)),
})
export const submissionDetailSchema = submissionSummarySchema.extend({
  values: responseRecord, meta: responseRecord, publication, files: v.array(submissionAttachmentSchema),
  events: v.array(submissionEventSchema), nextEventCursor: v.string().nullable(),
})

export type SubmissionSummary = v.infer<typeof submissionSummarySchema>
export type SubmissionListItem = v.infer<typeof submissionListItemSchema>
export type SubmissionQueryField = v.infer<typeof submissionQueryFieldSchema>
export type SubmissionsPage = v.infer<typeof submissionsPageSchema>
export type SubmissionDetail = v.infer<typeof submissionDetailSchema>
export type SubmissionEvent = v.infer<typeof submissionEventSchema>
export type SubmissionAttachment = v.infer<typeof submissionAttachmentSchema>
