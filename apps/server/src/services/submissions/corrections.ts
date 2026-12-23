import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import type { Text } from '@wrongform/builder-core'
import { createSubmissionCorrectionSchema, submissionCorrectionReceiptSchema } from '@wrongform/builder-core/query'
import { digestOpaqueToken, newId, WfError } from '@wrongform/kernel'
import type { InstallationKeySource, OutboxTransaction, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { checkRevision, ifMatch } from '../tenancy/record-revision.js'
import { registerEditLocation } from './edit-location.js'
import { readSubmissionCorrectionScope } from './edit-scope.js'
import type { EditScope } from './edit-scope.js'
import { submissionTag } from './metadata.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'
import { createSubmissionCorrectionToken } from './submission-edit-token.js'
import { isSubmissionFileField } from './submission-files.js'
import { hasVerifiedResponseEmail } from './verified-email.js'

const correctionWindowMs = 7 * 86_400_000
const original = v.strictObject({ formId: formIdSchema, revision: v.string(), workspaceId: v.string(), verifiedRecipient: v.boolean() })

export const openCorrectionWorkflowReview = `EXISTS (
    SELECT 1 FROM core.workflow_tasks wt JOIN core.workflow_runs wr
      ON wr.tenant_id = wt.tenant_id AND wr.id = wt.run_id
    WHERE wt.tenant_id = c.tenant_id AND wt.id = c.workflow_task_id AND wt.kind = 'review' AND wt.status = 'open'
      AND wt.assignee_type = 'email' AND wt.assignee_id = s.verified_email_hash
      AND wr.submission_id = c.submission_id AND wr.status IN ('running', 'waiting')
      AND (wt.due_at IS NULL OR wt.due_at > statement_timestamp())
      AND NOT EXISTS (SELECT 1 FROM core.workflow_run_inputs i
        WHERE i.tenant_id = wr.tenant_id AND i.run_id = wr.id
          AND i.input_key IN ('cancel', 'task:' || wt.token_id))
  )`

export function correctionFields({ respondent }: Pick<EditScope, 'respondent'>) {
  const { schema } = respondent.form
  const locked = new Set(respondent.session.lockedKeys)
  const fields = new Map<string, Text>()
  for (const node of nodesInScope(schema.nodes, schema.pages.flatMap(page => page.children))) {
    if (node.kind !== 'field' && node.kind !== 'repeat') continue
    if (locked.has(node.key) || node.logic?.readonly === true || node.logic?.readonly === 'true' || node.logic?.value !== undefined
      || isSubmissionFileField(node.type)) continue
    fields.set(node.key, node.label ?? { [schema.settings.defaultLocale]: node.key })
  }
  return fields
}

interface NewCorrection {
  readonly tenantId: string
  readonly submissionId: string
  readonly note: string
  readonly fieldKeys: readonly string[] | null
  readonly now: Date
  readonly actor: { readonly type: string, readonly id?: string }
  readonly workflowTaskId?: string
  readonly dueAt?: string
}

export function createSubmissionCorrectionWriter(masterKey: InstallationKeySource) {
  const createToken = createSubmissionCorrectionToken(masterKey)
  return async (tx: OutboxTransaction, input: NewCorrection, authority: SqlExecutor = tx) => {
    const { tenantId, submissionId, now, note, fieldKeys, actor, workflowTaskId, dueAt } = input
    const id = newId('cor')
    const expiresAt = new Date(Math.min(now.getTime() + correctionWindowMs, dueAt ? Date.parse(dueAt) : Infinity))
    const token = createToken(tenantId, submissionId, id)
    if (tx !== authority) await registerEditLocation(authority, tenantId, token)
    const digest = digestOpaqueToken(token)
    await tx.query(`INSERT INTO core.submission_correction_requests
      (id, tenant_id, submission_id, note, field_keys, token_digest, created_at, expires_at, workflow_task_id)
      VALUES ($1,$2,$3,$4,$5::text[],$6,$7,$8,$9)`, [id, tenantId, submissionId, note, fieldKeys, digest, now, expiresAt, workflowTaskId ?? null])
    await tx.query(`INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
      VALUES ($1,$2,$3,'correction_requested',$4::jsonb,$5::jsonb,$6)`,
    [newId('evt'), tenantId, submissionId, actor, { correctionId: id }, now])
    await tx.emit('core.notify_correction_requested', { correctionId: id }, { subject: { type: 'submission', id: submissionId } })
    return { id, createdAt: now.toISOString(), expiresAt: expiresAt.toISOString() }
  }
}

export function createSubmissionCorrectionRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'isCurrentPlugin'>,
  masterKey: InstallationKeySource, content?: Pick<TenantContentRouter, 'write'>): HttpRoute {
  const withScope = withFormScope(kernel, content)
  const writeCorrection = createSubmissionCorrectionWriter(masterKey)
  const createToken = createSubmissionCorrectionToken(masterKey)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/request-changes', method: 'post', operationId: 'requestSubmissionCorrection',
    summary: 'Request changes from the original verified respondent', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch, { ...idempotencyKey, required: true }],
    body: createSubmissionCorrectionSchema, maxBodyBytes: 32_768,
    responses: { 201: { description: 'Correction request queued', schema: submissionCorrectionReceiptSchema },
      404: { description: 'Response not found in the actor’s workspace' }, 409: { description: 'Stale response or missing verified recipient' },
      422: { description: 'Invalid note, selected keys or idempotency key' } },
  }, async ({ request, params }, input) => {
    const submissionId = submissionIdSchema.parse(params.id)
    const key = idempotencyKey.schema.safeParse(request.headers.get('idempotency-key'))
    if (!key.success) throw new WfError('validation.idempotency_key', 'A valid idempotency key is required')
    const receipt = await withScope(async (tx, scope, authority) => {
      await setSubmissionQueryTimeout(tx)
      const { tenantId, actor, now } = scope
      const workspaces = allowedFormWorkspaces(scope, 'submissions:edit')
      const [row] = await tx.query(`
        SELECT s.form_id AS "formId", s.revision::text AS revision, f.workspace_id AS "workspaceId",
          (${hasVerifiedResponseEmail}) AS "verifiedRecipient"
        FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
        JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
        WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND s.anonymized_at IS NULL
          AND ($3::text[] IS NULL OR w.id = ANY($3))
        FOR SHARE OF s
      `, [tenantId, submissionId, workspaces])
      if (!row) throw new WfError('submissions.not_found', 'The response was not found')
      const { formId, revision, workspaceId, verifiedRecipient } = original.parse(row)
      if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:edit', workspaceId, true)
      const created = await replayCreation(tx, { tenantId, actorId: actor.id, operation: 'submission.correction.create' }, key.data,
        [submissionId, canonicalJsonHash(input)], submissionCorrectionReceiptSchema, async () => {
          checkRevision(request, submissionTag({ id: submissionId, revision }))
          if (!verifiedRecipient) throw new WfError('conflict.correction_recipient', 'This response has no verified email address')
          const record = await readSubmissionCorrectionScope(tx, tenantId, formId, submissionId, kernel, authority)
          const keys = correctionFields(record)
          if (keys.size === 0 || input.fieldKeys?.some(field => !keys.has(field))) {
            throw new WfError('validation.correction_fields', 'Choose editable fields from the original publication')
          }
          return writeCorrection(tx, { tenantId, submissionId, now, note: input.note, fieldKeys: input.fieldKeys,
            actor: { type: actor.kind, id: actor.id } })
        })
      if (tx !== authority) await registerEditLocation(authority, tenantId, createToken(tenantId, submissionId, created.id))
      return created
    })
    return jsonResponse(receipt, 201, { 'Cache-Control': 'no-store' })
  })
}
