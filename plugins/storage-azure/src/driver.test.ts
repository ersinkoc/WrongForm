import { BlobServiceClient } from '@azure/storage-blob'
import type { HttpOperationResponse, WebResource } from '@azure/storage-blob'
import { expect, test } from 'vitest'
import { createAzureDriver } from './driver.js'

const container = 'wrongform-private'
const key = 'tenant/files/example'
const partSize = 8 * 1024 ** 2
const mime = 'application/octet-stream'
const text = new TextEncoder()

function reply(request: WebResource, status: number, values: Record<string, string> = {}, bodyAsText?: string): HttpOperationResponse {
  const headers = request.headers.clone()
  for (const name of headers.headerNames()) headers.remove(name)
  for (const [name, value] of Object.entries(values)) headers.set(name, value)
  return { request, status, headers, ...(bodyAsText !== undefined && { bodyAsText }) }
}

function peer(handle: (request: WebResource) => HttpOperationResponse) {
  const requests: WebResource[] = []
  const client = new BlobServiceClient('https://fixture.blob.core.windows.net', undefined, {
    retryOptions: { maxTries: 1 },
    httpClient: { async sendRequest(request) {
      requests.push(request)
      return handle(request)
    } },
  }).getContainerClient(container)
  return { driver: createAzureDriver(client), requests }
}

function stream(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

test('uploads the exact bytes of a small private blob in one request', async () => {
  const { driver, requests } = peer(request => reply(request, 201))
  await driver.put(key, stream(text.encode('ab'), text.encode('c')), { size: 3, mime })
  await driver.put(key, stream(), { size: 0, mime })
  await expect(driver.put(key, stream(text.encode('short')), { size: 9, mime })).rejects.toThrow('shorter')
  expect(requests.map(({ method, url, headers, body }) => [
    method, new URL(url).pathname, headers.get('x-ms-blob-content-type'), headers.get('x-ms-blob-public-access'), body,
  ])).toEqual([
    ['PUT', '/' + container + '/' + key, mime, undefined, text.encode('abc')],
    ['PUT', '/' + container + '/' + key, mime, undefined, new Uint8Array()],
  ])
})

test('stages bounded blocks and commits exactly the IDs from this write in order', async () => {
  const { driver, requests } = peer(request => reply(request, 201))
  const tail = text.encode('tail')
  await driver.put(key, stream(new Uint8Array(partSize - 1), new Uint8Array([1]), tail), { size: partSize + tail.length, mime })
  const commands = requests.map(({ url }) => new URL(url).searchParams)
  expect(commands.map(query => query.get('comp'))).toEqual(['block', 'block', 'blocklist'])
  expect(requests[0]?.body).toMatchObject({ byteLength: partSize })
  expect(requests[1]?.body).toEqual(tail)
  const ids = commands.slice(0, 2).map(query => query.get('blockid'))
  expect(ids[0]).toHaveLength(ids[1]?.length ?? 0)
  expect(ids[0]).not.toBe(ids[1])
  expect(requests[2]?.body).toContain(`<Latest>${ids[0]}</Latest><Latest>${ids[1]}</Latest>`)
  expect(requests[2]?.headers.get('x-ms-blob-content-type')).toBe(mime)
})

test('leaves old committed blobs intact on failure and isolates retried block IDs', async () => {
  const { driver, requests } = peer(request => reply(request, 201))
  const first = new Uint8Array(partSize)
  const size = partSize + 1
  await expect(driver.put(key, stream(first), { size, mime })).rejects.toThrow('shorter')
  expect(requests).toHaveLength(1)
  await driver.put(key, stream(first, new Uint8Array([1])), { size, mime })
  const commands = requests.map(({ url }) => new URL(url).searchParams)
  expect(commands.map(query => query.get('comp'))).toEqual(['block', 'block', 'block', 'blocklist'])
  expect(commands[0]?.get('blockid')).not.toBe(commands[1]?.get('blockid'))
  const failed = peer(request => reply(request, 500))
  await expect(failed.driver.put(key, stream(first, new Uint8Array([1])), { size, mime })).rejects.toMatchObject({ statusCode: 500 })
  expect(failed.requests).toHaveLength(1)
})

test('distinguishes missing from denied blobs and pages through the exact prefix', async () => {
  const { driver, requests } = peer(request => {
    const { method, url } = request
    const { searchParams, pathname } = new URL(url)
    if (method === 'HEAD') {
      if (pathname.endsWith('/missing')) return reply(request, 404, { 'x-ms-error-code': 'BlobNotFound' })
      if (pathname.endsWith('/denied')) return reply(request, 403, { 'x-ms-error-code': 'AuthorizationFailure' })
      return reply(request, 200, { 'content-length': '7' })
    }
    if (method === 'DELETE') return reply(request, 404, { 'x-ms-error-code': 'BlobNotFound' })
    const last = searchParams.has('marker')
    const name = last ? 'tenant/files/second' : 'tenant/files/first'
    const marker = last ? '' : 'page2'
    return reply(request, 200, { 'content-type': 'application/xml' },
      `<EnumerationResults><Blobs><Blob><Name>${name}</Name><Properties><Content-Length>7</Content-Length></Properties></Blob></Blobs><NextMarker>${marker}</NextMarker></EnumerationResults>`)
  })
  expect(await driver.head(key)).toEqual({ size: 7 })
  expect(await driver.head('tenant/missing')).toBeNull()
  await expect(driver.head('tenant/denied')).rejects.toMatchObject({ statusCode: 403 })
  const result = []
  for await (const entry of driver.list('tenant/files/')) result.push(entry)
  expect(result).toEqual([
    { key: 'tenant/files/first', size: 7 }, { key: 'tenant/files/second', size: 7 },
  ])
  expect(requests.slice(-2).map(({ url }) => {
    const query = new URL(url).searchParams
    return [query.get('prefix'), query.get('marker')]
  })).toEqual([['tenant/files/', null], ['tenant/files/', 'page2']])
  await driver.delete('tenant/missing')
  expect(requests.at(-1)).toMatchObject({ method: 'DELETE' })
})
