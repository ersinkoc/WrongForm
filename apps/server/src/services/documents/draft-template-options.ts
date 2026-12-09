import { draftPrintTemplatesPage, draftPrintTemplate, documentTemplateIdSchema } from '@wrongform/builder-core/query'
import { can } from '@wrongform/kernel'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { loadDraft } from '../drafts/draft-history.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { resolveDocumentDesigner } from './document-template.js'
import { findPdfOverlay } from './overlay-source.js'

const collection = 'draft-print-templates'

export function createDocumentDraftTemplateOptionsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/forms/{id}/draft/print-templates', method: 'get', operationId: 'listDraftPrintTemplates',
    summary: 'List document templates supported by this form', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }, ...paging],
    responses: { 200: { description: 'Available print templates', schema: draftPrintTemplatesPage } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, collection, documentTemplateIdSchema)
      const result = await withScope(async (tx, scope, authority) => {
        const { workspaceId } = await loadDraft(tx, scope, formId)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
        const overlayAvailable = can(scope.permissions, 'documents:manage', { workspaceId })
          && Boolean(await findPdfOverlay(authority, kernel, scope.tenantId))
        const designerAvailable = Boolean(await resolveDocumentDesigner(authority, kernel, scope.tenantId))
        const rows = await tx.query(`
          SELECT id, name FROM core.document_templates
          WHERE tenant_id = $1 AND archived_at IS NULL AND (form_id IS NULL OR form_id = $2) AND (kind = 'auto' OR ($5::boolean AND kind = 'designed') OR ($6::boolean AND kind = 'overlay' AND form_id = $2))
            AND ($3::text IS NULL OR id > $3)
          ORDER BY id LIMIT $4
        `, [scope.tenantId, formId, after, limit + 1, designerAvailable, overlayAvailable])
        return page(collection, rows.map(row => draftPrintTemplate.parse(row)), limit)
      })
      return jsonResponse(result, 200, privateFileHeaders)
    },
  }
}
