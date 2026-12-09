import type { DatabasePools, TenantContentRouter, WrongformKernel } from '@wrongform/kernel'
import { respondentSessionIdSchema } from '../../api/schemas/respondent.js'
import type { HttpRoute } from '../../http/route.js'
import { withRespondentSession } from '../respondent/session-access.js'
import { assignedThemeMedia } from '../themes/assigned-media.js'
import { createPrivateFileLinks, fileLinkResponses } from './private-file-links.js'
import { respondentFileIdSchema } from './tus-protocol.js'
import { uploadStorageNames, type UploadStorageSelection } from './upload-records.js'

export function createRespondentMediaRoute({ database, kernel, storage, masterKey, publicUrl, content }: {
  readonly database: DatabasePools
  readonly kernel: Pick<WrongformKernel, 'requests'>
  readonly storage: UploadStorageSelection
  readonly masterKey: Uint8Array
  readonly publicUrl: string
  readonly content?: Pick<TenantContentRouter, 'write'>
}): HttpRoute {
  const links = createPrivateFileLinks(storage, masterKey, publicUrl)
  const adapters = uploadStorageNames(storage)
  return {
    path: '/api/public/v1/sessions/{id}/media/{fileId}/url', method: 'get', operationId: 'getRespondentMediaLink',
    summary: 'Get an image from the respondent form or its assigned theme', responses: fileLinkResponses,
    parameters: [
      { in: 'path', name: 'id', required: true, schema: respondentSessionIdSchema },
      { in: 'path', name: 'fileId', required: true, schema: respondentFileIdSchema },
    ],
    async handler({ request, params, customDomain }) {
      const id = respondentSessionIdSchema.parse(params.id)
      const fileId = respondentFileIdSchema.parse(params.fileId)
      const { now } = kernel.requests.require()
      return withRespondentSession(database, id, request.headers.get('authorization'), now, customDomain?.tenantId, async (tx, respondent, _linkAtLimit, authority) => {
        const { tenantId } = respondent.link
        const [file] = await tx.query(`
          SELECT f.adapter, f.storage_key AS "storageKey", f.name, f.mime FROM core.form_version_media m
          JOIN core.files f ON f.tenant_id = m.tenant_id AND f.id = m.file_id
          WHERE m.tenant_id = $1 AND m.form_id = $2 AND m.version_id = $3 AND m.file_id = $4
            AND f.adapter = ANY($5::text[]) AND f.owner_type = 'form_media' AND f.status = 'clean' AND f.sha256 IS NOT NULL
        `, [tenantId, respondent.form.id, respondent.form.versionId, fileId, adapters])
        const [theme] = file ? [] : await assignedThemeMedia(tx, tenantId, respondent.form.id, { fileId, adapters })
        const media = theme ? { adapter: theme.adapter, storageKey: theme.storageKey, name: theme.name, mime: theme.mime } : file
        return links.issue(authority, media, { tenantId, fileId }, 'inline', now, customDomain?.origin)
      }, { includeContacts: false, ...(content && { content }) })
    },
  }
}
