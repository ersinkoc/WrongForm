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
  const attachments = createRespondentUploads('fixture-only', { endpoint, request })
  const api = attachments.forField(['items', 1, 'photo'])
  const onProgress = vi.fn()
  const original = new File(['mock'], 'test.png', { type: 'image/png' })
  const uploaded = await api.upload(original, { onProgress, retainLocalPreview: true })
  expect(uploaded).toEqual({ fileId, name: 'test.png', size: 3, mime: 'image/png' })
  expect(attachments.uploads.localPreview?.(fileId)).toBe(original)
  const headers = new Headers(request.mock.calls[0]?.[1]?.headers)
  expect(headers.get('Authorization')).toBe('Bearer fixture-only')
  expect(headers.get('Upload-Metadata')).toContain('fieldKey cGhvdG8=')
  expect(headers.get('Upload-Metadata')).toContain('path WyJpdGVtcyIsMSwicGhvdG8iXQ==')
  expect(onProgress.mock.calls).toEqual([[0, 4], [4, 4]])
})

test('reuses the acknowledged upload location when explicitly retrying the same selected File', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 201, headers: { ...tus, Location: endpoint + '/' + release } }))
    .mockRejectedValueOnce(new TypeError('connection closed'))
    .mockResolvedValueOnce(new Response(null, { status: 200, headers: { ...tus, 'Upload-Offset': '2', 'Upload-Length': '4' } }))
    .mockResolvedValueOnce(new Response(null, { status: 204, headers: finished }))
  const api = createRespondentUploads('fixture-only', { endpoint, request, retryDelays: [] }).forField(['photo'])
  const original = new File(['mock'], 'test.png', { type: 'image/png' })
  await expect(api.upload(original)).rejects.toThrow('connection closed')
  await expect(api.upload(original)).resolves.toMatchObject({ fileId })
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'PATCH', 'HEAD', 'PATCH'])
  expect(new Headers(request.mock.calls[3]?.[1]?.headers).get('Upload-Offset')).toBe('2')
})
