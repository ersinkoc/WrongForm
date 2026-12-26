import { v } from '@oxog/vld'
import { digitizedOverlayAvailability, digitizedOverlayDraft } from '@wrongform/builder-core/query'
import { can, digitizeJobId, digitizeJobResult, formSchema, WfError } from '@wrongform/kernel'
import type { TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { formIdSchema } from '../../../api/schemas/forms.js'
import { jsonBodyRoute, jsonResponse } from '../../../http/json.js'
import type { HttpParameter, HttpRoute } from '../../../http/route.js'
import { findPdfOverlay, inspectPdfSource, readPdfSourceRecord, resolvePdfOverlay } from '../../documents/overlay-source.js'
import { loadDraft } from '../../drafts/draft-history.js'
import { storeOwnedUpload } from '../../files/owned-upload.js'
import { privateFileHeaders } from '../../files/private-file-links.js'
import { respondentFileIdSchema } from '../../files/tus-protocol.js'
import type { UploadStorageSelection } from '../../files/upload-records.js'
import { requireFormPermission, requireFormWorkspace, withFormReadScope, withFormScope } from '../../forms/form-access.js'
import type { FormScope } from '../../forms/form-access.js'
import { loadForm } from '../../forms/form-records.js'
import { requireCleanDigitizeSource } from './jobs.js'
import { prepareDigitizedOverlayPlacements } from './overlay-placement.js'
import { readDigitizeSourceBytes } from './sources.js'

const path = '/api/v1/forms/{id}/draft/digitized-overlay'
const formParameter: HttpParameter = { in: 'path', name: 'id', required: true, schema: formIdSchema }
const storedJob = v.strictObject({
  id: digitizeJobId, fileId: respondentFileIdSchema, overlayFileId: respondentFileIdSchema.nullable(), result: digitizeJobResult,
})

function canOpenOverlay(scope: FormScope, workspaceId: string) {
  return can(scope.permissions, 'ai:use') && can(scope.permissions, 'forms:create', { workspaceId }) &&
    can(scope.permissions, 'documents:manage', { workspaceId })
}

export function createDigitizedOverlayRoutes({ kernel, storage, scanFiles, content }: {
  readonly kernel: Pick<WrongformKernel, 'events' | 'hooks' | 'requests' | 'registries' | 'isCurrentPlugin'>
  readonly storage: UploadStorageSelection
  readonly scanFiles: boolean
  readonly content?: Pick<TenantContentRouter, 'read' | 'write'> | undefined
}): readonly HttpRoute[] {
  const readScope = withFormReadScope(kernel, content)
  const writeScope = withFormScope(kernel, content)
  return [{
    path, method: 'get', operationId: 'digitizedOverlayAvailability', summary: 'Check whether the form has an authorized digitized PDF layout',
    authentication: 'required', parameters: [formParameter],
    responses: { 200: { description: 'Digitized layout availability', schema: digitizedOverlayAvailability } },
    async handler({ params }) {
      const formId = formIdSchema.parse(params.id)
      const available = await readScope(async (tx, scope, authority) => {
        const { workspaceId } = await loadForm(tx, scope, formId, 'forms:read')
        if (authority !== tx) await requireFormWorkspace(authority, scope, 'forms:read', workspaceId)
        if (!canOpenOverlay(scope, workspaceId)) return false
        const { tenantId, actor } = scope
        const [record] = await tx.query(`
          SELECT j.id FROM core.ai_digitize_jobs j JOIN core.files f
            ON f.tenant_id = j.tenant_id AND f.id = j.file_id AND f.owner_type = 'ai' AND f.owner_id = j.workspace_id
          WHERE j.tenant_id = $1 AND j.applied_form_id = $2 AND j.workspace_id = $3
            AND j.requested_by = $4 AND j.requested_by_kind = $5 AND j.status = 'ready' AND j.source_kind = 'pdf'
            AND f.status = 'clean' AND f.sha256 IS NOT NULL AND (f.expires_at IS NULL OR f.expires_at > transaction_timestamp())
        `, [tenantId, formId, workspaceId, actor.id, actor.kind])
        return !!record && !!await findPdfOverlay(authority, kernel, tenantId)
      })
      return jsonResponse({ available }, 200, privateFileHeaders)
    },
  }, jsonBodyRoute({
    path, method: 'post', operationId: 'prepareDigitizedOverlay', summary: 'Open the digitized PDF as a private overlay draft',
    authentication: 'required', parameters: [formParameter],
    rateLimit: (_event, { tenantId, actor }) => tenantId && actor
      ? { namespace: 'pdf-source-upload', subject: tenantId + ':' + actor.id, limit: 30, windowMs: 300_000 } : null,
    body: v.strictObject({ rev: v.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }), maxBodyBytes: 512,
    responses: { 200: { description: 'Private source and suggested positions', schema: digitizedOverlayDraft }, 402: { description: 'Organization storage limit reached' } },
  }, async ({ request, params }, { rev }) => {
    const formId = formIdSchema.parse(params.id)
    const result = await writeScope(async (tx, scope, authority) => {
      const { tenantId, actor } = scope
      const draft = await loadDraft(tx, scope, formId)
      if (authority === tx) requireFormPermission(scope, 'documents:manage', draft.workspaceId)
      else await requireFormWorkspace(authority, scope, 'documents:manage', draft.workspaceId, true)
      if (!canOpenOverlay(scope, draft.workspaceId)) throw new WfError('auth.forbidden', 'AI and form creation permissions are required')
      if (draft.rev !== rev) throw new WfError('conflict.stale', 'The form draft has changed')
      const [record] = await tx.query(`
        SELECT id, file_id AS "fileId", overlay_file_id AS "overlayFileId", result FROM core.ai_digitize_jobs
        WHERE tenant_id = $1 AND applied_form_id = $2 AND workspace_id = $3 AND requested_by = $4
          AND requested_by_kind = $5 AND status = 'ready' AND source_kind = 'pdf' FOR UPDATE
      `, [tenantId, formId, draft.workspaceId, actor.id, actor.kind])
      if (!record) throw new WfError('ai.not_found', 'The digitization job was not found')
      const { id, fileId, overlayFileId, result } = storedJob.parse(record)
      const originalSource = await requireCleanDigitizeSource(tx, scope, draft.workspaceId, fileId, authority)
      const bytes = await readDigitizeSourceBytes(storage, originalSource, request.signal)
      const provider = await resolvePdfOverlay(authority, kernel, tenantId)
      const inspection = await inspectPdfSource(provider, bytes, [], request.signal)
      const originalForm = formSchema.parse(result.proposal.preview)
      const { placements, skipped } = prepareDigitizedOverlayPlacements(originalForm, draft.schema, result.extraction, inspection.pages,
        originalForm.settings.defaultLocale)
      const [current] = await tx.query(`
        SELECT id FROM core.forms WHERE tenant_id = $1 AND id = $2 AND workspace_id = $3 AND draft_rev = $4
          AND deleted_at IS NULL FOR SHARE
      `, [tenantId, formId, draft.workspaceId, rev])
      if (!current) throw new WfError('conflict.stale', 'The form draft has changed')
      request.signal.throwIfAborted()
      if (overlayFileId) {
        const { fileId, name, mime, size, status } = await readPdfSourceRecord(tx, tenantId, formId, overlayFileId)
        return { source: { fileId, name, mime, size, status }, placements, skipped }
      }
      const { name, mime, size } = originalSource
      const { file, status } = await storeOwnedUpload(tx, authority, scope, kernel, storage, { type: 'template', id: formId }, {
        name, mime, size, stream: () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes); controller.close() } }),
      }, scanFiles, 'The PDF could not be accepted', async file => {
        await tx.query(`
          UPDATE core.ai_digitize_jobs SET overlay_file_id = $3
          WHERE tenant_id = $1 AND id = $2 AND overlay_file_id IS NULL
        `, [tenantId, id, file.fileId])
      })
      return { source: { ...file, status }, placements, skipped }
    })
    return jsonResponse(digitizedOverlayDraft.parse(result), 200, privateFileHeaders)
  })]
}
