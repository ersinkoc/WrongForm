import { newId, WfError } from '@wrongform/kernel'
import type { StorageDriver } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { createHttpApp } from '../../http/app.js'
import { createPrivateImagePreview } from './private-image-preview.js'
import { privateFileResponse } from './private-file-response.js'

const file = { storageKey: 'private-storage-key', name: 'receipt.pdf', mime: 'application/pdf', size: 3, sha256: 'a'.repeat(64) }
const grant = { tenantId: 'tenant', fileId: 'file', disposition: 'attachment' } as const
const path = '/files/fixture'

function fixture(protectedContent?: Parameters<typeof privateFileResponse>[4], record = file,
  disposition: Parameters<typeof privateFileResponse>[3]['disposition'] = grant.disposition) {
  const driver = {
    head: vi.fn<StorageDriver['head']>(async () => ({ size: 3 })),
    get: vi.fn<StorageDriver['get']>(async (_key, range) => new Blob([
      range ? 'abc'.slice(range.start, range.end + 1) : 'abc',
    ]).stream()),
    put: vi.fn<StorageDriver['put']>(),
    delete: vi.fn<StorageDriver['delete']>(),
  }
  const app = createHttpApp({
    version: 'test', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    routes: (['get', 'head'] as const).map(method => ({
      method, path, operationId: `${method}PrivateFileFixture`, summary: 'Read an authorized private file',
      responses: { 200: { description: 'Private file' } },
      handler: ({ request }) => privateFileResponse(request, driver, record, { ...grant, disposition }, protectedContent),
    })),
  })
  return { driver, request: (init?: RequestInit) => app.fetch(new Request(`https://forms.example.test${path}`, init)) }
}

async function expectStorageUnavailable(response: Response) {
  expect(response.status).toBe(503)
  expect(response.headers.get('cache-control')).toBe('no-store')
  expect(response.headers.has('content-disposition')).toBe(false)
  expect(response.headers.has('etag')).toBe(false)
  const body = await response.text()
  expect(JSON.parse(body)).toMatchObject({ status: 503, code: 'plugin.unavailable', detail: 'Service Unavailable' })
  expect(body).not.toContain('private-')
}

test('reports an unavailable metadata store and can read the file after recovery', async () => {
  const { driver, request } = fixture()
  driver.head.mockRejectedValueOnce(new Error('private-provider-error'))
  await expectStorageUnavailable(await request())
  expect(driver.get).not.toHaveBeenCalled()
  const head = await request({ method: 'HEAD' })
  expect(head.status).toBe(200)
  expect(head.headers.get('content-length')).toBe('3')
  expect(driver.get).not.toHaveBeenCalled()
})

test('reports a stream opening failure and honors the byte range on retry', async () => {
  const { driver, request } = fixture()
  const range = { headers: { Range: 'bytes=1-1' } }
  driver.get.mockRejectedValueOnce(new Error('private-provider-error'))
  await expectStorageUnavailable(await request(range))
  const retried = await request(range)
  expect(retried.status).toBe(206)
  expect(retried.headers.get('content-range')).toBe('bytes 1-1/3')
  expect(await retried.text()).toBe('b')
})

test('reports protected stream opening failures without substituting a raw read', async () => {
  const open = vi.fn(async () => new Blob(['abc']).stream()).mockRejectedValueOnce(new Error('private-key-error'))
  const { driver, request } = fixture({ storageSize: 16, open })
  driver.head.mockResolvedValue({ size: 16 })
  await expectStorageUnavailable(await request())
  const retried = await request({ headers: { Range: 'bytes=1-1' } })
  expect(retried.status).toBe(200)
  expect(retried.headers.get('accept-ranges')).toBe('none')
  expect(await retried.text()).toBe('abc')
  expect(driver.get).not.toHaveBeenCalled()
})

test('keeps the normal missing-object response and propagates explicit application errors', async () => {
  const { driver, request } = fixture()
  driver.head.mockResolvedValueOnce(null)
  const missing = await request()
  expect(missing.status).toBe(404)
  expect(await missing.json()).toMatchObject({ code: 'file.not_found' })
  driver.get.mockRejectedValueOnce(new WfError('file.not_found', 'The file was not found'))
  expect((await request()).status).toBe(404)
})

test.each([
  { name: 'chart.data', mime: 'Image/SVG+XML; charset=utf-8' },
  { name: 'chart.SVGZ ', mime: 'image/png' },
])('serves $name as an opaque attachment for full, partial and metadata reads', async record => {
  const { request } = fixture(undefined, { ...file, ...record }, 'inline')
  for (const [init, status, body] of [
    [undefined, 200, 'abc'], [{ method: 'HEAD' }, 200, ''], [{ headers: { Range: 'bytes=1-1' } }, 206, 'b'],
  ] as const) {
    const response = await request(init)
    expect(response.status).toBe(status)
    expect(response.headers.get('content-type')).toBe('application/octet-stream')
    expect(response.headers.get('content-disposition')).toMatch(/^attachment;/u)
    expect(response.headers.get('content-security-policy')).toContain('sandbox')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await response.text()).toBe(body)
  }
})

test.each([
  ['text/plain', 'application/octet-stream'], ['Text/HTML', 'application/octet-stream'], ['application/xml', 'application/octet-stream'],
  ['application/atom+xml', 'application/octet-stream'], ['text/csv; charset=utf-8', 'text/csv; charset=utf-8'], ['application/json', 'application/json'],
])('describes a stored %s file as %s', async (mime, expected) => {
  const { request } = fixture(undefined, { ...file, name: 'notes.txt', mime }, 'inline')
  const response = await request()
  expect(response.headers.get('content-type')).toBe(expected)
  expect(response.headers.get('content-disposition')).toMatch(/^attachment;/u)
  expect(await response.text()).toBe('abc')
})

test('rejects encrypted or non-image rows before issuing presigned preview links', async () => {
  const presignGet = vi.fn(async () => 'https://s3.example.test/signed')
  const preview = createPrivateImagePreview({
    name: 's3',
    driver: { put: async () => {}, append: async () => {}, get: async () => new ReadableStream(), head: async () => null, delete: async () => {}, presignGet },
  }, Buffer.alloc(32, 7), 'https://forms.example.test')
  const scope = { tenantId: newId('tnt'), fileId: newId('fil') }
  const row = {
    adapter: 's3', storageKey: `t/${scope.tenantId}/2026/12/${scope.fileId}`, name: 'photo.png',
    mime: 'image/png', size: 12, sha256: 'a'.repeat(64), protectedContent: true,
  }
  const authority = { query: async () => [] }
  const now = new Date('2026-12-25T00:00:00Z')
  expect(() => preview.select(new Request('https://forms.example.test/media'), authority, row, scope, now))
    .toThrow(expect.objectContaining({ code: 'file.not_found' }))
  expect(() => preview.select(new Request('https://forms.example.test/media'), authority, { ...row, protectedContent: false, mime: 'text/html' }, scope, now))
    .toThrow(expect.objectContaining({ code: 'file.not_found' }))
  expect(presignGet).not.toHaveBeenCalled()
})
