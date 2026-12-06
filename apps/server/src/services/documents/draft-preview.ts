import { v } from '@oxog/vld'
import { localeSchema } from '@wrongform/builder-core'
import { formValuesSchema, resolveText, WfError } from '@wrongform/kernel'
import type { PrintModel, WrongformKernel } from '@wrongform/kernel'
import { revisionSchema } from '../../api/schemas/drafts.js'
import { formIdSchema } from '../../api/schemas/forms.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { enabledFields, enabledLocaleFieldData } from '../builder-catalog/contributions.js'
import { loadDraft } from '../drafts/draft-history.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { withFormScope } from '../forms/form-access.js'
import { createSubmissionEngine } from '../submissions/submission-engine.js'
import { buildAutomaticPrintInput } from './automatic-print.js'
import { isDocumentPdf } from './pdf-bytes.js'
import { documentPrintState } from './print-model.js'
import { resolveDocumentProvider } from './render-jobs.js'

type PreviewKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin' | 'enabledTenantPlugins'>
type DocumentProvider = NonNullable<Awaited<ReturnType<typeof resolveDocumentProvider>>>
type RasterProvider = DocumentProvider & Required<Pick<DocumentProvider, 'rasterize'>>

const previewInput = v.strictObject({
  rev: revisionSchema,
  locale: localeSchema.exactOptional(),
  sampleValues: formValuesSchema.exactOptional(),
})
const previewResponse = v.strictObject({
  rev: revisionSchema,
  pages: v.array(v.strictObject({
    page: v.number().int().min(1).max(50),
    widthPt: v.number().positive(),
    heightPt: v.number().positive(),
    png: v.string().base64(),
  })).min(1).max(50),
})
const tenantBrand = v.strictObject({ name: v.string(), settings: storedTenantSettings })
const exampleQrUrl = 'https://example.invalid/v/0000000000'

function canRasterize(provider: DocumentProvider | undefined): provider is RasterProvider {
  return typeof provider?.rasterize === 'function'
}

export function createDocumentDraftPreviewRoute(kernel: PreviewKernel): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/forms/{id}/draft/print-preview', method: 'post', operationId: 'renderDraftPrintPreview', summary: 'Render the saved form draft to sample page images',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    body: previewInput, maxBodyBytes: 32_768,
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'document-preview', subject: tenantId + ':' + actor.id, limit: 60, windowMs: 300_000 } : null,
    responses: {
      200: { description: 'Print preview page images', schema: previewResponse },
      409: { description: 'The current draft revision has changed' },
      503: { description: 'PDF preview is unavailable' },
    },
  }, async ({ request, params }, { rev, locale: requestedLocale, sampleValues = {} }) => {
    const formId = formIdSchema.parse(params.id)
    const { provider, input } = await withScope(async (tx, scope) => {
      const draft = await loadDraft(tx, scope, formId)
      if (draft.rev !== rev) throw new WfError('conflict.stale', 'The form draft has changed')
      const { schema, title } = draft
      const { locales, defaultLocale, statuses, mode } = schema.settings
      const locale = requestedLocale ?? defaultLocale
      if (!locales.includes(locale)) throw new WfError('validation.preview_locale', 'The language is unavailable in this form')
      const provider = await resolveDocumentProvider(tx, kernel, scope.tenantId)
      if (!canRasterize(provider)) throw new WfError('plugin.unavailable', 'PDF preview is unavailable')
      const [row] = await tx.query('SELECT name, settings FROM core.tenants WHERE id = $1', [scope.tenantId])
      const tenant = tenantBrand.parse(row)
      const enabled = await kernel.enabledTenantPlugins(scope.tenantId, tx)
      const fields = enabledFields(kernel.registries, enabled)
      const fieldData = enabledLocaleFieldData(kernel.registries, enabled)
      const form = { id: formId, title, version: 1, schema }
      const session = { id: 'preview', locale, nowAnchor: scope.now, linkContext: { prefill: {}, url: {} }, initialValues: {}, lockedKeys: [] }
      const createdAt = scope.now.toISOString()
      const engine = createSubmissionEngine({ form, session, verified: {} }, kernel.registries, enabled, tenant.settings.timezone,
        sampleValues, { number: '1', status: 'new', tags: [], createdAt }, fieldData)
      const previewStatus = statuses.find(status => status.key === 'new')?.label
      const model: PrintModel = {
        tenant: { name: tenant.name }, form: { title, version: 1, locale },
        submission: { id: 'preview', number: 1, status: 'new', statusLabel: (previewStatus && resolveText(previewStatus, locale, defaultLocale)) || 'new', createdAt },
        schema, values: sampleValues, state: documentPrintState(engine, mode), fieldData, options: schema.print,
      }
      return { provider, input: buildAutomaticPrintInput(model, fields, undefined, exampleQrUrl) }
    })
    request.signal.throwIfAborted()
    const config = provider.configSchema.parse({})
    const pdf = await provider.render(input, config, request.signal)
    if (!isDocumentPdf(pdf)) throw new WfError('plugin.unavailable', 'The PDF preview returned an invalid document')
    const pages = await provider.rasterize(pdf, { dpi: 96 }, config, request.signal)
    return jsonResponse(previewResponse.parse({
      rev, pages: pages.map(({ png, ...page }) => ({ ...page, png: Buffer.from(png).toString('base64') })),
    }), 200, privateFileHeaders)
  })
}
