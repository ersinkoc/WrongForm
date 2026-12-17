import { v } from '@oxog/vld'
import { patchSubmissionSchema, submissionEditContextSchema, submissionMetadataSchema } from '@wrongform/builder-core/query'
import type { PatchSubmissionMetadata } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { maxRespondentSubmissionBytes, respondentDatasetSchema, respondentOptionsSchema } from '../../api/schemas/respondent.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import { correctionFields } from './corrections.js'
import { prepareSubmissionEditOptions, resolveSubmissionEditOptions } from './edit-options.js'
import { buildSubmissionEditContext, protectSubmissionEdit, readManagedSubmissionEditScope, validateSubmissionEdit } from './edit-scope.js'
import {
  submissionMetadataColumns, submissionTag, validateSubmissionAssignee, validateSubmissionStatus, versionedSubmissionMetadataRow, writeSubmissionChanges,
} from './metadata.js'
import type { MetadataChange } from './metadata.js'
import type { createProtectedResponseValues } from './protected-values.js'
import { currentSubmissionQueryCatalog } from './query-catalog.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'
import { createSubmissionValueValidation } from './submission-validation.js'

const currentRow = versionedSubmissionMetadataRow.extend({ formId: formIdSchema, workspaceId: v.string(), versionId: v.string().nullable() })
const invalid = 'validation.submission_metadata'
type Protection = ReturnType<typeof createProtectedResponseValues>

export async function loadEditable(tx: SqlExecutor, scope: FormScope, id: string, lock: boolean, authority = tx) {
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
  if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:edit', workspaceId)
  const current = { ...metadata, updatedAt: updatedAt.toISOString() }
  return { formId, workspaceId, versionId, current }
}

export async function prepareSubmissionMetadataChanges(tx: SqlExecutor, authority: SqlExecutor,
  kernel: Pick<WrongformKernel, 'registries' | 'isCurrentPlugin'>, scope: FormScope,
  { formId, workspaceId, versionId, current }: Awaited<ReturnType<typeof loadEditable>>, input: PatchSubmissionMetadata) {
  const changes: MetadataChange[] = []
  if (input.status !== undefined && input.status !== current.status) {
    const { statuses } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, formId, versionId, authority)
    validateSubmissionStatus(input.status, statuses, invalid)
    changes.push({ type: 'status_changed', data: { from: current.status, to: input.status } })
  }
  if (input.assigneeId !== undefined && input.assigneeId !== current.assigneeId) {
    await validateSubmissionAssignee(authority, scope.tenantId, workspaceId, input.assigneeId, invalid)
    changes.push({ type: 'assigned', data: { assigneeId: input.assigneeId } })
  }
  if (input.tags) {
    const selected = new Set(input.tags)
    const added = input.tags.filter(tag => !current.tags.includes(tag))
    const removed = current.tags.filter(tag => !selected.has(tag))
    if (added.length || removed.length) changes.push({ type: 'tagged', data: { added, removed } })
  }
  return changes
}

export function createSubmissionMetadataRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin' | 'hooks'>,
  database?: Pick<DatabasePools, 'withTenant'>, protection?: Protection, content?: Pick<TenantContentRouter, 'read' | 'write'>): HttpRoute {
  const withScope = withFormScope(kernel, content)
  const readScope = withFormReadScope(kernel, content)
  const validationDatabase: typeof database = database && content ? {
    withTenant: (tenantId, run) => database.withTenant(tenantId, authority => content.read(tenantId, authority, run)),
  } : database
  const validate = createSubmissionValueValidation(kernel, validationDatabase)
  const access = protection ? { reader: protection } : {}
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}', method: 'patch', operationId: 'updateSubmissionMetadata', summary: 'Update a response’s values and metadata',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    body: patchSubmissionSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    responses: { 200: { description: 'Updated response metadata and revision', schema: submissionMetadataSchema, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = submissionIdSchema.parse(params.id)
    const values = input.values
    const prepared = values && await readScope(async (tx, scope, authority) => {
      const { formId, workspaceId, current } = await loadEditable(tx, scope, id, false, authority)
      checkRevision(request, submissionTag(current))
      return { ...await readManagedSubmissionEditScope(tx, scope, { formId, workspaceId, id }, kernel, { ...access, authority }), actor: scope.actor }
    })
    const edit = prepared && values ? await validateSubmissionEdit(validate, prepared, values, prepared.actor, request.signal) : undefined
    const result = await withScope(async (tx, scope, authority) => {
      const { formId, workspaceId, versionId, current } = await loadEditable(tx, scope, id, true, authority)
      checkRevision(request, submissionTag(current))
      let preparedEdit = edit
      if (prepared) {
        const latest = await readManagedSubmissionEditScope(tx, scope, { formId, workspaceId, id }, kernel, { ...access, audit: false, authority })
        if (latest.stamp !== prepared.stamp) throw new WfError('conflict.stale', 'The response context has changed')
        if (edit) preparedEdit = await protectSubmissionEdit(tx, id, latest, edit, protection, authority)
      }
      const changes = await prepareSubmissionMetadataChanges(tx, authority, kernel, scope, { formId, workspaceId, versionId, current }, input)
      return changes.length || preparedEdit ? writeSubmissionChanges(tx, scope, formId, current, changes, preparedEdit) : current
    })
    const { revision, ...representation } = result
    return jsonResponse(submissionMetadataSchema.parse(representation), 200, { 'Cache-Control': 'no-store', ETag: submissionTag({ id, revision }) })
  })
}

export function createSubmissionEditContextRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'isCurrentPlugin' | 'listClientBundles'>,
  reader?: Pick<Protection, 'open'>, content?: Pick<TenantContentRouter, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/submissions/{id}/edit-context', method: 'get', operationId: 'getSubmissionEditContext',
    summary: 'Load the original publication and its response editor context', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema },
      { in: 'query', name: 'scriptStatus', required: false, schema: v.literal('1') }],
    responses: { 200: { description: 'Original publication and context', schema: submissionEditContextSchema, headers: etagHeader } },
    async handler({ request, params }) {
      const id = submissionIdSchema.parse(params.id)
      const { record, current } = await withScope(async (tx, scope, authority) => {
        const { formId, workspaceId, current } = await loadEditable(tx, scope, id, false, authority)
        requireFormPermission(scope, 'submissions:read', workspaceId)
        return { record: await readManagedSubmissionEditScope(tx, scope, { formId, workspaceId, id }, kernel, { authority, ...(reader && { reader }) }), current }
      })
      const body = await buildSubmissionEditContext(record, kernel)
      const fields = [...correctionFields(record)].map(([key, label]) => ({ key, label }))
      const correction = { verifiedRecipient: record.verifiedRecipient, fields }
      const usesTenantScripts = new URL(request.url).searchParams.get('scriptStatus') === '1' && record.respondent.scriptLock !== undefined
      return jsonResponse(submissionEditContextSchema.parse({ ...body, correction, ...(usesTenantScripts && { usesTenantScripts: true }) }), 200,
        { 'Cache-Control': 'no-store', ETag: submissionTag(current) })
    },
  }
}

export function createSubmissionEditOptionsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'isCurrentPlugin' | 'registries'>,
  reader?: Pick<Protection, 'open'>, content?: Pick<TenantContentRouter, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/edit-options', method: 'post', operationId: 'readSubmissionEditOptions',
    summary: 'Load options for an active field in the original publication', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    body: respondentDatasetSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'response-edit-options', subject: tenantId + ':' + actor.id, limit: 240, windowMs: 60_000 } : null,
    responses: { 200: { description: 'Options available in the original publication', schema: respondentOptionsSchema } },
  }, async ({ request, params }, input) => {
    const id = submissionIdSchema.parse(params.id)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)])
    const prepared = await withScope(async (tx, scope, authority) => {
      const { formId, workspaceId, current } = await loadEditable(tx, scope, id, false, authority)
      requireFormPermission(scope, 'submissions:read', workspaceId)
      checkRevision(request, submissionTag(current))
      const record = await readManagedSubmissionEditScope(tx, scope, { formId, workspaceId, id }, kernel, { authority, ...(reader && { reader }) })
      const options = await prepareSubmissionEditOptions(tx, kernel.registries, record, input, signal)
      return { options, actor: scope.actor }
    })
    const options = await resolveSubmissionEditOptions(kernel.requests, prepared.options, prepared.actor, signal)
    return jsonResponse(options, 200, { 'Cache-Control': 'no-store' })
  })
}
