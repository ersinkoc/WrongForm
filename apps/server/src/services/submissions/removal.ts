import { v } from '@oxog/vld'
import { appendAudit, newId, WfError } from '@wrongform/kernel'
import type { TenantContentRouter } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import { blocksManualRemoval, legalHoldConflict } from '../legal-hold/removal.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { checkRevision, ifMatch } from '../tenancy/record-revision.js'
import { submissionRevisionSchema, submissionTag } from './metadata.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'

const lockedResponse = v.strictObject({ formId: formIdSchema, workspaceId: v.string(), revision: submissionRevisionSchema })

export function createSubmissionRemovalRoute(kernel: TenantManagementKernel, content?: Pick<TenantContentRouter, 'write'>): HttpRoute {
  const withScope = withFormScope(kernel, content)
  return {
    path: '/api/v1/submissions/{id}', method: 'delete', operationId: 'hideSubmission', summary: 'Hide a response from the inbox',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    responses: { 204: { description: 'Response hidden' } },
    async handler({ request, params }) {
      const id = submissionIdSchema.parse(params.id)
      const blocked = await withScope(async (tx, scope, authority) => {
        await setSubmissionQueryTimeout(tx)
        const workspaces = allowedFormWorkspaces(scope, 'submissions:delete')
        const [stored] = await tx.query(`
          SELECT s.form_id AS "formId", f.workspace_id AS "workspaceId", s.revision::text AS revision FROM core.submissions s
          JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
          JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
          WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
          FOR UPDATE OF s
        `, [scope.tenantId, id, workspaces])
        if (!stored) throw new WfError('submissions.not_found', 'The response was not found')
        const { formId, workspaceId, revision } = lockedResponse.parse(stored)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:delete', workspaceId, true)
        checkRevision(request, submissionTag({ id, revision }))
        if (await blocksManualRemoval(tx, authority, scope, formId, id)) return true
        await tx.query(`
          WITH hidden AS (
            UPDATE core.submissions SET deleted_at = statement_timestamp(), updated_at = statement_timestamp()
            WHERE tenant_id = $1 AND form_id = $2 AND id = $3 AND deleted_at IS NULL
            RETURNING tenant_id, id, deleted_at
          )
          INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, created_at)
          SELECT $4, tenant_id, id, 'deleted', $5::jsonb, deleted_at FROM hidden
        `, [scope.tenantId, formId, id, newId('evt'), { type: scope.actor.kind, id: scope.actor.id }])
        const event = await tx.emit('submission.deleted', { formId }, { subject: { type: 'submission', id } })
        await appendAudit(authority, { tenantId: scope.tenantId, actor: event.actor, subject: event.subject, action: event.type,
          data: {}, occurredAt: event.occurredAt, sourceEventId: event.id })
        return false
      })
      if (blocked) throw legalHoldConflict()
      return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
    },
  }
}
