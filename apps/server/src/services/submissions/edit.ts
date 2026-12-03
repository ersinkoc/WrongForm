import { v } from '@oxog/vld'
import { patchSubmissionSchema, submissionMetadataSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { maxRespondentSubmissionBytes } from '../../api/schemas/respondent.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import { readSubmissionEditScope } from './edit-scope.js'
import {
  submissionMetadataColumns, submissionTag, validateSubmissionAssignee, validateSubmissionStatus, versionedSubmissionMetadataRow, writeSubmissionChanges,
} from './metadata.js'
import type { MetadataChange, SubmissionValueEdit } from './metadata.js'
import { currentSubmissionQueryCatalog } from './query-catalog.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'
import { validateEditedSubmissionFiles } from './submission-files.js'
import { createSubmissionValueValidation } from './submission-validation.js'
import { submissionValueChanges } from './value-changes.js'

const currentRow = versionedSubmissionMetadataRow.extend({ formId: formIdSchema, workspaceId: v.string(), versionId: v.string().nullable() })
const invalid = 'validation.submission_metadata'

async function loadEditable(tx: SqlExecutor, scope: FormScope, id: string, request: Request, lock: boolean) {
  await setSubmissionQueryTimeout(tx)
  const workspaces = allowedFormWorkspaces(scope, 'submissions:edit')
  const [stored] = await tx.query(`
    SELECT ${submissionMetadataColumns}, s.updated_at AS "updatedAt", s.revision::text AS revision,
      f.id AS "formId", f.workspace_id AS "workspaceId",
      f.current_version_id AS "versionId"
    FROM core.submissions s JOIN core.forms f ON f.tenant_id = s.tenant_id AND f.id = s.form_id AND f.deleted_at IS NULL
    JOIN core.workspaces w ON w.tenant_id = f.tenant_id AND w.id = f.workspace_id AND w.archived_at IS NULL
    WHERE s.tenant_id = $1 AND s.id = $2 AND s.deleted_at IS NULL AND ($3::text[] IS NULL OR w.id = ANY($3))
    ${lock ? 'FOR UPDATE OF s' : ''}
  `, [scope.tenantId, id, workspaces])
  if (!stored) throw new WfError('submissions.not_found', 'The response was not found')
  const { formId, workspaceId, versionId, updatedAt, ...metadata } = currentRow.parse(stored)
  const current = { ...metadata, updatedAt: updatedAt.toISOString() }
  checkRevision(request, submissionTag(current))
  return { formId, workspaceId, versionId, current }
}

export function createSubmissionMetadataRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin' | 'hooks'>,
  database?: Pick<DatabasePools, 'withTenant'>): HttpRoute {
  const withScope = withFormScope(kernel)
  const validate = createSubmissionValueValidation(kernel, database)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}', method: 'patch', operationId: 'updateSubmissionMetadata', summary: 'Update a response’s values and metadata',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    body: patchSubmissionSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    responses: { 200: { description: 'Updated response metadata and revision', schema: submissionMetadataSchema, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = submissionIdSchema.parse(params.id)
    const values = input.values
    const prepared = values && await withScope(async (tx, scope) => {
      const { formId } = await loadEditable(tx, scope, id, request, false)
      return { ...await readSubmissionEditScope(tx, scope.tenantId, formId, id, kernel), actor: scope.actor }
    })
    let edit: SubmissionValueEdit | undefined
    if (prepared && values) {
      const { originalValues, respondent, timezone, enabled, datasets, actor } = prepared
      const validated = await validate({ ...originalValues, ...values }, respondent, timezone, enabled, request.signal, datasets, actor)
      validateEditedSubmissionFiles(respondent, originalValues, validated.values)
      const changed = submissionValueChanges(respondent.form.schema, originalValues, validated.values)
      if (changed.length) edit = { values: validated.values, changes: changed }
    }
    const result = await withScope(async (tx, scope) => {
      const { formId, workspaceId, versionId, current } = await loadEditable(tx, scope, id, request, true)
      if (prepared) {
        const latest = await readSubmissionEditScope(tx, scope.tenantId, formId, id, kernel)
        if (latest.stamp !== prepared.stamp) throw new WfError('conflict.stale', 'The response context has changed')
      }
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
      return changes.length || edit ? writeSubmissionChanges(tx, scope, formId, current, changes, edit) : current
    })
    const { revision, ...representation } = result
    return jsonResponse(submissionMetadataSchema.parse(representation), 200, { 'Cache-Control': 'no-store', ETag: submissionTag({ id, revision }) })
  })
}
