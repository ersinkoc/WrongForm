import { v } from '@oxog/vld'
import { can, migrateSchema, runtimeConfigSchema } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { ruleFields, ruleReferences } from '@wrongform/builder-core'
import type { EngineRegistry } from '@wrongform/engine'
import { submissionAssigneeIdSchema, submissionAssigneeSchema } from '@wrongform/builder-core/query'
import { workflowStepCatalogueEntrySchema, workflowStepCatalogueSchema } from '@wrongform/workflow-engine'
import type { WorkflowStepCatalogue } from '@wrongform/workflow-engine'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { enabledFields, enabledFunctions, engineFields } from '../builder-catalog/contributions.js'
import { withFormReadScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { effectivePluginInstallations } from '../plugins/effective-installations.js'
import { eligibleSubmissionMembers, memberSearchSchema } from '../submissions/assignees.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { workflowSummaryFields } from './action-summary.js'
import { activeSlackWorkflowChannel } from '../notify/slack-delivery.js'
import type { SlackDelivery } from '../notify/slack-delivery.js'

const registeredStep = v.object({
  label: workflowStepCatalogueEntrySchema.shape.label, icon: workflowStepCatalogueEntrySchema.shape.icon,
  category: workflowStepCatalogueEntrySchema.shape.category,
  fullName: workflowStepCatalogueEntrySchema.shape.type, configSchema: runtimeConfigSchema, defaultConfig: v.unknown(),
  enter: v.custom<(context: unknown) => unknown>(candidate => typeof candidate === 'function'),
})

export function workflowPalette(contributions: readonly unknown[], rawForm: unknown, engine?: EngineRegistry): WorkflowStepCatalogue {
  const steps: WorkflowStepCatalogue['steps'] = []
  for (const contribution of contributions) {
    const maybe = registeredStep.safeParse(contribution)
    if (!maybe.success) continue
    const { fullName, label, icon, category, configSchema, defaultConfig } = maybe.data
    const config = configSchema.safeParse(defaultConfig)
    if (!config.success) continue
    const entry = workflowStepCatalogueEntrySchema.safeParse({ type: fullName, label, icon, category, defaultConfig: config.data })
    if (entry.success) steps.push(entry.data)
  }
  const form = migrateSchema(rawForm)
  const fields: WorkflowStepCatalogue['fields'] = []
  if (form.success) {
    for (const node of Object.values(form.data.nodes)) {
      if (node.kind === 'field') fields.push({ key: node.key, label: node.label ?? { [form.data.settings.defaultLocale]: node.key } })
    }
  }
  const conditions = form.success && engine ? {
    conditionFields: ruleFields(form.data, undefined, engine)?.map(({ node, type, options }) => ({
      type, ...(options && { options: [...options] }), node: { key: node.key, ...(node.label && { label: node.label }) },
    })) ?? [],
    conditionReferences: ruleReferences(form.data, undefined, engine).filter(item => item.kind !== 'context'),
  } : {}
  return { ...conditions, steps: steps.sort((left, right) => left.type.localeCompare(right.type, 'en')), fields,
    ...(form.success && { summaryFields: [...workflowSummaryFields(form.data)].map(([key, label]) => ({ key, label })),
      statuses: form.data.settings.statuses.map(({ key, label }) => ({ key, label })) }) }
}

export function createWorkflowCatalogueRoute(kernel: TenantManagementKernel & Pick<WrongformKernel, 'registries'>,
  content?: Pick<TenantContentReader, 'read'>, slack?: SlackDelivery): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/forms/{id}/workflow-steps', method: 'get', operationId: 'listFormWorkflowSteps',
    summary: 'List enabled workflow steps and form fields', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    responses: { 200: { description: 'Workflow step and field catalogue', schema: workflowStepCatalogueSchema } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const result = await withScope(async (tx, scope, authority) => {
        const { workspaceId } = await loadForm(tx, scope, id, 'workflows:manage', false, authority)
        const [row] = await tx.query(`
          SELECT COALESCE(v.schema, f.draft_schema) AS schema
          FROM core.forms f LEFT JOIN core.form_versions v ON v.tenant_id = f.tenant_id AND v.form_id = f.id AND v.id = f.current_version_id
          WHERE f.tenant_id = $1 AND f.id = $2 AND f.deleted_at IS NULL
        `, [scope.tenantId, id])
        const installed = await effectivePluginInstallations(authority, scope.tenantId)
        const steps = kernel.registries.workflowSteps.list({ pluginIds: [...installed.keys()] })
        const roles = await authority.query(`
          SELECT key, name FROM core.roles WHERE tenant_id = $1 AND archived_at IS NULL ORDER BY name, key
        `, [scope.tenantId])
        const members = await eligibleSubmissionMembers(authority, scope.tenantId, workspaceId, { permissions: ['submissions:read'], limit: 25 })
        const webhooks = can(scope.permissions, 'webhooks:manage') ? await tx.query(`
          SELECT DISTINCT ON (url) url, name FROM core.webhooks
          WHERE tenant_id = $1 AND status = 'active' AND (form_ids IS NULL OR $2 = ANY(form_ids))
          ORDER BY url, id
        `, [scope.tenantId, id]) : undefined
        const enabled = new Set(installed.keys())
        const fields = engineFields(enabledFields(kernel.registries, enabled))
        const functions = new Map([...enabledFunctions(kernel.registries, enabled)].map(([name, entry]) => [name, entry.signature]))
        const slackAvailable = can(scope.permissions, 'plugins:manage') && can(scope.permissions, 'submissions:read', { workspaceId })
          && Boolean(await activeSlackWorkflowChannel(slack, authority, scope.tenantId))
        return workflowStepCatalogueSchema.parse({
          ...workflowPalette(steps, row?.schema, { fields, functions }), roles, members,
          ...(webhooks && { webhooks }), ...(slackAvailable && { slackAvailable }),
        })
      })
      return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
    },
  }
}

const workflowMembers = v.strictObject({ items: v.array(submissionAssigneeSchema) })

export function createWorkflowMemberRoute(kernel: TenantManagementKernel, content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/forms/{id}/workflow-members', method: 'get', operationId: 'findWorkflowMembers',
    summary: 'Find members eligible for workflow assignments', authentication: 'required',
    parameters: [
      { in: 'path', name: 'id', required: true, schema: formIdSchema },
      { in: 'query', name: 'q', required: false, schema: memberSearchSchema },
      { in: 'query', name: 'selected', required: false, schema: submissionAssigneeIdSchema },
    ],
    responses: { 200: { description: 'Eligible member names', schema: workflowMembers } },
    async handler({ request, params }) {
      const id = formIdSchema.parse(params.id)
      const query = new URL(request.url).searchParams
      const search = memberSearchSchema.parse(query.get('q') ?? '')
      const selected = query.get('selected')
      const items = await withScope(async (tx, scope, authority) => {
        const { workspaceId } = await loadForm(tx, scope, id, 'workflows:manage', false, authority)
        const options = { permissions: ['submissions:read'] as const, limit: 25 }
        const items = await eligibleSubmissionMembers(authority, scope.tenantId, workspaceId, { ...options, search })
        if (!selected || items.some(item => item.id === selected)) return items
        const current = await eligibleSubmissionMembers(authority, scope.tenantId, workspaceId, { ...options, userIds: [selected], limit: 1 })
        return [...current, ...items]
      })
      return jsonResponse(workflowMembers.parse({ items }), 200, { 'Cache-Control': 'no-store' })
    },
  }
}
