import { localeSchema, migrateSchema, WfError } from '@wrongform/kernel'
import type { OutboxTransaction } from '@wrongform/kernel'
import { workspaceIdSchema } from '../../api/schemas/tenant-workspaces.js'
import { templateDetailSchema, templateIdSchema, templatePageSchema, templateSummarySchema } from '../../api/schemas/templates.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { allowedFormWorkspaces, requireFormWorkspace, withFormScope } from '../forms/form-access.js'
import type { FormScope } from '../forms/form-access.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import type { TenantManagementKernel } from '../tenancy/tenant-management.js'
import { loadTemplate, templateColumns } from './template-records.js'

const collectionPath = '/api/v1/templates'
const workspace: HttpParameter = { in: 'query', name: 'workspaceId', required: false, schema: workspaceIdSchema }
const language: HttpParameter = { in: 'query', name: 'locale', required: false, schema: localeSchema }
const templateId: HttpParameter = { in: 'path', name: 'id', required: true, schema: templateIdSchema }
const noStore = { 'Cache-Control': 'no-store' }

export function createTemplateRoutes(kernel: TenantManagementKernel): readonly HttpRoute[] {
  const withScope = withFormScope(kernel)
  const read = <Result>(request: Request, run: (tx: OutboxTransaction, scope: FormScope) => Promise<Result>) => withScope(async (tx, scope) => {
    const workspaceId = new URL(request.url).searchParams.get('workspaceId')
    if (workspaceId !== null) await requireFormWorkspace(tx, scope, 'forms:read', workspaceId)
    else {
      const allowed = allowedFormWorkspaces(scope, 'forms:read')
      if (allowed !== null) {
        const [active] = await tx.query('SELECT id FROM core.workspaces WHERE tenant_id = $1 AND id = ANY($2) AND archived_at IS NULL LIMIT 1', [scope.tenantId, allowed])
        if (!active) throw new WfError('auth.forbidden', 'Permission to read forms in an active workspace is required')
      }
    }
    return run(tx, scope)
  })
  return [{
    path: collectionPath, method: 'get', operationId: 'listFormTemplates', summary: 'List readable form templates',
    authentication: 'required', parameters: [workspace, language, ...paging],
    responses: { 200: { description: 'Form template page', schema: templatePageSchema } },
    async handler({ request }) {
      const { limit, after } = pagination(request, 'templates', templateIdSchema)
      const { searchParams } = new URL(request.url)
      const result = await read(request, async (tx, scope) => {
        const preferred = (searchParams.get('locale') ?? scope.locale).split('-')[0]?.toLowerCase() === 'tr' ? 'tr' : 'en'
        const rows = await tx.query(`SELECT ${templateColumns} FROM core.templates
          WHERE (tenant_id = $1 OR (tenant_id IS NULL AND locale = $2)) AND ($3::text IS NULL OR id > $3)
          ORDER BY id LIMIT $4`, [scope.tenantId, preferred, after, limit + 1])
        return page('templates', rows.map(row => templateSummarySchema.parse(row)), limit)
      })
      return jsonResponse(result, 200, noStore)
    },
  }, {
    path: `${collectionPath}/{id}`, method: 'get', operationId: 'readFormTemplate', summary: 'Read one form template',
    authentication: 'required', parameters: [templateId, workspace],
    responses: { 200: { description: 'Form template', schema: templateDetailSchema } },
    async handler({ request, params }) {
      const id = templateIdSchema.parse(params.id)
      const result = await read(request, async (tx, { tenantId }) => {
        const row = await loadTemplate(tx, tenantId, id)
        const schema = migrateSchema(row.schema)
        if (!schema.success) throw new WfError('validation.failed', 'The template schema could not be opened')
        return templateDetailSchema.parse({ ...row, schema: schema.data })
      })
      return jsonResponse(result, 200, noStore)
    },
  }]
}
