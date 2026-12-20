import { v } from '@oxog/vld'
import { documentTemplateIdSchema, documentTemplatePreviewSchema, draftPrintPreviewInput, draftPrintPreviewResult } from '@wrongform/builder-core/query'
import type { DocumentTemplatePreviewInput, DraftPrintPreviewInput } from '@wrongform/builder-core/query'
import { resolveText, WfError } from '@wrongform/kernel'
import type { PrintModel, TenantContentReader, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { storedTenantSettings } from '../../api/schemas/tenant-settings.js'
import { jsonBodyRoute, jsonResponse } from '../../http/json.js'
import type { HttpRoute } from '../../http/route.js'
import { enabledFields, enabledLocaleFieldData } from '../builder-catalog/contributions.js'
import { loadDraft } from '../drafts/draft-history.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope } from '../forms/form-access.js'
import { createSubmissionEngine, submissionFunctions } from '../submissions/submission-engine.js'
import { buildAutomaticPrintInput, selectDocumentPrintContent } from './automatic-print.js'
import { buildDesignedPrintInput } from './designed-print.js'
import { readDocumentTemplate, resolveDocumentDesigner } from './document-template.js'
import { readManagedTemplate } from './document-template-routes.js'
import { renderOverlayDocument } from './overlay-print.js'
import { readPdfSourceRecord, resolvePdfOverlay } from './overlay-source.js'
import { loadDocumentAssets, loadDocumentHeaderLogo, readDocumentImages, readDocumentLogo, readDraftDocumentImages } from './print-assets.js'
import { isDocumentPdf } from './pdf-bytes.js'
import { documentPrintState, loadDocumentPrintSource } from './print-model.js'
import { resolvePreviewRenderer } from './preview-worker.js'
import type { PreviewBridge, WorkerDocumentPreview } from './preview-worker.js'
import { requireDocumentSource } from './render-jobs.js'

type PreviewKernel = Pick<WrongformKernel, 'events' | 'requests' | 'registries' | 'isCurrentPlugin' | 'enabledTenantPlugins'>
type DocumentProvider = NonNullable<Awaited<ReturnType<typeof resolvePreviewRenderer>>>
type RasterProvider = DocumentProvider & Required<Pick<DocumentProvider, 'rasterize'>>
type Design = Pick<Extract<Awaited<ReturnType<typeof readDocumentTemplate>>, { kind: 'designed' }>, 'kind' | 'definition' | 'layout' | 'plan'>
type Overlay = Pick<Extract<Awaited<ReturnType<typeof readDocumentTemplate>>, { kind: 'overlay' }>, 'kind' | 'definition' | 'overlay' | 'plan'>
type DesignSource = Parameters<typeof buildDesignedPrintInput>[2]
type PreviewRequest = { readonly kind: 'draft'; readonly formId: string; readonly input: DraftPrintPreviewInput }
  | { readonly kind: 'template'; readonly templateId: string; readonly input: DocumentTemplatePreviewInput }

const tenantBrand = v.strictObject({ name: v.string(), settings: storedTenantSettings })
const exampleQrUrl = 'https://example.invalid/v/0000000000'

function canRasterize(provider: DocumentProvider | undefined): provider is RasterProvider {
  return typeof provider?.rasterize === 'function'
}

function rendersPagesInWorker(provider: DocumentProvider): provider is WorkerDocumentPreview {
  return 'renderPages' in provider && typeof provider.renderPages === 'function'
}

const previewLimit: NonNullable<HttpRoute['rateLimit']> = (_request, { tenantId, actor }) => tenantId && actor
  ? { namespace: 'document-preview', subject: tenantId + ':' + actor.id, limit: 60, windowMs: 300_000 } : null

function documentPreview(kernel: PreviewKernel, storage?: UploadStorageSelection, content?: Pick<TenantContentReader, 'read'>, bridge?: PreviewBridge) {
  const withScope = withFormReadScope(kernel, content)
  return async (query: PreviewRequest, signal: AbortSignal) => {
    const { locale: requestedLocale, sampleValues = {}, submissionId } = query.input
    const inlineOverlay = query.kind === 'draft' && query.input.layout === 'overlay'
    if (Buffer.byteLength(JSON.stringify(sampleValues)) > 32_768) {
      throw new WfError('validation.preview_values', 'The sample response is too large')
    }
    const prepared = await withScope(async (tx, scope, authority) => {
      let formId: string
      let definition: DraftPrintPreviewInput['definition']
      let overlayId: string | undefined
      let responseScope: Awaited<ReturnType<typeof requireDocumentSource>> | undefined
      if (query.kind === 'draft') {
        formId = query.formId
        definition = query.input.definition
      } else {
        const { template } = await readManagedTemplate(tx, scope, query.templateId, false, authority)
        if (submissionId) responseScope = await requireDocumentSource(tx, scope, submissionId, false, authority)
        const requestedForm = query.input.formId ?? responseScope?.formId
        if (template.formId && requestedForm && template.formId !== requestedForm) {
          throw new WfError('documents.not_found', 'The document template was not found for this form')
        }
        const assignedForm = template.formId ?? requestedForm
        if (!assignedForm) throw new WfError('validation.preview_form', 'Choose a form for this template preview')
        formId = assignedForm
        if (template.kind === 'overlay') overlayId = template.id
        else definition = template.definition
      }
      const draft = await loadDraft(tx, scope, formId)
      if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', draft.workspaceId)
      if (query.kind === 'draft' && draft.rev !== query.input.rev) throw new WfError('conflict.stale', 'The form draft has changed')
      const { schema, title } = draft
      if (definition) requireFormPermission(scope, 'documents:manage', draft.workspaceId)
      const { locales, defaultLocale, statuses, mode } = schema.settings
      const locale = requestedLocale ?? defaultLocale
      if (!locales.includes(locale)) throw new WfError('validation.preview_locale', 'The language is unavailable in this form')
      let template: Design | Overlay | { readonly kind: 'auto' } | undefined
      if (definition && inlineOverlay) {
        const overlay = await resolvePdfOverlay(authority, kernel, scope.tenantId)
        template = { kind: 'overlay', overlay, definition, plan: overlay.plan(definition) }
      } else if (definition) {
        const layout = await resolveDocumentDesigner(authority, kernel, scope.tenantId)
        if (!layout) throw new WfError('plugin.unavailable', 'The PDF designer is unavailable')
        template = { kind: 'designed', layout, definition, plan: layout.plan(definition) }
      } else {
        const id = overlayId ?? schema.print.defaultTemplateId
        if (id) template = await readDocumentTemplate(tx, kernel, scope.tenantId, formId, id, undefined, authority)
      }
      if (template?.kind === 'overlay') requireFormPermission(scope, 'documents:manage', draft.workspaceId)
      const provider = query.kind === 'template' && template?.kind === 'overlay'
        ? undefined : await resolvePreviewRenderer(authority, kernel, scope.tenantId, bridge)
      if ((template?.kind !== 'overlay' && !provider) || (query.kind === 'draft' && !canRasterize(provider))) {
        throw new WfError('plugin.unavailable', 'PDF preview is unavailable')
      }
      const enabled = await kernel.enabledTenantPlugins(scope.tenantId, authority)
      async function prepareTemplate(template: Design | Overlay, model: PrintModel, source: DesignSource, responseId?: string) {
        const selection = selectDocumentPrintContent(model, source.fieldDefinitions)
        const submission = storage && responseId ? await readDocumentImages(tx, scope.tenantId, responseId, selection) : []
        if (template.kind === 'overlay') {
          if (!storage) throw new WfError('plugin.unavailable', 'Private PDF storage is unavailable')
          const file = await readPdfSourceRecord(tx, scope.tenantId, formId, template.plan.baseFileId)
          return { kind: 'overlay' as const, model, template, file, selection, source, submission, storage }
        }
        const published = storage ? await readDraftDocumentImages(tx, scope.tenantId, draft.workspaceId, template.plan.publishedFileIds) : []
        const logo = storage && template.plan.tenantLogo ? await readDocumentLogo(tx, scope.tenantId, formId) : undefined
        return { kind: 'designed' as const, model, template, enabled: [...enabled], published, logo, selection, source, submission }
      }
      if (submissionId && template && template.kind !== 'auto') {
        const authorized = responseScope ?? await requireDocumentSource(tx, scope, submissionId, false, authority)
        if (authorized.formId !== formId || authorized.workspaceId !== draft.workspaceId) {
          throw new WfError('submissions.not_found', 'The response was not found')
        }
        const source = await loadDocumentPrintSource(tx, kernel, { tenantId: scope.tenantId, workspaceId: draft.workspaceId, submissionId }, authority)
        const { model, context } = source
        if (!requestedLocale || !model.schema.settings.locales.includes(requestedLocale)) {
          return { ...await prepareTemplate(template, model, source, submissionId), provider }
        }
        const form = { ...model.form, locale: requestedLocale }
        const label = model.schema.settings.statuses.find(status => status.key === model.submission.status)?.label
        const statusLabel = (label && resolveText(label, requestedLocale, model.schema.settings.defaultLocale)) || model.submission.status
        const updated = { ...model, form, submission: { ...model.submission, statusLabel } }
        return { ...await prepareTemplate(template, updated, { ...source, context: { ...context, form: { ...context.form, locale: requestedLocale } } }, submissionId), provider }
      }
      const [row] = await authority.query('SELECT name, settings FROM core.tenants WHERE id = $1', [scope.tenantId])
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
      if (!template || template.kind === 'auto') {
        const logo = storage && schema.print.header === undefined ? await readDocumentLogo(tx, scope.tenantId, formId) : undefined
        return { kind: 'auto' as const, provider, model, fields, logo }
      }
      const source = { fieldDefinitions: fields, functions: submissionFunctions(kernel.registries, enabled),
        context: { now: createdAt, submission, form: { id: formId, title, version: form.version, locale } } }
      return { ...await prepareTemplate(template, model, source), provider }
    })
    async function buildPreviewDesign(design: Extract<typeof prepared, { kind: 'designed' }>) {
      const { template, model, source, selection, enabled, published, logo, submission } = design
      const loaded = storage ? await loadDocumentAssets([...(logo ? [logo] : []), ...published, ...submission], storage, signal)
        : { paths: new Map<string, string>(), assets: {} }
      return buildDesignedPrintInput(template, model, source, selection, kernel.registries, enabled,
        { loaded, published, submission, ...(logo && { logo }) }, signal, template.plan.verification ? exampleQrUrl : undefined)
    }

    async function buildAutoPreview(automatic: Extract<typeof prepared, { kind: 'auto' }>) {
      const { fields, model, logo } = automatic
      const logoUrl = storage ? await loadDocumentHeaderLogo(logo, storage, signal) : undefined
      const printable = logoUrl ? { ...model, tenant: { ...model.tenant, logoUrl } } : model
      return buildAutomaticPrintInput(printable, fields, undefined, exampleQrUrl)
    }

    signal.throwIfAborted()
    const { provider } = prepared
    const config = provider?.configSchema.parse({})
    let pdf: Uint8Array
    if (prepared.kind === 'overlay') {
      const { template, model, source, selection, file, submission } = prepared
      pdf = await renderOverlayDocument(template, model, source, selection, file, submission, prepared.storage, signal,
        { validateSource: inlineOverlay, ...(template.plan.verification && { verificationUrl: exampleQrUrl }) })
    } else {
      if (!provider) throw new WfError('plugin.unavailable', 'PDF preview is unavailable')
      const input = prepared.kind === 'auto' ? await buildAutoPreview(prepared) : await buildPreviewDesign(prepared)
      if (query.kind === 'draft' && rendersPagesInWorker(provider)) {
        return { pages: await provider.renderPages(input, { dpi: 96 }, signal) }
      }
      pdf = await provider.render(input, config, signal)
    }
    if (!isDocumentPdf(pdf)) throw new WfError('plugin.unavailable', 'The PDF preview returned an invalid document')
    return { pdf, provider, config }
  }
}

export function createDocumentDraftPreviewRoute(kernel: PreviewKernel, storage?: UploadStorageSelection,
  content?: Pick<TenantContentReader, 'read'>, bridge?: PreviewBridge): HttpRoute {
  const render = documentPreview(kernel, storage, content, bridge)
  return jsonBodyRoute({
    path: '/api/v1/forms/{id}/draft/print-preview', method: 'post', operationId: 'renderDraftPrintPreview', summary: 'Render the saved form draft to sample page images',
    authentication: 'required', parameters: [{ in: 'path', name: 'id', required: true, schema: formIdSchema }],
    body: draftPrintPreviewInput, maxBodyBytes: 1_048_576, rateLimit: previewLimit,
    responses: {
      200: { description: 'Print preview page images', schema: draftPrintPreviewResult },
      409: { description: 'The current draft revision has changed' },
      503: { description: 'PDF preview is unavailable' },
    },
  }, async ({ request, params }, input) => {
    const formId = formIdSchema.parse(params.id)
    const preview = await render({ kind: 'draft', formId, input }, request.signal)
    let pages = preview.pages
    if (!pages) {
      const { pdf, provider, config } = preview
      if (!pdf || !canRasterize(provider)) throw new WfError('plugin.unavailable', 'PDF preview is unavailable')
      pages = await provider.rasterize(pdf, { dpi: 96 }, config, request.signal)
    }
    return jsonResponse(draftPrintPreviewResult.parse({
      rev: input.rev, pages: pages.map(({ png, ...page }) => ({ ...page, png: Buffer.from(png).toString('base64') })),
    }), 200, privateFileHeaders)
  })
}

export function createPublishedTemplatePreviewRoute(kernel: PreviewKernel, storage?: UploadStorageSelection,
  content?: Pick<TenantContentReader, 'read'>, bridge?: PreviewBridge): HttpRoute {
  const render = documentPreview(kernel, storage, content, bridge)
  return jsonBodyRoute({
    path: '/api/v1/document-templates/{id}/preview', method: 'post', operationId: 'renderDocumentTemplatePreview',
    summary: 'Preview a published PDF template', authentication: 'required',
    parameters: [{ in: 'path', name: 'id', required: true, schema: documentTemplateIdSchema }],
    body: documentTemplatePreviewSchema, maxBodyBytes: 65_536, rateLimit: previewLimit,
    responses: { 200: { description: 'PDF preview bytes', contentType: 'application/pdf' } },
  }, async ({ request, params }, input) => {
    const templateId = documentTemplateIdSchema.parse(params.id)
    const { pdf } = await render({ kind: 'template', templateId, input }, request.signal)
    if (!pdf) throw new WfError('plugin.unavailable', 'PDF preview is unavailable')
    return new Response(new Uint8Array(pdf), { headers: { ...privateFileHeaders, 'Content-Type': 'application/pdf' } })
  })
}
