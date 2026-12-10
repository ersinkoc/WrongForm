import { expect, test, vi } from 'vitest'
import { createRespondentUploads } from './respondent-uploads.js'

const endpoint = 'https://forms.example.test/api/public/v1/uploads'
const release = 'upl_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const fileId = 'fil_01ARZ3NDEKTSV4RRFFQ69G5FAV'
const tus = { 'Tus-Resumable': '1.0.0' }
const finished = {
  ...tus, 'Upload-Offset': '4', 'X-WF-File-Id': fileId,
  'X-WF-File-Type': 'image/png', 'X-WF-File-Size': '3', 'X-WF-File-Status': 'clean',
}

test('scopes metadata to the published repeat field and returns the verified file size and type', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: endpoint + '/' + release } }))
    .mockResolvedValueOnce(new Response(null, { status: 204, headers: finished }))
  const attachments = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request })
  const api = attachments.forField(['items', 1, 'photo'])
  const onProgress = vi.fn()
  const original = new File(['mock'], 'test.png', { type: 'image/png' })
  const uploaded = await api.upload(original, { onProgress, retainLocalPreview: true, replaceFileId: fileId })
  expect(uploaded).toEqual({ fileId, name: 'test.png', size: 3, mime: 'image/png' })
  expect(attachments.uploads.localPreview?.(fileId)).toBe(original)
  const headers = new Headers(request.mock.calls[0]?.[1]?.headers)
  expect(headers.get('Authorization')).toBe('Bearer fixture-only')
  expect(headers.get('Upload-Metadata')).toContain('fieldKey cGhvdG8=')
  expect(headers.get('Upload-Metadata')).toContain('path WyJpdGVtcyIsMSwicGhvdG8iXQ==')
  expect(headers.get('Upload-Metadata')).toContain('replaceFileId ' + Buffer.from(fileId).toString('base64'))
  expect(onProgress.mock.calls).toEqual([[0, 4], [4, 4]])
})

test('reuses the acknowledged upload location when explicitly retrying the same selected File', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: endpoint + '/' + release } }))
    .mockRejectedValueOnce(new TypeError('connection closed'))
    .mockResolvedValueOnce(new Response(null, { status: 200, headers: { ...tus, 'Upload-Offset': '2', 'Upload-Length': '4' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204, headers: finished }))
  const api = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request, retryDelays: [] }).forField(['photo'])
  const original = new File(['mock'], 'test.png', { type: 'image/png' })
  await expect(api.upload(original)).rejects.toThrow('connection closed')
  await expect(api.upload(original)).resolves.toMatchObject({ fileId })
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'PATCH', 'HEAD', 'PATCH'])
  expect(new Headers(request.mock.calls[3]?.[1]?.headers).get('Upload-Offset')).toBe('2')
})

test('removes a draft attachment by its persistent ID and terminates an interrupted tus upload', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: endpoint + '/' + release } }))
    .mockRejectedValueOnce(new TypeError('connection failed'))
    .mockResolvedValueOnce(new Response(null, { status: 204, headers: tus }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const attachments = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request, retryDelays: [] })
  const api = attachments.forField(['receipt'])
  const original = new File(['mock'], 'test.txt', { type: 'text/plain' })
  await expect(api.upload(original)).rejects.toThrow('connection failed')
  await api.cancel?.(original)
  await api.remove?.(fileId)
  expect(request.mock.calls.slice(2).map(([url, options]) => ({ url, method: options?.method }))).toEqual([
    { url: new URL(endpoint + '/' + release), method: 'DELETE' },
    { url: new URL(`/api/public/v1/sessions/rs_fixture/attachments/${fileId}`, endpoint), method: 'DELETE' },
  ])
})

test('waits on the same scoped resource without AbortSignal.any before adopting a scanned capture', async () => {
  vi.useFakeTimers()
  const abortAny = vi.spyOn(AbortSignal, 'any').mockImplementation(() => {
    throw new TypeError('AbortSignal.any is unavailable')
  })
  try {
    const resource = endpoint + '/' + release
    const pending = { ...finished, 'Upload-Length': '4', 'X-WF-File-Status': 'quarantined', 'X-WF-File-Scan': 'pending' }
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: resource } }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: pending }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: pending }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { ...finished, 'Upload-Length': '4' } }))
    const api = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request }).forField(['sign'])
    const announced = vi.fn()
    const saved = vi.fn()
    const upload = api.upload(new File(['mock'], 'sign.png', { type: 'image/png' }), {
      waitForScan: true, onScanPending: announced, signal: new AbortController().signal,
    })
    const finishedUpload = upload.then(saved, () => undefined)
    await vi.advanceTimersByTimeAsync(0)
    expect(announced).toHaveBeenCalledOnce()
    expect(saved).not.toHaveBeenCalled()
    await vi.runAllTimersAsync()
    await upload
    await finishedUpload
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ fileId }))
    for (const [url, options] of request.mock.calls.slice(2)) {
      expect(url).toEqual(new URL(resource))
      expect(options).toMatchObject({ method: 'HEAD', redirect: 'error' })
      expect(new Headers(options?.headers).get('authorization')).toBe('Bearer fixture-only')
    }
    expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'PATCH', 'HEAD', 'HEAD'])
  } finally {
    abortAny.mockRestore()
    vi.useRealTimers()
  }
})

test('drops a rejected capture location and preserves the preview until a later accepted save', async () => {
  vi.useFakeTimers()
  try {
    const resource = endpoint + '/' + release
    const pending = { ...finished, 'X-WF-File-Status': 'quarantined', 'X-WF-File-Scan': 'pending' }
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: resource } }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: pending }))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { ...tus, 'X-WF-File-Status': 'rejected' } }))
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: resource } }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: finished }))
    const scope = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request })
    const api = scope.forField(['sign'])
    const original = new File(['mock'], 'sign.png', { type: 'image/png' })
    const refused = expect(api.upload(original, { waitForScan: true, retainLocalPreview: true })).rejects.toThrow('unavailable')
    await vi.runAllTimersAsync()
    await refused
    expect(api.localPreview?.(fileId)).toBeUndefined()
    await expect(api.upload(original, { waitForScan: true, retainLocalPreview: true })).resolves.toMatchObject({ fileId })
    expect(api.localPreview?.(fileId)).toBe(original)
    expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'PATCH', 'HEAD', 'POST', 'PATCH'])
  } finally { vi.useRealTimers() }
})

test('resumes a completed capture on a new HEAD after the scan status request fails', async () => {
  vi.useFakeTimers()
  try {
    const resource = endpoint + '/' + release
    const pending = { ...finished, 'Upload-Length': '4', 'X-WF-File-Status': 'quarantined', 'X-WF-File-Scan': 'pending' }
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: resource } }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: pending }))
      .mockRejectedValueOnce(new TypeError('connection closed'))
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { ...finished, 'Upload-Length': '4' } }))
    const api = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request, retryDelays: [] }).forField(['sign'])
    const artifact = new File(['mock'], 'sign.png', { type: 'image/png' })
    const failed = expect(api.upload(artifact, { waitForScan: true })).rejects.toThrow('connection closed')
    await vi.runAllTimersAsync()
    await failed
    await expect(api.upload(artifact, { waitForScan: true })).resolves.toMatchObject({ fileId })
    expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'PATCH', 'HEAD', 'HEAD'])
  } finally { vi.useRealTimers() }
})

test('aborts waiting on a completed capture and preserves its private transfer', async () => {
  vi.useFakeTimers()
  try {
    const resource = endpoint + '/' + release
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: resource } }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: {
        ...finished, 'X-WF-File-Status': 'quarantined', 'X-WF-File-Scan': 'pending',
      } }))
    const api = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request }).forField(['sign'])
    const artifact = new File(['mock'], 'sign.png', { type: 'image/png' })
    const controller = new AbortController()
    const canceled = expect(api.upload(artifact, { waitForScan: true, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    await vi.advanceTimersByTimeAsync(0)
    controller.abort()
    await canceled
    await api.cancel?.(artifact)
    expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'PATCH'])
  } finally { vi.useRealTimers() }
})

test('aborts an in-flight scan status request at the capture deadline', async () => {
  vi.useFakeTimers()
  const expiry = new AbortController()
  const deadline = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(expiry.signal)
  try {
    const resource = endpoint + '/' + release
    const request = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: resource } }))
      .mockResolvedValueOnce(new Response(null, { status: 204, headers: {
        ...finished, 'X-WF-File-Status': 'quarantined', 'X-WF-File-Scan': 'pending',
      } }))
      .mockImplementationOnce(async (_url, options) => {
        const signal = options?.signal
        if (!signal) throw new Error('Missing scan request signal')
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      })
    const api = createRespondentUploads({ id: 'rs_fixture', token: 'fixture-only' }, { endpoint, request }).forField(['sign'])
    const caller = new AbortController()
    const file = new File(['mock'], 'sign.png', { type: 'image/png' })
    const reason = new DOMException('Scan deadline elapsed', 'TimeoutError')
    const timedOut = expect(api.upload(file, { waitForScan: true, signal: caller.signal })).rejects.toBe(reason)
    await vi.advanceTimersByTimeAsync(500)
    expect(deadline).toHaveBeenCalledWith(45_000)
    expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'PATCH', 'HEAD'])
    expiry.abort(reason)
    await timedOut
    expect(caller.signal.aborted).toBe(false)
  } finally {
    deadline.mockRestore()
    vi.useRealTimers()
  }
})
