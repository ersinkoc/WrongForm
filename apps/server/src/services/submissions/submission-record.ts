import { v } from '@oxog/vld'
import { submissionSummarySchema } from '../../api/schemas/submissions.js'

export const submissionSummaryColumns = (includeRespondentEmail = true) => `
  s.id, s.form_id AS "formId", s.form_version_id AS "versionId", fv.version,
  s.number::float8 AS number, s.status, s.created_at AS "createdAt", s.updated_at AS "updatedAt",
  s.assignee_id AS "assigneeId", s.tags, ${includeRespondentEmail ? 's.respondent_email' : 'NULL::text'} AS "respondentEmail",
  jsonb_build_object('locale', s.meta->>'locale', 'country', s.meta->>'country',
    'device', s.meta->>'device', 'source', s.meta->>'source', 'timeLimit', s.meta->>'timeLimit') AS meta`

export const submissionSummaryRow = submissionSummarySchema.extend({ createdAt: v.date(), updatedAt: v.date() })

export function serializeSubmissionSummary({ createdAt, updatedAt, ...record }: v.infer<typeof submissionSummaryRow>) {
  return { ...record, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() }
}
