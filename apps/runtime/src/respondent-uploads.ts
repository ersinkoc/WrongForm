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
const scanPollMs = 500
const scanWaitMs = 45_000
const fileIdPattern = /^fil_[0-9A-HJKMNP-TV-Z]{26}$/u

function scanPending(response: Response) {
  return response.headers.get('X-WF-File-Scan') === 'pending'
}

function waitForPoll(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, scanPollMs)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

async function waitForFileScan(location: string, headers: HeadersInit, request: typeof fetch, userSignal?: AbortSignal): Promise<Response> {
  const url = new URL(location)
  userSignal?.throwIfAborted()
  const expiry = AbortSignal.timeout(scanWaitMs)
  const controller = new AbortController()
  const { signal } = controller
  const cancel = () => controller.abort(userSignal?.reason)
  const expire = () => controller.abort(expiry.reason)
  userSignal?.addEventListener('abort', cancel, { once: true })
  expiry.addEventListener('abort', expire, { once: true })
  try {
    for (;;) {
      await waitForPoll(signal)
      const response = await request(url, { method: 'HEAD', headers, redirect: 'error', signal })
      if (response.status !== 200 || response.headers.get('Tus-Resumable') !== '1.0.0') throw new Error('The upload scan status could not be read')
      if (!scanPending(response)) return response
    }
  } finally {
    userSignal?.removeEventListener('abort', cancel)
    expiry.removeEventListener('abort', expire)
  }
}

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
  const scanHeaders = { ...headers, 'Tus-Resumable': '1.0.0' }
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
    const awaitingScan = new WeakSet<File>()
    const field: UploadApi = {
      ...local,
      async cancel(file) {
        const url = locations.get(file)
        if (url === undefined) return
        if (awaitingScan.delete(file)) {
          locations.delete(file)
          return
        }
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
          const { response, url } = await uploadTusFile(file, {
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
          let ready = response
          if (options?.waitForScan && scanPending(response)) {
            awaitingScan.add(file)
            options.onScanPending?.()
            ready = await waitForFileScan(url, scanHeaders, request ?? fetch, options.signal)
          }
          locations.delete(file)
          awaitingScan.delete(file)
          const stored = publishedFile(file, ready)
          if (options?.retainLocalPreview) previews.set(stored.fileId, file)
          return stored
        } catch (error) {
          if (error instanceof TusRequestError && [404, 410, 422].includes(error.status)) {
            locations.delete(file)
            awaitingScan.delete(file)
          }
          throw error
        }
      },
    }
    fields.set(pathJson, field)
    return field
  }
  return { uploads, forField }
}
