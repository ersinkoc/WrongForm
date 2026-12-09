import { v } from '@oxog/vld'
import { conditionSchema, submissionAssigneeIdSchema, submissionBulkResultSchema as result, submissionTagsSchema } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionBatchLimit as batchLimit, submissionIdsSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { submissionMetadataColumns, submissionMetadataRow, validateSubmissionAssignee, validateSubmissionStatus, writeSubmissionChanges } from './metadata.js'
import type { Metadata, MetadataChange } from './metadata.js'
import { currentSubmissionQueryCatalog } from './query-catalog.js'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from './query-compiler.js'

type BulkKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
const bulkShape = v.strictObject({
  formId: formIdSchema,
  ids: submissionIdsSchema.exactOptional(), filter: conditionSchema.exactOptional(),
  action: v.enum(['setStatus', 'assign', 'addTags', 'removeTags']),
  params: v.unknown(),
})
const bulk: v.Schema<v.infer<typeof bulkShape>, unknown, unknown> = bulkShape
  .refine(input => (input.ids === undefined) !== (input.filter === undefined), 'Choose response IDs or a filter.')
const status = v.strictObject({ status: v.string().min(1).max(64) })
const assignment = v.strictObject({ assigneeId: submissionAssigneeIdSchema.nullable() })
const tagParams = v.strictObject({ tags: submissionTagsSchema.min(1) })
type Input = v.infer<typeof bulk>

function invalid(message: string): never {
  throw new WfError('validation.submission_bulk', message)
}

async function changeFor(authority: SqlExecutor, scope: FormScope, workspaceId: string, input: Input,
  statuses: readonly { readonly key: string }[]): Promise<(item: Metadata) => MetadataChange | undefined> {
  switch (input.action) {
    case 'setStatus': {
      const { status: next } = status.parse(input.params)
      validateSubmissionStatus(next, statuses, 'validation.submission_bulk')
      return item => item.status === next ? undefined : { type: 'status_changed', data: { from: item.status, to: next } }
    }
    case 'assign': {
      const { assigneeId } = assignment.parse(input.params)
      await validateSubmissionAssignee(authority, scope.tenantId, workspaceId, assigneeId, 'validation.submission_bulk')
      return item => item.assigneeId === assigneeId ? undefined : { type: 'assigned', data: { assigneeId } }
    }
    case 'addTags':
    case 'removeTags': {
      const { tags: labels } = tagParams.parse(input.params)
      const unique = [...new Set(labels)]
      return item => {
        const added = input.action === 'addTags' ? unique.filter(tag => !item.tags.includes(tag)) : []
        const removed = input.action === 'removeTags' ? unique.filter(tag => item.tags.includes(tag)) : []
        if (item.tags.length + added.length > 32) return invalid('A response can have at most 32 tags')
        return added.length + removed.length > 0 ? { type: 'tagged', data: { added, removed } } : undefined
      }
    }
  }
}

async function lockSelection(tx: SqlExecutor, scope: FormScope, input: Input,
  catalog: Awaited<ReturnType<typeof currentSubmissionQueryCatalog>>['catalog']) {
  const prefix = [scope.tenantId, input.formId]
  const matched = input.ids ? { where: 's.id = ANY($3::text[])', parameters: [...prefix, input.ids] }
    : compileSubmissionQuery(input.filter ? { filter: input.filter } : {}, catalog, prefix)
  const rows = await tx.query(`
    SELECT ${submissionMetadataColumns}
    FROM core.submissions s
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.deleted_at IS NULL AND (${matched.where})
    ORDER BY s.id LIMIT ${batchLimit + 1} FOR UPDATE OF s
  `, matched.parameters)
  if (input.ids && rows.length !== input.ids.length) throw new WfError('submissions.not_found', 'A selected response was not found')
  if (rows.length > batchLimit) return invalid('Narrow the selection to at most 200 responses')
  return rows.map(item => submissionMetadataRow.parse(item))
}

export function createSubmissionBulkRoute(kernel: BulkKernel, content?: Pick<TenantContentRouter, 'write'>): HttpRoute {
  const withScope = withFormScope(kernel, content)
  return jsonBodyRoute({
    path: '/api/v1/submissions/bulk', method: 'post', operationId: 'updateSubmissionsInBulk', summary: 'Update response metadata',
    authentication: 'required', body: bulk, maxBodyBytes: 32_768,
    responses: { 200: { description: 'Matched and changed response counts', schema: result } },
  }, async (_request, input) => {
    const changed = await withScope(async (tx, scope, authority) => {
      await setSubmissionQueryTimeout(tx)
      const form = await loadForm(tx, scope, input.formId, 'submissions:edit')
      if (tx !== authority) await requireFormWorkspace(authority, scope, 'submissions:edit', form.workspaceId, true)
      const { catalog, statuses } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, form.id, form.currentVersionId, authority)
      const change = await changeFor(authority, scope, form.workspaceId, input, statuses)
      const matching = await lockSelection(tx, scope, input, catalog)
      let updated = 0
      for (const row of matching) {
        const next = change(row)
        if (!next) continue
        await writeSubmissionChanges(tx, scope, form.id, row, [next])
        updated++
      }
      return { matched: matching.length, updated }
    })
    return jsonResponse(result.parse(changed), 200, { 'Cache-Control': 'no-store' })
  })
}
