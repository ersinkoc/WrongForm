import { terminateTusUpload, TusRequestError, uploadTusFile } from '@oxog/filekit/tus'
import { fileRefSchema, type UploadApi } from '@wrongform/plugin-sdk/client'

type FieldPath = readonly (string | number)[]

interface TransportOptions {
  readonly endpoint?: string
  readonly request?: typeof fetch
  readonly retryDelays?: readonly number[]
}

const uploadEndpoint = '/api/public/v1/uploads'
const defaultChunkSize = 1024 ** 2
const fileIdPattern = /^fil_[0-9A-HJKMNP-TV-Z]{26}$/u

function publishedFile(file: File, response: Response) {
  const { headers } = response
  const state = headers.get('X-WF-File-Status')
  const id = headers.get('X-WF-File-Id')
  const size = headers.get('X-WF-File-Size')
  if ((state !== 'clean' && state !== 'quarantined') || !id || !fileIdPattern.test(id) || size === null || !/^\d+$/u.test(size)) {
    throw new Error('The uploaded file is unavailable')
  }
  return fileRefSchema.parse({ fileId: id, name: file.name, size: Number(size), mime: headers.get('X-WF-File-Type') })
}

export function createRespondentUploads({ id, token }: { readonly id: string; readonly token: string }, { endpoint = uploadEndpoint, request, retryDelays }: TransportOptions = {}) {
  const previews = new Map<string, Blob>()
  const fields = new Map<string, UploadApi>()
  const headers = { Authorization: `Bearer ${token}` }
  const connection = { endpoint, headers, ...(request && { request }) }
  const local = {
    localPreview: (fileId: string) => previews.get(fileId),
    discardLocalPreview: (fileId: string) => { previews.delete(fileId) },
    async remove(fileId: string) {
      if (!fileIdPattern.test(fileId)) throw new Error('Invalid attachment ID')
      const origin = new URL(endpoint, globalThis.location?.href)
      const path = `/api/public/v1/sessions/${encodeURIComponent(id)}/attachments/${encodeURIComponent(fileId)}`
      const response = await (request ?? fetch)(new URL(path, origin), { method: 'DELETE', headers, redirect: 'error' })
      if (response.status !== 204) throw new Error('The attachment could not be removed')
      previews.delete(fileId)
    },
  }
  const uploads: UploadApi = {
    ...local,
    async upload() { throw new Error('The upload is missing its field path') },
  }
  function forField(path: FieldPath): UploadApi {
    const pathJson = JSON.stringify(path)
    const bound = fields.get(pathJson)
    if (bound) return bound
    const locations = new WeakMap<File, string>()
    const field: UploadApi = {
      ...local,
      async cancel(file) {
        const url = locations.get(file)
        if (url === undefined) return
        try { await terminateTusUpload(url, connection) } catch (error) {
          if (!(error instanceof TusRequestError) || ![404, 410].includes(error.status)) throw error
        }
        if (locations.get(file) === url) locations.delete(file)
      },
      async upload(file, options) {
        const fieldKey = path.at(-1)
        if (typeof fieldKey !== 'string') throw new Error('The upload field path is invalid')
        const resumeUrl = locations.get(file)
        try {
          const { response } = await uploadTusFile(file, {
            ...connection, chunkSize: defaultChunkSize,
            metadata: {
              fieldKey, path: pathJson, name: file.name, mime: file.type,
              ...(options?.replaceFileId !== undefined && { replaceFileId: options.replaceFileId }),
            },
            ...(resumeUrl !== undefined && { resumeUrl }), ...(retryDelays && { retryDelays }),
            ...(options?.signal && { signal: options.signal }),
            onUploadUrl: url => locations.set(file, url),
            onProgress: ({ uploaded, total }) => options?.onProgress?.(uploaded, total),
          })
          locations.delete(file)
          const stored = publishedFile(file, response)
          if (options?.retainLocalPreview) previews.set(stored.fileId, file)
          return stored
        } catch (error) {
          if (error instanceof TusRequestError && [404, 410, 422].includes(error.status)) locations.delete(file)
          throw error
        }
      },
    }
    fields.set(pathJson, field)
    return field
  }
  return { uploads, forField }
}
