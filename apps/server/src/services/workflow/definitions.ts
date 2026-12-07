import { v } from '@oxog/vld'
import { newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor } from '@wrongform/kernel'
import {
  workflowDefinitionSchema, workflowDraftSchema as detail, workflowIdSchema, workflowListSchema as listing,
  workflowNameSchema as name, workflowSummarySchema as summary,
} from '@wrongform/workflow-engine'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const collection = '/api/v1/forms/{id}/workflows'
const item = `${collection}/{workflowId}` as const
const create = v.strictObject({ name })
const update = v.strictObject({ name, draft: workflowDefinitionSchema })
const row = detail.extend({ revision: v.string().regex(/^[1-9][0-9]{0,18}$/u) })

const formId: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const workflowId: HttpParameter = { in: 'path', name: 'workflowId', required: true, schema: workflowIdSchema }
const noStore = { 'Cache-Control': 'no-store' }
const listColumns = 'id, name, status, current_version AS "currentVersion"'
const detailColumns = listColumns + ', draft, revision::text AS revision'

function read(raw: unknown) {
  if (!raw) throw new WfError('workflow.not_found', 'The workflow was not found')
  const { revision, ...detail } = row.parse(raw)
  return { detail, etag: recordTag(['workflow', detail.id, revision]) }
}

const blank = {
  version: 1, trigger: { kind: 'manual' }, start: 'st_start', steps: {},
  settings: { allowCancel: true, tracking: { enabled: false, showSteps: 'none' } },
} as const

async function loadWorkflow(tx: SqlExecutor, tenantId: string, form: string, id: string, lock = false) {
  const [workflow] = await tx.query(`
    SELECT ${detailColumns} FROM core.workflows
    WHERE tenant_id = $1 AND form_id = $2 AND id = $3 ${lock ? 'FOR UPDATE' : ''}
  `, [tenantId, form, id])
  return read(workflow)
}

export function createWorkflowDefinitionRoutes(kernel: TenantManagementKernel): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  return [{
    path: collection, method: 'get', operationId: 'listFormWorkflows', summary: 'List workflows for a form',
    authentication: 'required', parameters: [formId, ...paging], responses: { 200: { description: 'Workflow page', schema: listing } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, 'workflows', workflowIdSchema)
      const rows = await withScope(async (tx, scope) => {
        await loadForm(tx, scope, id, 'workflows:manage')
        return tx.query(`
          SELECT ${listColumns} FROM core.workflows WHERE tenant_id = $1 AND form_id = $2
            AND ($3::text IS NULL OR id > $3)
          ORDER BY id LIMIT $4
        `, [scope.tenantId, id, after, limit + 1])
      })
      return jsonResponse(page('workflows', rows.map(value => summary.parse(value)), limit), 200, noStore)
    },
  }, jsonBodyRoute({
    path: collection, method: 'post', operationId: 'createFormWorkflow', summary: 'Create a workflow draft',
    authentication: 'required', parameters: [formId, idempotencyKey], body: create, maxBodyBytes: 4_096,
    responses: { 201: { description: 'Workflow draft created', schema: detail, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const result = await withScope(async (tx, scope) => {
      await loadForm(tx, scope, id, 'workflows:manage', true)
      const created = await replayCreation(tx, { tenantId: scope.tenantId, actorId: scope.actor.id, operation: 'workflow.create' },
        request.headers.get('idempotency-key'), [id, input.name], detail, async () => {
          const [value] = await tx.query(`
            INSERT INTO core.workflows (id, tenant_id, form_id, name, draft)
            VALUES ($1,$2,$3,$4,$5::jsonb) RETURNING ${detailColumns}
          `, [newId('wfl'), scope.tenantId, id, input.name, blank])
          return read(value).detail
        })
      return loadWorkflow(tx, scope.tenantId, id, created.id)
    })
    return jsonResponse(result.detail, 201, { ...noStore, ETag: result.etag })
  }), {
    path: item, method: 'get', operationId: 'getFormWorkflow', summary: 'Read a workflow draft',
    authentication: 'required', parameters: [formId, workflowId], responses: { 200: { description: 'Workflow draft', schema: detail, headers: etagHeader } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const target = workflowIdSchema.parse(params.workflowId)
      const result = await withScope(async (tx, scope) => {
        await loadForm(tx, scope, id, 'workflows:manage')
        return loadWorkflow(tx, scope.tenantId, id, target)
      })
      return jsonResponse(result.detail, 200, { ...noStore, ETag: result.etag })
    },
  }, jsonBodyRoute({
    path: item, method: 'put', operationId: 'saveFormWorkflow', summary: 'Save a workflow draft',
    authentication: 'required', parameters: [formId, workflowId, ifMatch], body: update, maxBodyBytes: 1_048_576,
    responses: { 200: { description: 'Workflow draft saved', schema: detail, headers: etagHeader } },
  }, async ({ request, params }, input) => {
    const id = formIdSchema.parse(params.id)
    const target = workflowIdSchema.parse(params.workflowId)
    const result = await withScope(async (tx, scope) => {
      await loadForm(tx, scope, id, 'workflows:manage')
      const current = await loadWorkflow(tx, scope.tenantId, id, target, true)
      checkRevision(request, current.etag)
      if (current.detail.status === 'archived') throw new WfError('conflict.workflow_archived', 'The workflow is archived')
      const [value] = await tx.query(`
        UPDATE core.workflows SET name = $4, draft = $5::jsonb, revision = revision + 1
        WHERE tenant_id = $1 AND form_id = $2 AND id = $3 RETURNING ${detailColumns}
      `, [scope.tenantId, id, target, input.name, { ...input.draft }])
      return read(value)
    })
    return jsonResponse(result.detail, 200, { ...noStore, ETag: result.etag })
  })]
}
