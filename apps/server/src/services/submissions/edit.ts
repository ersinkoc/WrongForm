import { v } from '@oxog/vld'
import { patchSubmissionMetadataSchema, submissionMetadataSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, withFormScope } from '../forms/form-access.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import {
  submissionMetadataColumns, submissionTag, validateSubmissionAssignee, validateSubmissionStatus, versionedSubmissionMetadataRow, writeSubmissionMetadata,
} from './metadata.js'
import type { MetadataChange } from './metadata.js'
import { currentSubmissionQueryCatalog } from './query-catalog.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'

const currentRow = versionedSubmissionMetadataRow.extend({ formId: formIdSchema, workspaceId: v.string(), versionId: v.string().nullable() })
const invalid = 'validation.submission_metadata'

export function createSubmissionMetadataRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}', method: 'patch', operationId: 'updateSubmissionMetadata', summary: 'Update a response’s status, assignee and tags',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    body: patchSubmissionMetadataSchema, maxBodyBytes: 16_384,
    responses: { 200: { description: 'Updated response metadata and revision', schema: submissionMetadataSchema, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = submissionIdSchema.parse(params.id)
    const result = await withScope(async (tx, scope) => {
      await setSubmissionQueryTimeout(tx)
      const workspaces = allowedFormWorkspaces(scope, 'submissions:edit')
      const [stored] = await tx.query(`
        SELECT ${submissionMetadataColumns}, s.updated_at AS "updatedAt", s.revision::text AS revision,
          f.id AS "formId", f.workspace_id AS "workspaceId",
          f.current_version_id AS "versionId"
        FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
        JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
        WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
        FOR UPDATE OF s
      `, [scope.tenantId, id, workspaces])
      if (!stored) throw new WfError('submissions.not_found', 'The response was not found')
      const { formId, workspaceId, versionId, updatedAt, ...metadata } = currentRow.parse(stored)
      const current = { ...metadata, updatedAt: updatedAt.toISOString() }
      checkRevision(request, submissionTag(current))
      const changes: MetadataChange[] = []
      if (input.status !== undefined && input.status !== current.status) {
        const { statuses } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, formId, versionId)
        validateSubmissionStatus(input.status, statuses, invalid)
        changes.push({ type: 'status_changed', data: { from: current.status, to: input.status } })
      }
      if (input.assigneeId !== undefined && input.assigneeId !== current.assigneeId) {
        await validateSubmissionAssignee(tx, scope.tenantId, workspaceId, input.assigneeId, invalid)
        changes.push({ type: 'assigned', data: { assigneeId: input.assigneeId } })
      }
      if (input.tags) {
        const selected = new Set(input.tags)
        const added = input.tags.filter(tag => !current.tags.includes(tag))
        const removed = current.tags.filter(tag => !selected.has(tag))
        if (added.length || removed.length) changes.push({ type: 'tagged', data: { added, removed } })
      }
      return changes.length ? writeSubmissionMetadata(tx, scope, formId, current, changes) : current
    })
    const { revision, ...representation } = result
    return jsonResponse(submissionMetadataSchema.parse(representation), 200, { 'Cache-Control': 'no-store', ETag: submissionTag({ id, revision }) })
  })
}
