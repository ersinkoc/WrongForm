import { v } from '@oxog/vld'
import { queryFieldSchema } from '@wrongform/builder-core/query'
import { textSchema } from '@wrongform/kernel'
import { respondentFileIdSchema } from '../../services/files/tus-protocol.js'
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


export const submissionEventIdSchema = v.string().regex(/^evt_[0-9A-HJKMNP-TV-Z]{1,26}$/u)
const responseRecord = v.record(v.string(), v.unknown())
export const submissionEventSchema = v.strictObject({
  id: submissionEventIdSchema, type: v.string(), actor: responseRecord, data: responseRecord, createdAt: v.iso.datetime(),
})
export const submissionAttachmentSchema = v.strictObject({
  fileId: respondentFileIdSchema, name: v.string(), mime: v.string(), size: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  status: v.enum(['clean', 'quarantined', 'rejected']),
})
const publication = formVersionDetailSchema.pick({ id: true, version: true, schema: true, pluginLock: true })
export const submissionDetailSchema = submissionSummarySchema.extend({
  values: responseRecord, meta: responseRecord, publication, files: v.array(submissionAttachmentSchema),
  events: v.array(submissionEventSchema), nextEventCursor: v.string().nullable(),
})
