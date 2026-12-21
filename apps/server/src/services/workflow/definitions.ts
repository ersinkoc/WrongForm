import { v } from '@oxog/vld'
import { can, migrateSchema, newId, WfError } from '@wrongform/kernel'
import type { SqlExecutor, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import {
  workflowDefinitionSchema, workflowDraftSchema as detail, workflowIdSchema, workflowListSchema as listing,
  workflowNameSchema as name, workflowSummarySchema as summary,
  workflowVersionDetailSchema, workflowVersionListSchema, workflowVersionSummarySchema,
} from '@wrongform/workflow-engine'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { requireFormPermission, withFormReadScope, withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { activeWorkflowConditions } from '../scripts/workflow-conditions.js'
import { checkWorkflowPublication } from './validation.js'
import { activeWorkflowWebhook, registeredWebhookConfig } from './webhook-action.js'
import { activeSlackWorkflowChannel } from '../notify/slack-delivery.js'
import type { SlackDelivery } from '../notify/slack-delivery.js'
import { activeTeamsWorkflowChannel } from '../notify/teams-delivery.js'
import type { TeamsDelivery } from '../notify/teams-delivery.js'
import { workflowSummaryFields } from './action-summary.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { checkRevision, etagHeader, ifMatch, recordTag } from '../tenancy/record-revision.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const collection = '/api/v1/forms/{id}/workflows'
const item = `${collection}/{workflowId}` as const
const history = `${item}/versions` as const
const historyVersion = v.string().regex(/^[1-9][0-9]{0,9}$/u)
  .refine(value => Number(value) <= 2_147_483_647, 'Invalid workflow version')
const versionRow = workflowVersionSummarySchema.extend({ publishedAt: v.date() })
const versionDetailRow = workflowVersionDetailSchema.extend({ publishedAt: v.date() })
const versionColumns = 'v.version, v.published_at AS "publishedAt"'
const versionScope = `
  FROM core.workflow_versions v JOIN core.workflows w ON w.tenant_id = v.tenant_id AND w.id = v.workflow_id
  WHERE v.tenant_id = $1 AND w.form_id = $2 AND v.workflow_id = $3
`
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

export function createWorkflowDefinitionRoutes(kernel: TenantManagementKernel & Pick<WrongformKernel, 'registries'>,
  content?: Pick<TenantContentRouter, 'read' | 'write'>, slack?: SlackDelivery, teams?: TeamsDelivery): readonly HttpRoute[] {
  const writeScope = withFormScope(kernel, content)
  const readScope = withFormReadScope(kernel, content)
  return [{
    path: collection, method: 'get', operationId: 'listFormWorkflows', summary: 'List workflows for a form',
    authentication: 'required', parameters: [formId, ...paging], responses: { 200: { description: 'Workflow page', schema: listing } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, 'workflows', workflowIdSchema)
      const rows = await readScope(async (tx, scope, authority) => {
        await loadForm(tx, scope, id, 'workflows:manage', false, authority)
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
    const result = await writeScope(async (tx, scope, authority) => {
      await loadForm(tx, scope, id, 'workflows:manage', true, authority)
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
      const result = await readScope(async (tx, scope, authority) => {
        await loadForm(tx, scope, id, 'workflows:manage', false, authority)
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
    const result = await writeScope(async (tx, scope, authority) => {
      await loadForm(tx, scope, id, 'workflows:manage', false, authority)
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
  }), {
    path: history, method: 'get', operationId: 'listFormWorkflowVersions', summary: 'List published workflow versions',
    authentication: 'required', parameters: [formId, workflowId, ...paging],
    responses: { 200: { description: 'Published workflow version summaries', schema: workflowVersionListSchema } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const target = workflowIdSchema.parse(params.workflowId)
      const collection = `workflow-versions/${id}/${target}`
      const { limit, after } = pagination(request, collection, historyVersion)
      const versions = await readScope(async (tx, scope, authority) => {
        await loadForm(tx, scope, id, 'workflows:manage', false, authority)
        await loadWorkflow(tx, scope.tenantId, id, target)
        return tx.query(`SELECT ${versionColumns} ${versionScope}
          AND ($4::integer IS NULL OR v.version < $4) ORDER BY v.version DESC LIMIT $5
        `, [scope.tenantId, id, target, after, limit + 1])
      })
      const records = versions.map(row => {
        const { version, publishedAt } = versionRow.parse(row)
        return { id: String(version), value: { version, publishedAt: publishedAt.toISOString() } }
      })
      const { items, nextCursor } = page(collection, records, limit)
      return jsonResponse({ items: items.map(item => item.value), nextCursor }, 200, noStore)
    },
  }, {
    path: `${history}/{version}`, method: 'get', operationId: 'getFormWorkflowVersion', summary: 'Read an immutable workflow version',
    authentication: 'required', parameters: [formId, workflowId, { in: 'path', name: 'version', required: true, schema: historyVersion }],
    responses: { 200: { description: 'Published workflow definition', schema: workflowVersionDetailSchema } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const target = workflowIdSchema.parse(params.workflowId)
      const version = Number(historyVersion.parse(params.version))
      const stored = await readScope(async (tx, scope, authority) => {
        await loadForm(tx, scope, id, 'workflows:manage', false, authority)
        const [row] = await tx.query(`SELECT ${versionColumns}, v.definition ${versionScope} AND v.version = $4`,
          [scope.tenantId, id, target, version])
        if (!row) throw new WfError('workflow.not_found', 'The published workflow version was not found')
        return versionDetailRow.parse(row)
      })
      return jsonResponse({ ...stored, publishedAt: stored.publishedAt.toISOString() }, 200, noStore)
    },
  }, jsonBodyRoute({
    path: `${item}/publish`, method: 'post', operationId: 'publishFormWorkflow', summary: 'Publish an immutable workflow version',
    authentication: 'required', parameters: [formId, workflowId, ifMatch], body: v.strictObject({}), maxBodyBytes: 1_024,
    responses: { 201: { description: 'Workflow version published', schema: detail, headers: etagHeader } },
  }, async ({ request, params }) => {
    const id = formIdSchema.parse(params.id)
    const target = workflowIdSchema.parse(params.workflowId)
    const result = await writeScope(async (tx, scope, authority) => {
      const form = await loadForm(tx, scope, id, 'workflows:manage', true, authority)
      const current = await loadWorkflow(tx, scope.tenantId, id, target, true)
      checkRevision(request, current.etag)
      if (current.detail.status === 'archived' || form.status === 'archived') {
        throw new WfError('conflict.workflow_archived', 'The form or workflow is archived')
      }
      const [source] = await tx.query(`
        SELECT COALESCE(v.schema, f.draft_schema) AS schema
        FROM core.forms f LEFT JOIN core.form_versions v
          ON v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.id = f.current_version_id
        WHERE f.tenant_id = $1 AND f.id = $2
      `, [scope.tenantId, id])
      const parsed = migrateSchema(source?.schema)
      if (!parsed.success) throw new WfError('db.invalid_form_schema', 'The form schema is not available')
      const installed = await effectivePluginInstallations(authority, scope.tenantId)
      const conditions = await activeWorkflowConditions(tx, scope.tenantId)
      const checked = checkWorkflowPublication(current.detail.draft, parsed.data, kernel.registries, new Set(installed.keys()), conditions)
      if (!checked.success) throw new WfError('validation.workflow_publication', 'The workflow has publication issues', {
        issues: checked.error.map(issue => ({ ...issue, path: [...issue.path], message: issue.code })),
      })
      if (Object.values(checked.data.steps).some(step => step.type === 'workflow-core-steps/generate-document')) {
        requireFormPermission(scope, 'submissions:read', form.workspaceId)
        requireFormPermission(scope, 'documents:read', form.workspaceId)
        requireFormPermission(scope, 'documents:generate', form.workspaceId)
      }
      if (Object.values(checked.data.steps).some(step => step.type === 'workflow-core-steps/ai-classify')) {
        requireFormPermission(scope, 'submissions:read', form.workspaceId)
        if (!can(scope.permissions, 'ai:use')) throw new WfError('auth.forbidden', 'AI permission is required in this organization')
      }
      for (const step of Object.values(checked.data.steps)) {
        if (step.type === 'workflow-core-steps/notify' && (step.config.channel === 'email' || step.config.channel === 'slack' || step.config.channel === 'teams')) {
          requireFormPermission(scope, 'submissions:read', form.workspaceId)
          if (step.config.channel === 'slack') {
            if (!can(scope.permissions, 'plugins:manage')) throw new WfError('auth.forbidden', 'Plugin management permission is required')
            if (!await activeSlackWorkflowChannel(slack, authority, scope.tenantId)) {
              const message = 'Configure the organization Slack channel before publishing this workflow'
              throw new WfError('validation.workflow_publication', message, {
                issues: [{ code: 'workflow.slack_unavailable', path: ['steps', step.id, 'config', 'channel'], message }],
              })
            }
          }
          if (step.config.channel === 'teams') {
            if (!can(scope.permissions, 'plugins:manage')) throw new WfError('auth.forbidden', 'Plugin management permission is required')
            if (!await activeTeamsWorkflowChannel(teams, authority, scope.tenantId)) {
              const message = 'Configure the organization Teams channel before publishing this workflow'
              throw new WfError('validation.workflow_publication', message, {
                issues: [{ code: 'workflow.teams_unavailable', path: ['steps', step.id, 'config', 'channel'], message }],
              })
            }
          }
        }
        if (step.type !== 'workflow-core-steps/webhook') continue
        requireFormPermission(scope, 'submissions:read', form.workspaceId)
        if (!can(scope.permissions, 'webhooks:manage')) throw new WfError('auth.forbidden', 'Webhook management permission is required')
        const webhook = registeredWebhookConfig.safeParse(step.config).data
        if (!webhook || !await activeWorkflowWebhook(tx, scope.tenantId, id, webhook.url)) {
          throw new WfError('validation.workflow_publication', 'Choose an active registered webhook for this form', {
            issues: [{ code: 'workflow.registered_webhook_required', path: ['steps', step.id, 'config', 'url'],
              message: 'Choose an active registered webhook for this form' }],
          })
        }
        if (webhook.payload) {
          const fields = workflowSummaryFields(parsed.data)
          if (Object.keys(webhook.payload).some(key => !fields.has(key))) {
            throw new WfError('validation.workflow_publication', 'Choose available non-sensitive webhook fields', {
              issues: [{ code: 'workflow.webhook_field_unavailable', path: ['steps', step.id, 'config', 'payload'],
                message: 'Choose available non-sensitive webhook fields' }],
            })
          }
        }
      }
      const version = (current.detail.currentVersion ?? 0) + 1
      await tx.query(`
        INSERT INTO core.workflow_versions (tenant_id, workflow_id, version, definition, published_by, script_lock)
        VALUES ($1,$2,$3,$4::jsonb,$5,$6::jsonb)
      `, [scope.tenantId, target, version, { ...checked.data }, scope.actor.id, checked.scriptLock])
      const [value] = await tx.query(`
        UPDATE core.workflows SET status = 'published', current_version = $4, revision = revision + 1
        WHERE tenant_id = $1 AND form_id = $2 AND id = $3 RETURNING ${detailColumns}
      `, [scope.tenantId, id, target, version])
      await tx.emit('workflow.published', { formId: id, version }, { subject: { type: 'workflow', id: target } })
      return read(value)
    })
    return jsonResponse(result.detail, 201, { ...noStore, ETag: result.etag })
  }), {
    path: item, method: 'delete', operationId: 'archiveFormWorkflow', summary: 'Archive a workflow',
    authentication: 'required', parameters: [formId, workflowId, ifMatch],
    responses: { 200: { description: 'Archived workflow', schema: detail, headers: etagHeader } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const target = workflowIdSchema.parse(params.workflowId)
      const result = await writeScope(async (tx, scope, authority) => {
        await loadForm(tx, scope, id, 'workflows:manage', false, authority)
        const current = await loadWorkflow(tx, scope.tenantId, id, target, true)
        checkRevision(request, current.etag)
        if (current.detail.status === 'archived') return current
        const [value] = await tx.query(`
          UPDATE core.workflows SET status = 'archived', revision = revision + 1
          WHERE tenant_id = $1 AND form_id = $2 AND id = $3 RETURNING ${detailColumns}
        `, [scope.tenantId, id, target])
        await tx.emit('workflow.archived', { formId: id }, { subject: { type: 'workflow', id: target } })
        return read(value)
      })
      return jsonResponse(result.detail, 200, { ...noStore, ETag: result.etag })
    },
  }]
}
