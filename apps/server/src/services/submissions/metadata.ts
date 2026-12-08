import { v } from '@oxog/vld'
import { submissionMetadataSchema } from '@wrongform/builder-core/query'
import { newId, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor } from '@wrongform/kernel'
import type { FormScope } from '../forms/form-access.js'
import { recordTag } from '../tenancy/record-revision.js'
import { eligibleSubmissionMembers } from './assignees.js'
import type { SubmissionValueChange } from './value-changes.js'
import type { StoredResponseValues } from './protected-values.js'

export const submissionMetadataColumns = 's.id, s.status, s.assignee_id AS "assigneeId", s.tags'
export const submissionMetadataRow = submissionMetadataSchema.omit({ updatedAt: true })
export const submissionRevisionSchema = v.string().regex(/^[1-9][0-9]{0,18}$/u)
export const versionedSubmissionMetadataRow = submissionMetadataSchema.extend({ updatedAt: v.date(), revision: submissionRevisionSchema })
export type Metadata = v.infer<typeof submissionMetadataRow>
export type MetadataChange =
  | { readonly type: 'status_changed'; readonly data: { readonly from: string; readonly to: string } }
  | { readonly type: 'assigned'; readonly data: { readonly assigneeId: string | null } }
  | { readonly type: 'tagged'; readonly data: { readonly added: string[]; readonly removed: string[] } }

type ValidationCode = 'validation.submission_bulk' | 'validation.submission_metadata'

export function validateSubmissionStatus(next: string, statuses: readonly { readonly key: string }[], code: ValidationCode) {
  if (!statuses.some(item => item.key === next)) throw new WfError(code, 'Select a status from the current publication')
}

export async function validateSubmissionAssignee(tx: SqlExecutor, tenantId: string, workspaceId: string, assigneeId: string | null, code: ValidationCode) {
  if (assigneeId === null) return
  const [eligible] = await eligibleSubmissionMembers(tx, tenantId, workspaceId, { limit: 1, userIds: [assigneeId], permissions: ['submissions:read'] })
  if (!eligible) throw new WfError(code, 'Choose a workspace member who can read responses')
}

export function submissionTag({ id, revision }: { readonly id: string; readonly revision: string }) {
  return recordTag(['submission', id, revision])
}

export interface SubmissionValueEdit {
  readonly values: Readonly<Record<string, unknown>>
  readonly changes: readonly SubmissionValueChange[]
  readonly storage?: StoredResponseValues
  readonly respondentEmail?: string | null
}

type SubmissionChangeScope = Pick<FormScope, 'tenantId'> & { readonly actor: FormScope['actor'] | { readonly kind: 'respondent'; readonly id: string } | { readonly kind: 'system'; readonly id: null } }

export async function writeSubmissionChanges(tx: OutboxTransaction, scope: SubmissionChangeScope, formId: string, row: Metadata,
  changes: readonly MetadataChange[], edit?: SubmissionValueEdit) {
  let { status, assigneeId, tags } = row
  for (const change of changes) {
    switch (change.type) {
      case 'status_changed': status = change.data.to; break
      case 'assigned': assigneeId = change.data.assigneeId; break
      case 'tagged': tags = [...tags.filter(tag => !change.data.removed.includes(tag)), ...change.data.added]; break
    }
  }
  const respondentEmail = edit?.respondentEmail
  const [updated] = await tx.query(`
    UPDATE core.submissions SET status = $4, assignee_id = $5, tags = $6::text[], updated_at = clock_timestamp()
      ${edit ? ', "values" = $7::text::jsonb' : ''}
      ${edit?.storage ? ', encrypted_values = $8::bytea, key_version = $9, protected_email_hashes = COALESCE($10::text[], protected_email_hashes)' : ''}
      ${respondentEmail !== undefined ? ', respondent_email = CASE WHEN verified_email_hash IS NOT NULL THEN respondent_email ELSE $11::core.citext END' : ''}
    WHERE tenant_id = $1 AND form_id = $2 AND id = $3 AND deleted_at IS NULL
      ${edit && !edit.storage ? 'AND encrypted_values IS NULL' : ''}
    RETURNING updated_at, revision::text AS revision
  `, [scope.tenantId, formId, row.id, status, assigneeId, tags,
    ...(edit ? [JSON.stringify(edit.storage?.values ?? edit.values)] : []),
    ...(edit?.storage ? [edit.storage.encryptedValues, edit.storage.keyVersion, edit.storage.protectedEmailHashes ?? null] : []),
    ...(respondentEmail !== undefined ? [respondentEmail] : []),
  ])
  if (!updated) throw new WfError('submissions.not_found', 'The response was not found')
  const updatedAt = v.date().parse(updated.updated_at)
  const actor = { type: scope.actor.kind, id: scope.actor.id }
  async function writeTimeline(type: string, data: Readonly<Record<string, unknown>>) {
    await tx.query(`
      INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
      VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)
    `, [newId('evt'), scope.tenantId, row.id, type, actor, data, updatedAt])
  }
  const subject = { type: 'submission', id: row.id }
  for (const { type, data } of changes) {
    await writeTimeline(type, data)
    await tx.emit('submission.' + type, data, { subject })
  }
  if (edit) {
    await writeTimeline('edited', { changes: edit.changes })
    await tx.emit('submission.updated', { by: scope.actor.kind === 'user' || scope.actor.kind === 'apiKey' ? 'admin' : scope.actor.kind, changedKeys: edit.changes.map(change => change.key) }, { subject })
  }
  return { id: row.id, status, assigneeId, tags, updatedAt: updatedAt.toISOString(), revision: submissionRevisionSchema.parse(updated.revision) }
}
