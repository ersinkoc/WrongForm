import { v } from '@oxog/vld'
import { migrateSchema, runtimeConfigSchema } from '@wrongform/kernel'
import type { WrongformKernel } from '@wrongform/kernel'
import { workflowStepCatalogueEntrySchema, workflowStepCatalogueSchema } from '@wrongform/workflow-engine'
import type { WorkflowStepCatalogue } from '@wrongform/workflow-engine'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'

const registeredStep = v.object({
  label: workflowStepCatalogueEntrySchema.shape.label, icon: workflowStepCatalogueEntrySchema.shape.icon,
  category: workflowStepCatalogueEntrySchema.shape.category,
  fullName: workflowStepCatalogueEntrySchema.shape.type, configSchema: runtimeConfigSchema, defaultConfig: v.unknown(),
  enter: v.custom<(context: unknown) => unknown>(candidate => typeof candidate === 'function'),
})

export function workflowPalette(contributions: readonly unknown[], rawForm: unknown): WorkflowStepCatalogue {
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
  return { steps: steps.sort((left, right) => left.type.localeCompare(right.type, 'en')), fields }
}

export function createWorkflowCatalogueRoute(kernel: TenantManagementKernel & Pick<WrongformKernel, 'registries'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return {
    path: '/api/v1/forms/{id}/workflow-steps', method: 'get', operationId: 'listFormWorkflowSteps',
    summary: 'List enabled workflow steps and form fields', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    responses: { 200: { description: 'Workflow step and field catalogue', schema: workflowStepCatalogueSchema } },
    async handler({ params }) {
      const id = formIdSchema.parse(params.id)
      const result = await withScope(async (tx, scope) => {
        await loadForm(tx, scope, id, 'workflows:manage')
        const [row] = await tx.query(`SELECT draft_schema AS draft FROM core.forms WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
          [scope.tenantId, id])
        const steps = await kernel.registries.workflowSteps.forTenant(scope.tenantId)
        return workflowPalette(steps, row?.draft)
      })
      return jsonResponse(result, 200, { 'Cache-Control': 'no-store' })
    },
  }
}
