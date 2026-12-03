import { v } from '@oxog/vld'
import { patchSubmissionSchema, submissionEditContextSchema, submissionMetadataSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { DatabasePools, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { maxRespondentSubmissionBytes, respondentDatasetSchema, respondentOptionsSchema } from '../../api/schemas/respondent.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { dataSourceDefinition } from '../builder-catalog/contributions.js'
import { respondentDatasetOptions, unknownDatasetSource } from '../datasets/respondent-options.js'
import { allowedFormWorkspaces, requireFormPermission, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { lockedRuntimeBundles } from '../respondent/bootstrap.js'
import { executeDataSource } from '../respondent/contribution-executors.js'
import { publishedFieldAtPath, unavailableContribution } from '../respondent/published-contributions.js'
import { checkRevision, etagHeader, ifMatch } from '../tenancy/record-revision.js'
import { readSubmissionEditScope } from './edit-scope.js'
import {
  submissionMetadataColumns, submissionTag, validateSubmissionAssignee, validateSubmissionStatus, versionedSubmissionMetadataRow, writeSubmissionChanges,
} from './metadata.js'
import type { MetadataChange, SubmissionValueEdit } from './metadata.js'
import { currentSubmissionQueryCatalog } from './query-catalog.js'
import { setSubmissionQueryTimeout } from './query-compiler.js'
import { createSubmissionEngine } from './submission-engine.js'
import { validateEditedSubmissionFiles } from './submission-files.js'
import { createSubmissionValueValidation } from './submission-validation.js'
import { submissionValueChanges } from './value-changes.js'

const currentRow = versionedSubmissionMetadataRow.extend({ formId: formIdSchema, workspaceId: v.string(), versionId: v.string().nullable() })
const invalid = 'validation.submission_metadata'

async function loadEditable(tx: SqlExecutor, scope: FormScope, id: string, lock: boolean) {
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
      const { formId, current } = await loadEditable(tx, scope, id, false)
      checkRevision(request, submissionTag(current))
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
      const { formId, workspaceId, versionId, current } = await loadEditable(tx, scope, id, true)
      checkRevision(request, submissionTag(current))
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

export function createSubmissionEditContextRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'isCurrentPlugin' | 'listClientBundles'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return {
    path: '/api/v1/submissions/{id}/edit-context', method: 'get', operationId: 'getSubmissionEditContext',
    summary: 'Load the original publication and its response editor context', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }],
    responses: { 200: { description: 'Original publication and context', schema: submissionEditContextSchema, headers: etagHeader } },
    async handler({ params }) {
      const id = submissionIdSchema.parse(params.id)
      const { record, tenantId, current } = await withScope(async (tx, scope) => {
        const { formId, workspaceId, current } = await loadEditable(tx, scope, id, false)
        requireFormPermission(scope, 'submissions:read', workspaceId)
        return { record: await readSubmissionEditScope(tx, scope.tenantId, formId, id, kernel), tenantId: scope.tenantId, current }
      })
      const { form, session, verified } = record.respondent
      const { pluginLock, ...publication } = form
      const plugins = lockedRuntimeBundles(await kernel.listClientBundles(tenantId), pluginLock)
      const body = submissionEditContextSchema.parse({ form: publication, values: record.originalValues,
        session: { id: session.id, nowAnchor: session.nowAnchor.toISOString(), locale: session.locale, timezone: record.timezone },
        lockedKeys: session.lockedKeys, linkContext: session.linkContext, verified, plugins })
      return jsonResponse(body, 200, { 'Cache-Control': 'no-store', ETag: submissionTag(current) })
    },
  }
}

export function createSubmissionEditOptionsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'isCurrentPlugin' | 'registries'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/submissions/{id}/edit-options', method: 'post', operationId: 'readSubmissionEditOptions',
    summary: 'Load options for an active field in the original publication', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: submissionIdSchema }, ifMatch],
    body: respondentDatasetSchema, maxBodyBytes: maxRespondentSubmissionBytes,
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'response-edit-options', subject: tenantId + ':' + actor.id, limit: 240, windowMs: 60_000 } : null,
    responses: { 200: { description: 'Options available in the original publication', schema: respondentOptionsSchema } },
  }, async ({ request, params }, { path, q, values }) => {
    const id = submissionIdSchema.parse(params.id)
    const context = kernel.requests.require()
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5_000)])
    const prepared = await withScope(async (tx, scope) => {
      const { formId, workspaceId, current } = await loadEditable(tx, scope, id, false)
      requireFormPermission(scope, 'submissions:read', workspaceId)
      checkRevision(request, submissionTag(current))
      const { originalValues, respondent, timezone, enabled } = await readSubmissionEditScope(tx, scope.tenantId, formId, id, kernel)
      const { form, session } = respondent
      if (!publishedFieldAtPath(form.schema, path) || session.lockedKeys.some(key => key === path[0])) return unknownDatasetSource()
      const engine = createSubmissionEngine(respondent, kernel.registries, enabled, timezone, { ...originalValues, ...values })
      const projection = engine.prepareDatasetOptions(path)
      if (projection) {
        const options = await respondentDatasetOptions(tx, scope.tenantId, projection, q, signal)
        return { kind: 'dataset', options } as const
      }
      const source = engine.prepareDataSourceOptions(path)
      if (!source) return unknownDatasetSource()
      const definition = dataSourceDefinition(kernel.registries.dataSources.get(source.id))
      if (!definition || !enabled.has(definition.pluginId)) return unavailableContribution()
      const input = definition.paramsSchema.safeParse(source.params)
      if (!input.success) throw new WfError('validation.source_params', 'Invalid parameters for the published data source')
      return { kind: 'plugin', definition, input: input.data, tenantId: scope.tenantId, actor: scope.actor, locale: session.locale } as const
    })
    if (prepared.kind === 'dataset') return jsonResponse(prepared.options, 200, { 'Cache-Control': 'no-store' })
    const { definition, input, tenantId, actor, locale } = prepared
    const options = await kernel.requests.run({ ...context, tenantId, actor, locale },
      () => executeDataSource(definition, input, { tenantId, locale }, signal))
    return jsonResponse(options, 200, { 'Cache-Control': 'no-store' })
  })
}
