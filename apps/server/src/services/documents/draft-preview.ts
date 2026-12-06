import { v } from '@oxog/vld'
import { draftPrintPreviewInput, draftPrintPreviewResult } from '@wrongform/builder-core/query'
import { resolveText, WfError } from '@wrongform/kernel'
import type { PrintModel, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { enabledFields, enabledLocaleFieldData } from '../builder-catalog/contributions.js'
import { loadDraft } from '../drafts/draft-history.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { requireFormPermission, withFormScope } from '../forms/form-access.js'
import { createSubmissionEngine, submissionFunctions } from '../submissions/submission-engine.js'
import { buildAutomaticPrintInput, selectDocumentPrintContent } from './automatic-print.js'
import { buildDesignedPrintInput } from './designed-print.js'
import { readDocumentTemplate, resolveDocumentDesigner } from './document-template.js'
import { loadDocumentAssets, readDocumentImages, readDocumentLogo, readDraftDocumentImages } from './print-assets.js'
import { isDocumentPdf } from './pdf-bytes.js'
import { documentPrintState, loadDocumentPrintSource } from './print-model.js'
import { requireDocumentSource, resolveDocumentProvider } from './render-jobs.js'

type PreviewKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin' | 'enabledTenantPlugins'>
type DocumentProvider = NonNullable<Awaited<ReturnType<typeof resolveDocumentProvider>>>
type RasterProvider = DocumentProvider & Required<Pick<DocumentProvider, 'rasterize'>>
type Design = Pick<Extract<Awaited<ReturnType<typeof readDocumentTemplate>>, { kind: 'designed' }>, 'kind' | 'definition' | 'layout' | 'plan'>
type DesignSource = Parameters<typeof buildDesignedPrintInput>[2]

const tenantBrand = v.strictObject({ name: v.string(), settings: storedTenantSettings })
const exampleQrUrl = 'https://example.invalid/v/0000000000'

function canRasterize(provider: DocumentProvider | undefined): provider is RasterProvider {
  return typeof provider?.rasterize === 'function'
}

export function createDocumentDraftPreviewRoute(kernel: PreviewKernel, storage?: UploadStorageSelection): HttpRoute {
  const withScope = withFormScope(kernel)
  return jsonBodyRoute({
    path: '/api/v1/forms/{id}/draft/print-preview', method: 'post', operationId: 'renderDraftPrintPreview', summary: 'Render the saved form draft to sample page images',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    body: draftPrintPreviewInput, maxBodyBytes: 1_048_576,
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'document-preview', subject: tenantId + ':' + actor.id, limit: 60, windowMs: 300_000 } : null,
    responses: {
      200: { description: 'Print preview page images', schema: draftPrintPreviewResult },
      409: { description: 'The current draft revision has changed' },
      503: { description: 'PDF preview is unavailable' },
    },
  }, async ({ request, params }, { rev, locale: requestedLocale, sampleValues = {}, definition, submissionId }) => {
    const formId = formIdSchema.parse(params.id)
    if (Buffer.byteLength(JSON.stringify(sampleValues)) > 32_768) {
      throw new WfError('validation.preview_values', 'The sample response is too large')
    }
    const prepared = await withScope(async (tx, scope) => {
      const draft = await loadDraft(tx, scope, formId)
      if (draft.rev !== rev) throw new WfError('conflict.stale', 'The form draft has changed')
      const { schema, title } = draft
      if (definition) requireFormPermission(scope, 'documents:manage', draft.workspaceId)
      const { locales, defaultLocale, statuses, mode } = schema.settings
      const locale = requestedLocale ?? defaultLocale
      if (!locales.includes(locale)) throw new WfError('validation.preview_locale', 'The language is unavailable in this form')
      const provider = await resolveDocumentProvider(tx, kernel, scope.tenantId)
      if (!canRasterize(provider)) throw new WfError('plugin.unavailable', 'PDF preview is unavailable')
      const enabled = await kernel.enabledTenantPlugins(scope.tenantId, tx)
      async function prepareDesign(template: Design, model: PrintModel, source: DesignSource, responseId?: string) {
        const selection = selectDocumentPrintContent(model, source.fieldDefinitions)
        const published = storage ? await readDraftDocumentImages(tx, scope.tenantId, draft.workspaceId, template.plan.publishedFileIds) : []
        const logo = storage && template.plan.tenantLogo ? await readDocumentLogo(tx, scope.tenantId, formId) : undefined
        const submission = storage && responseId ? await readDocumentImages(tx, scope.tenantId, responseId, selection) : []
        return { kind: 'designed' as const, model, template, enabled: [...enabled], published, logo, selection, source, submission }
      }
      let template: Design | { readonly kind: 'auto' } | undefined
      if (definition) {
        const layout = await resolveDocumentDesigner(tx, kernel, scope.tenantId)
        if (!layout) throw new WfError('plugin.unavailable', 'The PDF designer is unavailable')
        template = { kind: 'designed' as const, layout, definition, plan: layout.plan(definition) }
      } else if (schema.print.defaultTemplateId) {
        template = await readDocumentTemplate(tx, kernel, scope.tenantId, formId, schema.print.defaultTemplateId)
      }
      if (submissionId && template?.kind === 'designed') {
        const authorized = await requireDocumentSource(tx, scope, submissionId, false)
        if (authorized.formId !== formId || authorized.workspaceId !== draft.workspaceId) {
          throw new WfError('submissions.not_found', 'The response was not found')
        }
        const source = await loadDocumentPrintSource(tx, kernel, { tenantId: scope.tenantId, workspaceId: draft.workspaceId, submissionId })
        const { model, context } = source
        if (!requestedLocale || !model.schema.settings.locales.includes(requestedLocale)) {
          return { ...await prepareDesign(template, model, source, submissionId), provider }
        }
        const form = { ...model.form, locale: requestedLocale }
        const label = model.schema.settings.statuses.find(status => status.key === model.submission.status)?.label
        const statusLabel = (label && resolveText(label, requestedLocale, model.schema.settings.defaultLocale)) || model.submission.status
        const updated = { ...model, form, submission: { ...model.submission, statusLabel } }
        return { ...await prepareDesign(template, updated, { ...source, context: { ...context, form: { ...context.form, locale: requestedLocale } } }, submissionId), provider }
      }
      const [row] = await tx.query('SELECT name, settings FROM core.tenants WHERE id = $1', [scope.tenantId])
      const tenant = tenantBrand.parse(row)
      const fields = enabledFields(kernel.registries, enabled)
      const fieldData = enabledLocaleFieldData(kernel.registries, enabled)
      const form = { id: formId, title, version: 1, schema }
      const session = { id: 'preview', locale, nowAnchor: scope.now, linkContext: { prefill: {}, url: {} }, initialValues: {}, lockedKeys: [] }
      const createdAt = scope.now.toISOString()
      const submission = { number: '1', status: 'new', tags: [], createdAt }
      const engine = createSubmissionEngine({ form, session, verified: {} }, kernel.registries, enabled, tenant.settings.timezone,
        sampleValues, submission, fieldData)
      const previewStatus = statuses.find(status => status.key === 'new')?.label
      const model: PrintModel = {
        tenant: { name: tenant.name }, form: { title, version: 1, locale },
        submission: { id: 'preview', number: 1, status: 'new', statusLabel: (previewStatus && resolveText(previewStatus, locale, defaultLocale)) || 'new', createdAt },
        schema, values: sampleValues, state: documentPrintState(engine, mode), fieldData, options: schema.print,
      }
      if (template?.kind !== 'designed') {
        return { kind: 'auto' as const, provider, input: buildAutomaticPrintInput(model, fields, undefined, exampleQrUrl) }
      }
      const source = { fieldDefinitions: fields, functions: submissionFunctions(kernel.registries, enabled),
        context: { now: createdAt, submission, form: { id: formId, title, version: form.version, locale } } }
      return { ...await prepareDesign(template, model, source), provider }
    })
    async function buildPreviewDesign(design: Extract<typeof prepared, { kind: 'designed' }>) {
      const { template, model, source, selection, enabled, published, logo, submission } = design
      const loaded = storage ? await loadDocumentAssets([...(logo ? [logo] : []), ...published, ...submission], storage, request.signal)
        : { paths: new Map<string, string>(), assets: {} }
      return buildDesignedPrintInput(template, model, source, selection, kernel.registries, enabled,
        { loaded, published, submission, ...(logo && { logo }) }, request.signal, template.plan.verification ? exampleQrUrl : undefined)
    }

    request.signal.throwIfAborted()
    const { provider } = prepared
    const input = prepared.kind === 'auto' ? prepared.input : await buildPreviewDesign(prepared)
    const config = provider.configSchema.parse({})
    const pdf = await provider.render(input, config, request.signal)
    if (!isDocumentPdf(pdf)) throw new WfError('plugin.unavailable', 'The PDF preview returned an invalid document')
    const pages = await provider.rasterize(pdf, { dpi: 96 }, config, request.signal)
    return jsonResponse(draftPrintPreviewResult.parse({
      rev, pages: pages.map(({ png, ...page }) => ({ ...page, png: Buffer.from(png).toString('base64') })),
    }), 200, privateFileHeaders)
  })
}
