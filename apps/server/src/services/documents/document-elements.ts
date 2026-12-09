import { documentPdfElementSchema, documentPdfElementsSchema } from '@wrongform/builder-core/query'
import type { TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { loadDraft } from '../drafts/draft-history.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'

export function createDocumentPdfElementsRoute(kernel: Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'enabledTenantPlugins'>,
  content?: Pick<TenantContentReader, 'read'>): HttpRoute {
  const withScope = withFormReadScope(kernel, content)
  return {
    path: '/api/v1/forms/{id}/draft/pdf-elements', method: 'get', operationId: 'listDocumentPdfElements', summary: 'List enabled PDF elements',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    responses: { 200: { description: 'PDF element catalogue', schema: documentPdfElementsSchema } },
    async handler({ params }) {
      const formId = formIdSchema.parse(params.id)
      const items = await withScope(async (tx, scope, authority) => {
        const draft = await loadDraft(tx, scope, formId)
        requireFormPermission(scope, 'documents:manage', draft.workspaceId)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', draft.workspaceId)
        const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
        return kernel.registries.pdfElements.list({ pluginIds: [...enabled] }).flatMap(({ fullName, pluginId, label, icon, defaultProps }) => {
          const parsed = documentPdfElementSchema.safeParse({ name: fullName, pluginId, label, icon, defaultProps })
          return parsed.success ? [parsed.data] : []
        })
      })
      return jsonResponse({ items }, 200, privateFileHeaders)
    },
  }
}
