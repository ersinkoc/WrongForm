import { v } from '@oxog/vld'
import { draftCheckIssueSchema, formIdSchema, revisionSchema } from '@wrongform/builder-core'
import { formSchema, pluginIdSchema, versionSchema } from '@wrongform/kernel'

const notes = v.string().max(2000).refine(value => !value.includes('\0'), 'Notes cannot contain a null character.')
export const publishFormSchema = v.strictObject({
  notes: notes.exactOptional(), expectedDraftRev: revisionSchema.exactOptional(),
})
export const formPublicationSchema = v.strictObject({
  id: v.string().regex(/^fv_[0-9A-HJKMNP-TV-Z]{26}$/u), formId: formIdSchema, version: v.number().int().positive(),
  draftRev: revisionSchema, schema: formSchema, schemaHash: v.string().regex(/^[a-f0-9]{64}$/u),
  pluginLock: v.record(pluginIdSchema, versionSchema), notes: notes.nullable(), publishedBy: v.string(),
  publishedAt: v.iso.datetime({ offset: true }), warnings: v.array(draftCheckIssueSchema),
})
export type FormPublicationInput = v.infer<typeof publishFormSchema>
