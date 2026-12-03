import { v } from '@oxog/vld'
import { conditionSchema } from '@wrongform/builder-core/query'
import { can, newId, readTenantPermissions, WfError } from '@wrongform/kernel'
import type { OutboxTransaction, SqlExecutor, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { submissionIdSchema } from '../../api/schemas/submissions.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { currentSubmissionQueryCatalog } from './query-catalog.js'
import { compileSubmissionQuery, setSubmissionQueryTimeout } from './query-compiler.js'

type BulkKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>
const batchLimit = 200
const ids = v.array(submissionIdSchema).min(1).max(batchLimit)
  .refine(items => new Set(items).size === items.length, 'Choose distinct responses.')
const bulkShape = v.strictObject({
  formId: formIdSchema,
  ids: ids.exactOptional(), filter: conditionSchema.exactOptional(),
  action: v.enum(['setStatus', 'assign', 'addTags', 'removeTags']),
  params: v.unknown(),
})
const bulk: v.Schema<v.infer<typeof bulkShape>, unknown, unknown> = bulkShape
  .refine(input => (input.ids === undefined) !== (input.filter === undefined), 'Choose response IDs or a filter.')
const status = v.strictObject({ status: v.string().min(1).max(64) })
const assignment = v.strictObject({ assigneeId: v.string().regex(/^usr_[0-9A-HJKMNP-TV-Z]{26}$/u).nullable() })
const tags = v.array(v.string().trim().min(1).max(64).refine(tag => !tag.includes('\0'), 'Invalid tag.')).max(32)
const tagParams = v.strictObject({ tags: tags.min(1) })
const metadata = v.strictObject({ id: submissionIdSchema, status: v.string(), assigneeId: v.string().nullable(), tags: v.array(v.string()) })
const result = v.strictObject({ matched: v.number().int().nonnegative(), updated: v.number().int().nonnegative() })

type Input = v.infer<typeof bulk>
type Metadata = v.infer<typeof metadata>
type Change =
  | { readonly type: 'status_changed'; readonly data: { readonly from: string; readonly to: string } }
  | { readonly type: 'assigned'; readonly data: { readonly assigneeId: string | null } }
  | { readonly type: 'tagged'; readonly data: { readonly added: string[]; readonly removed: string[] } }

function invalid(message: string): never {
  throw new WfError('validation.submission_bulk', message)
}

async function changeFor(tx: SqlExecutor, scope: FormScope, workspaceId: string, input: Input,
  statuses: readonly { readonly key: string }[]): Promise<(item: Metadata) => Change | undefined> {
  switch (input.action) {
    case 'setStatus': {
      const { status: next } = status.parse(input.params)
      if (!statuses.some(item => item.key === next)) return invalid('Select a status from the current publication')
      return item => item.status === next ? undefined : { type: 'status_changed', data: { from: item.status, to: next } }
    }
    case 'assign': {
      const { assigneeId } = assignment.parse(input.params)
      if (assigneeId !== null) {
        const permissions = await readTenantPermissions(tx, assigneeId, scope.tenantId)
        if (!permissions || !can(permissions, 'submissions:read', { workspaceId })) return invalid('Choose a workspace member who can read responses')
      }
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
    SELECT s.id, s.status, s.assignee_id AS "assigneeId", s.tags
    FROM core.submissions s
    JOIN core.form_versions fv ON fv.tenant_id = s.tenant_id AND fv.form_id = s.form_id AND fv.id = s.form_version_id
    WHERE s.tenant_id = $1 AND s.form_id = $2 AND s.deleted_at IS NULL AND (${matched.where})
    ORDER BY s.id LIMIT ${batchLimit + 1} FOR UPDATE OF s
  `, matched.parameters)
  if (input.ids && rows.length !== input.ids.length) throw new WfError('submissions.not_found', 'A selected response was not found')
  if (rows.length > batchLimit) return invalid('Narrow the selection to at most 200 responses')
  return rows.map(item => metadata.parse(item))
}

async function applyChange(tx: OutboxTransaction, scope: FormScope, formId: string, row: Metadata, change: Change) {
  const status = change.type === 'status_changed' ? change.data.to : row.status
  const assignee = change.type === 'assigned' ? change.data.assigneeId : row.assigneeId
  const nextTags = change.type === 'tagged'
    ? [...row.tags.filter(tag => !change.data.removed.includes(tag)), ...change.data.added] : row.tags
  const [updated] = await tx.query(`
    UPDATE core.submissions SET status = $4, assignee_id = $5, tags = $6::text[], updated_at = clock_timestamp()
    WHERE tenant_id = $1 AND form_id = $2 AND id = $3 AND deleted_at IS NULL RETURNING updated_at
  `, [scope.tenantId, formId, row.id, status, assignee, nextTags])
  if (!updated) throw new WfError('submissions.not_found', 'The response was not found')
  await tx.query(`
    INSERT INTO core.submission_events (id, tenant_id, submission_id, type, actor, data, created_at)
    VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)
  `, [newId('evt'), scope.tenantId, row.id, change.type, { type: scope.actor.kind, id: scope.actor.id }, change.data,
    v.date().parse(updated.updated_at)])
  await tx.emit('submission.' + change.type, change.data, { subject: { type: 'submission', id: row.id } })
}

export function createSubmissionBulkRoute(kernel: BulkKernel): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/submissions/bulk', method: 'post', operationId: 'updateSubmissionsInBulk', summary: 'Update response metadata',
    authentication: 'required', body: bulk, maxBodyBytes: 32_768,
    responses: { 200: { description: 'Matched and changed response counts', schema: result } },
  }, async (_request, input) => {
    const changed = await withScope(async (tx, scope) => {
      await setSubmissionQueryTimeout(tx)
      const form = await loadForm(tx, scope, input.formId, 'submissions:edit')
      const { catalog, statuses } = await currentSubmissionQueryCatalog(tx, kernel, scope.tenantId, form.id, form.currentVersionId)
      const change = await changeFor(tx, scope, form.workspaceId, input, statuses)
      const matching = await lockSelection(tx, scope, input, catalog)
      let updated = 0
      for (const row of matching) {
        const next = change(row)
        if (!next) continue
        await applyChange(tx, scope, form.id, row, next)
        updated++
      }
      return { matched: matching.length, updated }
    })
    return jsonResponse(result.parse(changed), 200, { 'Cache-Control': 'no-store' })
  })
}
