import { draftPrintTemplatesPage, draftPrintTemplate, documentTemplateIdSchema } from '@wrongform/builder-core/query'
import type { WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { loadDraft } from '../drafts/draft-history.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { withFormScope } from '../forms/form-access.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { resolveDocumentDesigner } from './document-template.js'

const collection = 'draft-print-templates'

export function createDocumentDraftTemplateOptionsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin'>): HttpRoute {
  const withScope = withFormScope(kernel)
  return {
    path: '/api/v1/forms/{id}/draft/print-templates', method: 'get', operationId: 'listDraftPrintTemplates',
    summary: 'List document templates supported by this form', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }, ...paging],
    responses: { 200: { description: 'Available print templates', schema: draftPrintTemplatesPage } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, collection, documentTemplateIdSchema)
      const result = await withScope(async (tx, scope) => {
        await loadDraft(tx, scope, formId)
        const designerAvailable = Boolean(await resolveDocumentDesigner(tx, kernel, scope.tenantId))
        const rows = await tx.query(`
          SELECT id, name FROM core.document_templates
          WHERE tenant_id = $1 AND archived_at IS NULL AND (form_id IS NULL OR form_id = $2) AND (kind = 'auto' OR ($5::boolean AND kind = 'designed')) AND ($3::text IS NULL OR id > $3)
          ORDER BY id LIMIT $4
        `, [scope.tenantId, formId, after, limit + 1, designerAvailable])
        return page(collection, rows.map(row => draftPrintTemplate.parse(row)), limit)
      })
      return jsonResponse(result, 200, privateFileHeaders)
    },
  }
}
