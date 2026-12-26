import { v } from '@oxog/vld'
import type { DatabasePools, InstallationKeySource, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import type { HttpRoute } from '../../http/route.js'
import { withRespondentSession } from '../respondent/session-access.js'
import { assignedThemeMedia } from '../themes/assigned-media.js'
import { imageMediaRow } from './image-upload.js'
import { createPrivateFileLinks, fileLinkResponses, fileLinkSchema } from './private-file-links.js'
import { privateFileResponse, unavailableFile } from './private-file-response.js'
import { respondentFileIdSchema } from './tus-protocol.js'
import { uploadStorageFor, uploadStorageNames, type UploadStorageSelection } from './upload-records.js'

const mediaFile = fileLinkSchema.extend({
  size: v.number().int().nonnegative(), sha256: v.string().regex(/^[0-9a-f]{64}$/u), protectedContent: v.boolean(),
})

export function createRespondentMediaRoute({ database, kernel, storage, masterKey, publicUrl, content }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'requests'>
  readonly storage: UploadStorageSelection
  readonly masterKey: InstallationKeySource
  readonly publicUrl: string
  readonly content?: Pick<TenantContentRouter, 'write'>
}): HttpRoute {
  const links = createPrivateFileLinks(storage, masterKey, publicUrl)
  const adapters = uploadStorageNames(storage)
  return {
    path: '/api/public/v1/sessions/{id}/media/{fileId}/url', method: 'get', operationId: 'getRespondentMediaLink',
    summary: 'Read an image from the respondent form or its assigned theme',
    responses: { 200: { ...fileLinkResponses[200], description: 'Short-lived image link, or image bytes when streaming is requested' },
      206: { description: 'Partial image', contentType: 'application/octet-stream' } },
    parameters: [
      { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema },
      { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema },
      { in: 'header', name: 'X-WF-Media-Transport', required: false, schema: v.string() },
    ],
    async handler({ request, params, customDomain }) {
      const id = respondentSessionIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { now } = kernel.requests.require()
      const stream = request.headers.get('x-wf-media-transport') === 'stream'
      const selected = await withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent, _linkAtLimit, authority) => {
        const { tenantId } = respondent.link
        const [file] = await tx.query(`
          SELECT f.adapter, f.storage_key AS "storageKey", f.name, f.mime, f.size::float8 AS size, f.sha256,
            f.content_key_version IS NOT NULL AS "protectedContent"
          FROM core.form_version_media m
          JOIN core.files f ON f.tenant_id = m.tenant_id AND f.id = m.file_id
          WHERE m.tenant_id = $1 AND m.form_id = $2 AND m.version_id = $3 AND m.file_id = $4
            AND f.adapter = ANY($5::text[]) AND f.owner_type = 'form_media' AND f.status = 'clean' AND f.sha256 IS NOT NULL
        `, [tenantId, respondent.form.id, respondent.form.versionId, fileId, adapters])
        const [theme] = file ? [] : await assignedThemeMedia(tx, tenantId, respondent.form.id, { fileId, adapters })
        const media = theme ?? (file && mediaFile.parse(file))
        if (!media) return unavailableFile()
        const { adapter, storageKey, name, mime, size, sha256, protectedContent } = media
        if (protectedContent || !imageMediaRow.shape.mime.safeParse(mime).success) return unavailableFile()
        if (!stream) return links.issue(authority, { adapter, storageKey, name, mime }, { tenantId, fileId }, 'inline', now, customDomain?.origin)
        return { adapter, tenantId, file: { storageKey, name, mime, size, sha256 } }
      }, { includeContacts: false, ...(content && { content }) })
      if (selected instanceof Response) return selected
      const driver = uploadStorageFor(storage, selected.adapter)?.driver
      if (!driver) return unavailableFile()
      return privateFileResponse(request, driver, selected.file, { tenantId: selected.tenantId, fileId, disposition: 'inline' })
    },
  }
}
