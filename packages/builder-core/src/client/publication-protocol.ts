import { v } from '@oxog/vld'
import { formVersionDetailSchema, formVersionIdentity, formVersionSnapshot } from '@wrongform/sdk'
import { draftCheckIssueSchema, revisionSchema } from './draft-protocol.js'

const notes = v.string().max(2000).refine(value => !value.includes('\0'), 'Notes cannot contain a null character.')
export const publishFormSchema = v.strictObject({
  notes: notes.exactOptional(), expectedDraftRev: revisionSchema.exactOptional(),
})
export const restoreFormSchema = v.strictObject({ versionId: formVersionDetailSchema.shape.id, expectedDraftRev: revisionSchema })
export const formRestoreResultSchema = v.strictObject({ rev: revisionSchema, restored: v.boolean() })
export type FormRestoreInput = v.infer<typeof restoreFormSchema>
export const formPublicationSchema = formVersionIdentity.extend({ ...formVersionSnapshot, notes: notes.nullable(), warnings: v.array(draftCheckIssueSchema) })
export { formVersionDetailSchema, formVersionSummary, formVersionsSchema } from '@wrongform/sdk'
const pathSegment: v.Schema<string | number, unknown, unknown> = v.union([v.string(), v.number()])
const problemIssueSchema = v.strictObject({ code: v.string().min(1), path: v.array<string | number>(pathSegment), message: v.string() })
type ProblemIssue = v.infer<typeof problemIssueSchema>
interface PublicationProblem {
  readonly status: 422
  readonly code: string
  readonly issues?: readonly ProblemIssue[] | undefined
}
const partOfProblem: v.Schema<PublicationProblem, unknown, unknown> = v.object({
  status: v.literal(422), code: v.string(), issues: v.array<ProblemIssue>(problemIssueSchema).exactOptional(),
})
export type FormPublicationInput = v.infer<typeof publishFormSchema>
export type FormPublicationResponse = v.infer<typeof formPublicationSchema> | PublicationProblem
export const formPublicationResponse: v.Schema<FormPublicationResponse, unknown, unknown> = v.union([formPublicationSchema, partOfProblem])
