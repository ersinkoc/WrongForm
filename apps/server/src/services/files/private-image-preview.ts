import { v } from '@oxog/vld'
import type { InstallationKeySource, SqlExecutor } from '@wrongform/kernel'
import type { HttpParameter, HttpRoute } from '../../http/route.js'
import { imageMediaRow } from './image-upload.js'
import { createPrivateFileLinks, fileLinkResponses, fileLinkSchema } from './private-file-links.js'
import { privateFileResponse, unavailableFile } from './private-file-response.js'
import { uploadStorageFor, type UploadStorageSelection } from './upload-records.js'

const imageFile = fileLinkSchema.extend({
  size: imageMediaRow.shape.size,
  sha256: v.string().regex(/^[0-9a-f]{64}$/u),
  protectedContent: v.boolean(),
})

export const imagePreviewColumns = `adapter, storage_key AS "storageKey", name, mime,
  size::float8 AS size, sha256, content_key_version IS NOT NULL AS "protectedContent"`
export const imagePreviewTransport: HttpParameter = {
  in: 'header', name: 'X-WF-Media-Transport', required: false, schema: v.string(),
}
export const imagePreviewResponses = {
  200: { ...fileLinkResponses[200], description: 'Private image bytes when streaming is requested, or a short-lived link' },
  206: { description: 'Partial image', contentType: 'application/octet-stream' },
  416: { description: 'Image byte range is unavailable' },
} satisfies HttpRoute['responses']

interface ImageScope {
  readonly tenantId: string
  readonly fileId: string
}

interface ImagePreview {
  readonly adapter: string
  readonly scope: ImageScope
  readonly file: Omit<v.infer<typeof imageFile>, 'adapter' | 'protectedContent'>
}

export function createPrivateImagePreview(storage: UploadStorageSelection, masterKey: InstallationKeySource, publicUrl: string) {
  const links = createPrivateFileLinks(storage, masterKey, publicUrl)
  return {
    select(request: Request, authority: SqlExecutor, row: unknown, scope: ImageScope, now: Date): ImagePreview | Promise<Response> {
      if (!row) return unavailableFile()
      const { adapter, storageKey, name, mime, size, sha256, protectedContent } = imageFile.parse(row)
      if (request.headers.get('x-wf-media-transport') !== 'stream') {
        return links.issue(authority, { adapter, storageKey, name, mime }, scope, 'inline', now)
      }
      if (protectedContent || !imageMediaRow.shape.mime.safeParse(mime).success) return unavailableFile()
      return { adapter, scope, file: { storageKey, name, mime, size, sha256 } }
    },
    open(request: Request, selected: Response | ImagePreview) {
      if (selected instanceof Response) return selected
      const driver = uploadStorageFor(storage, selected.adapter)?.driver
      if (!driver) return unavailableFile()
      return privateFileResponse(request, driver, selected.file, { ...selected.scope, disposition: 'inline' })
    },
  }
}
