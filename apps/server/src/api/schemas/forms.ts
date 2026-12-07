import { v } from '@oxog/vld'
import { approvedAiFormSchema, formIdSchema } from '@wrongform/builder-core'
import { digitizeJobId } from '@wrongform/kernel'
import { workspaceIdSchema } from './tenant-workspaces.js'
import { templateIdSchema } from './templates.js'

export { formIdSchema }
const recordId = v.string().max(128).regex(/^[A-Za-z0-9_-]+$/u)
const title: v.Schema<string, unknown, unknown> = v.string().trim().min(1).max(200)
  .refine(text => !text.includes('\0'), 'A title cannot contain a null character.')
export const formSlugSchema = v.string().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
export const formStatusSchema = v.enum(['draft', 'published', 'closed', 'archived'])
const date = v.iso.datetime({ offset: true })
export const formMetadataSchema = v.strictObject({
  id: formIdSchema, workspaceId: workspaceIdSchema, slug: formSlugSchema, title, status: formStatusSchema,
  draftRev: v.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  currentVersionId: v.string().nullable(), themeId: recordId.nullable(), createdBy: v.string(),
  createdAt: date, updatedAt: date,
})
export const formListRecordSchema = formMetadataSchema.extend({ currentVersion: v.number().int().positive().nullable() })
export const formsPageSchema = v.strictObject({ items: v.array(formListRecordSchema), nextCursor: v.string().nullable() })
export const formWorkspaceOptionSchema = v.strictObject({ id: workspaceIdSchema, name: v.string() })
export const formWorkspaceOptionsSchema = v.strictObject({
  items: v.array(formWorkspaceOptionSchema), nextCursor: v.string().nullable(),
})
export const readableFormWorkspaceSchema = formWorkspaceOptionSchema.extend({ parentId: workspaceIdSchema.nullable() })
export const readableFormWorkspacesSchema = v.strictObject({ items: v.array(readableFormWorkspaceSchema), nextCursor: v.string().nullable() })
const source = v.union([
  v.strictObject({ blank: v.literal(true) }),
  v.strictObject({ templateId: templateIdSchema }),
  v.strictObject({ importSchema: v.json() }),
  v.strictObject({ aiProposal: approvedAiFormSchema }),
  v.strictObject({ digitizeJobId }),
])
const formDestination = { title, workspaceId: workspaceIdSchema }
export const createFormSchema = v.strictObject({ ...formDestination, from: source.exactOptional() })
export const duplicateFormSchema = v.strictObject(formDestination)
export const updateFormSchema = v.strictObject({
  title: title.exactOptional(), slug: formSlugSchema.exactOptional(), workspaceId: workspaceIdSchema.exactOptional(),
  themeId: recordId.nullable().exactOptional(),
})
