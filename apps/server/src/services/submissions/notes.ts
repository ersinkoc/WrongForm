import { createSubmissionNoteSchema, submissionNoteReceiptSchema } from '@wrongform/builder-core/query'
import { newId, WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { canonicalJsonHash } from '../canonical-json.js'
import { allowedFormWorkspaces, withFormScope } from '../forms/form-access.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'

export function createSubmissionNoteRoute(kernel: Pick<WrongformKernel, 'events' | 'requests'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/notes', method: 'post', operationId: 'addSubmissionNote', summary: 'Add a team note to a response',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, idempotencyKey],
    body: createSubmissionNoteSchema, maxBodyBytes: 32_768,
    responses: { 201: { description: 'Note receipt', schema: submissionNoteReceiptSchema } },
  }, async ({ request, params }, { text }) => {
    const submissionId = submissionIdSchema.parse(params.id)
    const receipt = await withScope(async (tx, scope) => {
      await setSubmissionQueryTimeout(tx)
      const { tenantId, actor, now } = scope
      const workspaces = allowedFormWorkspaces(scope, 'submissions:comment')
      const [row] = await tx.query(`
        SELECT s.id FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
        JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
        WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
        FOR SHARE OF s
      `, [tenantId, submissionId, workspaces])
      if (!row) throw new WfError('submissions.not_found', 'The response was not found')
      return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'submission.note.create' }, request.headers.get('idempotency-key'),
        [submissionId, canonicalJsonHash({ text })], submissionNoteReceiptSchema, async () => {
          const id = newId('evt')
          await tx.query(`INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
            VALUES ($1,$2,$3,'note',$4::jsonb,$5::jsonb,$6)`, [id, tenantId, submissionId, { type: actor.kind, id: actor.id }, { text }, now])
          await tx.emit('submission.note_added', { noteId: id }, { subject: { type: 'submission', id: submissionId } })
          return { id, createdAt: now.toISOString() }
        })
    })
    return jsonResponse(receipt, 201, { 'Cache-Control': 'no-store' })
  })
}
