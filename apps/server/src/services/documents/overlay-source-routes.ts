import { v } from '@oxog/vld'
import { nodesInScope } from '@wrongform/builder-core'
import { documentPdfSourceDetailsSchema, documentPdfSourceSchema, documentPdfSourcesSchema } from '@wrongform/builder-core/query'
import type { DocumentPdfSource } from '@wrongform/builder-core/query'
import { resolveText, WfError } from '@wrongform/kernel'
import type { TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../api/schemas/forms.js'
import { jsonResponse } from '../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { loadDraft } from '../drafts/draft-history.js'
import { storeOwnedUpload } from '../files/owned-upload.js'
import { privateFileHeaders } from '../files/private-file-links.js'
import { respondentFileIdSchema } from '../files/tus-protocol.js'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../forms/form-access.js'
import { loadForm } from '../forms/form-records.js'
import { idempotencyKey, replayCreation } from '../tenancy/creation-requests.js'
import { page, pagination, paging } from '../tenancy/pagination.js'
import { inspectPdfSource, overlaySourceFilter, readPdfSourceBytes, readPdfSourceRecord, readPdfSourceUpload, resolvePdfOverlay } from './overlay-source.js'
import type { OverlaySourceCandidate } from './overlay-source.js'
import { rasterizeOverlayPage } from './overlay-source-page.js'
import { resolvePreviewRenderer } from './preview-worker.js'
import type { PreviewBridge } from './preview-worker.js'

const path = '/api/v1/forms/{id}/draft/pdf-sources' as const
const collection = 'pdf-sources'
const pageParameter = v.string().regex(/^(?:[0-9]|[1-4][0-9])$/u)
const fileParameter: HttpParameter = { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema }
const formParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const storedRow = documentPdfSourceSchema.omit('fileId').extend({ id: respondentFileIdSchema })
type OverlayKernel = Pick<WrongformKernel, 'events' | 'requests' | 'hooks' | 'registries' | 'isCurrentPlugin' | 'enabledTenantPlugins'>

export function createPdfOverlaySourceRoutes({ kernel, storage, scanFiles, content, previewBridge }: {
  readonly kernel: OverlayKernel
  readonly storage: UploadStorageSelection
  readonly scanFiles: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'>
  readonly previewBridge?: PreviewBridge
}): readonly HttpRoute[] {
  const read = withFormReadScope(kernel, content)
  const mutate = withFormScope(kernel, content)
  return [{
    path, method: 'get', operationId: 'listPdfOverlaySources', summary: 'List private PDF sources for the form', authentication: 'required',
    parameters: [formParameter, ...paging], responses: { 200: { description: 'PDF sources', schema: documentPdfSourcesSchema } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const { limit, after } = pagination(request, collection, respondentFileIdSchema)
      const rows = await read(async (tx, scope, authority) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read', false, authority)
        requireFormPermission(scope, 'documents:manage', workspaceId)
        await resolvePdfOverlay(authority, kernel, scope.tenantId)
        return tx.query(`SELECT id, name, mime, size::float8 AS size, status
          FROM core.files WHERE ${overlaySourceFilter} AND ($3::text IS NULL OR id > $3)
          ORDER BY id LIMIT $4`, [scope.tenantId, formId, after, limit + 1])
      })
      const result = page(collection, rows.map(row => storedRow.parse(row)), limit)
      return jsonResponse({ items: result.items.map(({ id, ...file }) => ({ ...file, fileId: id })), nextCursor: result.nextCursor }, 200, privateFileHeaders)
    },
  }, {
    path, method: 'post', operationId: 'uploadPdfOverlaySource', summary: 'Upload a private PDF source for the form', authentication: 'required',
    parameters: [formParameter, idempotencyKey,
      { in: 'header', name: 'Content-Type', required: true, schema: v.literal('application/pdf') },
      { in: 'header', name: 'X-WF-Filename', required: true, schema: v.string().max(3_060) }],
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'pdf-source-upload', subject: tenantId + ':' + actor.id, limit: 30, windowMs: 300_000 } : null,
    responses: { 201: { description: 'Private PDF source', schema: documentPdfSourceSchema }, 402: { description: 'Organization storage limit reached' } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const input = await readPdfSourceUpload(request)
      const result = await mutate(async (tx, scope, authority) => {
        const { tenantId, actor } = scope
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read', false, authority)
        requireFormPermission(scope, 'documents:manage', workspaceId)
        const provider = await resolvePdfOverlay(authority, kernel, tenantId)
        return replayCreation(tx, { tenantId, actorId: actor.id, operation: 'document.overlay.upload' },
          request.headers.get('idempotency-key'), [formId, input.name, input.requestHash], documentPdfSourceSchema, async () => {
            await inspectPdfSource(provider, input.bytes, [], request.signal)
            const enabledPlugins = await kernel.enabledTenantPlugins(tenantId, authority)
            const saved = await storeOwnedUpload(tx, authority, { ...scope, enabledPlugins }, kernel, storage,
              { type: 'template', id: formId }, input, scanFiles, 'The PDF could not be accepted')
            return documentPdfSourceSchema.parse({ ...saved.file, status: saved.status })
          })
      })
      return jsonResponse(result, 201, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}`, method: 'get', operationId: 'inspectPdfOverlaySource', summary: 'Inspect the authorized PDF source', authentication: 'required',
    parameters: [formParameter, fileParameter],
    responses: { 200: { description: 'PDF source with inspection when clean', schema: documentPdfSourceDetailsSchema } },
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { file, provider, candidates } = await read(async (tx, scope, authority) => {
        const draft = await loadDraft(tx, scope, formId)
        if (tx !== authority) await requireFormWorkspace(authority, scope, 'forms:read', draft.workspaceId)
        requireFormPermission(scope, 'documents:manage', draft.workspaceId)
        const provider = await resolvePdfOverlay(authority, kernel, scope.tenantId)
        const file = await readPdfSourceRecord(tx, scope.tenantId, formId, fileId)
        const candidates: OverlaySourceCandidate[] = []
        const fallback = draft.schema.settings.defaultLocale
        const printable = Object.fromEntries(Object.entries(draft.schema.nodes).filter(([, node]) => node.print?.hidden !== true))
        for (const node of nodesInScope(printable, draft.schema.pages.flatMap(page => page.children))) {
          if (node.kind !== 'field' || node.sensitive) continue
          if (candidates.length === 500) break
          const text = node.print?.label ?? node.label
          candidates.push({ key: node.key, ...(text && { label: resolveText(text, scope.locale ?? fallback, fallback) }) })
        }
        return { file, provider, candidates }
      })
      const metadata: DocumentPdfSource = { fileId, name: file.name, size: file.size, mime: file.mime, status: file.status }
      const inspection = file.status === 'clean'
        ? await inspectPdfSource(provider, await readPdfSourceBytes(storage, file, request.signal), candidates, request.signal) : null
      return jsonResponse(documentPdfSourceDetailsSchema.parse({ ...metadata, inspection }), 200, privateFileHeaders)
    },
  }, {
    path: `${path}/{fileId}/pages/{page}`, method: 'get', operationId: 'previewPdfOverlayPage', summary: 'Rasterize an authorized PDF source page',
    authentication: 'required', parameters: [formParameter, fileParameter, { in: 'path', name: 'page', required: true, schema: pageParameter }],
    responses: { 200: { description: 'Private source page PNG', contentType: 'image/png' } },
    rateLimit: (_request, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'document-preview', subject: tenantId + ':' + actor.id, limit: 60, windowMs: 300_000 } : null,
    async handler({ request, params }) {
      const formId = formIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const page = Number(pageParameter.parse(params.page))
      const prepared = await read(async (tx, scope, authority) => {
        const { tenantId } = scope
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read', false, authority)
        requireFormPermission(scope, 'documents:manage', workspaceId)
        const file = await readPdfSourceRecord(tx, tenantId, formId, fileId)
        const overlay = await resolvePdfOverlay(authority, kernel, tenantId)
        const renderer = await resolvePreviewRenderer(authority, kernel, tenantId, previewBridge)
        if (!renderer?.rasterize) throw new WfError('plugin.unavailable', 'The PDF preview is unavailable')
        return { file, overlay, renderer, rasterize: renderer.rasterize }
      })
      const png = await rasterizeOverlayPage(storage, { ...prepared, page, signal: request.signal })
      return new Response(new Uint8Array(png), { headers: { ...privateFileHeaders, 'Content-Type': 'image/png' } })
    },
  }]
}
