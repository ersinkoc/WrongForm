import { v } from '@oxog/vld'
import { formSchema, pluginIdSchema } from '@wrongform/schema'
import { formVersionIdentity, formVersionSummary } from '@wrongform/sdk'
import { draftCheckIssueSchema, revisionSchema } from './draft-protocol.js'

const notes = v.string().max(2000).refine(value => !value.includes('\0'), 'Notes cannot contain a null character.')
export const publishFormSchema = v.strictObject({
  notes: notes.exactOptional(), expectedDraftRev: revisionSchema.exactOptional(),
})
const snapshot = {
  schema: formSchema, schemaHash: v.string().regex(/^[a-f0-9]{64}$/u), pluginLock: v.record(pluginIdSchema, v.string().min(1)),
}
export const formPublicationSchema = formVersionIdentity.extend({ ...snapshot, notes: notes.nullable(), warnings: v.array(draftCheckIssueSchema) })
export const formVersionDetailSchema = formVersionSummary.extend(snapshot)
export { formVersionSummary, formVersionsSchema } from '@wrongform/sdk'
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
