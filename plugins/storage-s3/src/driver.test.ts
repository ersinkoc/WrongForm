import { S3Client } from '@aws-sdk/client-s3'
import { expect, test } from 'vitest'
import { createS3Driver } from './driver.js'

const bucket = 'wrongform-private'
const key = 'tenant/files/example'
const partSize = 8 * 1024 ** 2
const mime = 'application/octet-stream'
const text = new TextEncoder()
const decode = new TextDecoder()

interface Request {
  readonly method: string
  readonly path: string
  readonly headers: Readonly<Record<string, string>>
  readonly query: Readonly<Record<string, string | undefined>>
  readonly body?: unknown
}

function reply(statusCode: number, headers: Record<string, string> = {}, body?: Uint8Array | ReadableStream<Uint8Array>) {
  return { response: { statusCode, headers, body } }
}

function peer(handle: (request: Request) => ReturnType<typeof reply>) {
  const requests: Request[] = []
  const client = new S3Client({
    region: 'us-east-1', credentials: { accessKeyId: 'fixture', secretAccessKey: 'fixture' }, maxAttempts: 1,
    requestChecksumCalculation: 'WHEN_SUPPORTED',
    requestHandler: {
      async handle(request: Request) {
        requests.push(request)
        return handle(request)
      },
    },
  })
  return { driver: createS3Driver(client, bucket), requests }
}

function stream(...chunks: Uint8Array[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  })
}

test('performs one private write after checking the exact length of small objects', async () => {
  const { driver, requests } = peer(() => reply(200))
  await driver.put(key, stream(text.encode('ab'), text.encode('c')), { size: 3, mime })
  await driver.put(key, stream(), { size: 0, mime })
  await expect(driver.put(key, stream(text.encode('long')), { size: 1, mime })).rejects.toThrow('declared size')
  expect(requests.map(({ body, headers, method, path }) => [
    method, path, body instanceof Uint8Array ? decode.decode(body) : undefined,
    headers['content-type'], headers['x-amz-acl'],
  ])).toEqual([
    ['PUT', '/' + key, 'abc', mime, undefined],
    ['PUT', '/' + key, '', mime, undefined],
  ])
})

function multipart({ method, query, headers }: Request) {
  if (method === 'POST' && query.uploads !== undefined) {
    return reply(200, {}, text.encode('<InitiateMultipartUploadResult><UploadId>fixture-upload</UploadId></InitiateMultipartUploadResult>'))
  }
  if (method === 'PUT') return reply(200, {
    etag: '"part-' + query.partNumber + '"',
    'x-amz-checksum-crc32': headers['x-amz-checksum-crc32'] ?? '',
  })
  if (method === 'POST') return reply(200, {}, text.encode('<CompleteMultipartUploadResult><ETag>"object"</ETag></CompleteMultipartUploadResult>'))
  return reply(204)
}

test('streams bounded multipart segments and commits ETags in order', async () => {
  const { driver, requests } = peer(multipart)
  const tail = text.encode('tail')
  await driver.put(key, stream(new Uint8Array(partSize - 1), new Uint8Array([1]), tail), { size: partSize + tail.length, mime })
  expect(requests.map(({ method, query }) => [method, query.uploadId, query.partNumber])).toEqual([
    ['POST', undefined, undefined], ['PUT', 'fixture-upload', '1'], ['PUT', 'fixture-upload', '2'], ['POST', 'fixture-upload', undefined],
  ])
  expect(requests[0]?.headers['x-amz-acl']).toBeUndefined()
  expect(requests[1]?.body).toMatchObject({ byteLength: partSize })
  expect(requests[2]?.body).toEqual(tail)
  expect(requests[3]?.body).toMatch(/<PartNumber>1<\/PartNumber>.*<PartNumber>2<\/PartNumber>/u)
  expect(requests[3]?.body).toMatch(/<ChecksumCRC32>[^<]+<\/ChecksumCRC32>/u)
})

test('aborts only its multipart upload when bytes or storage fail', async () => {
  const { driver, requests } = peer(multipart)
  await expect(driver.put(key, stream(new Uint8Array(partSize)), { size: partSize + 1, mime })).rejects.toThrow('shorter')
  expect(requests.map(({ method, query }) => [method, query.uploadId])).toEqual([
    ['POST', undefined], ['PUT', 'fixture-upload'], ['DELETE', 'fixture-upload'],
  ])
  const failed = peer(request => request.method === 'PUT' ? reply(500) : multipart(request))
  await expect(failed.driver.put(key, stream(new Uint8Array(partSize + 1)), { size: partSize + 1, mime })).rejects.toMatchObject({ $metadata: { httpStatusCode: 500 } })
  expect(failed.requests.at(-1)).toMatchObject({ method: 'DELETE', query: { uploadId: 'fixture-upload' } })
})

test('reads and removes exact objects and traverses a paginated private prefix', async () => {
  const { driver, requests } = peer(({ method, path, query }) => {
    if (method === 'HEAD') {
      if (path.endsWith('/missing')) return reply(404)
      if (path.endsWith('/unavailable')) return reply(403)
      return reply(200, { 'content-length': '7' })
    }
    if (method === 'DELETE') return reply(204)
    if (query['list-type'] === '2') return query['continuation-token']
      ? reply(200, {}, text.encode('<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>tenant/files/second</Key><Size>2</Size></Contents></ListBucketResult>'))
      : reply(200, {}, text.encode('<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>page2</NextContinuationToken><Contents><Key>tenant/files/first</Key><Size>1</Size></Contents></ListBucketResult>'))
    return reply(206, { 'content-length': '4', 'content-range': 'bytes 1-4/7' }, stream(text.encode('part')))
  })
  expect(await driver.head(key)).toEqual({ size: 7 })
  expect(await driver.head('tenant/missing')).toBeNull()
  await expect(driver.head('tenant/unavailable')).rejects.toMatchObject({ $metadata: { httpStatusCode: 403 } })
  expect(await new Response(await driver.get(key, { start: 1, end: 4 })).text()).toBe('part')
  expect(requests.at(-1)).toMatchObject({ path: '/' + key, headers: { range: 'bytes=1-4' } })
  const entries = []
  for await (const entry of driver.list('tenant/files/')) entries.push(entry)
  expect(entries).toEqual([
    { key: 'tenant/files/first', size: 1 }, { key: 'tenant/files/second', size: 2 },
  ])
  expect(requests.slice(-2).map(({ query }) => [query.prefix, query['continuation-token']])).toEqual([
    ['tenant/files/', undefined], ['tenant/files/', 'page2'],
  ])
  await driver.delete(key)
  expect(requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/' + key })
})

test('rejects a provider response that ignores the requested range', async () => {
  const { driver } = peer(() => reply(200, { 'content-length': '4' }, stream(text.encode('full'))))
  await expect(driver.get(key, { start: 5, end: 8 })).rejects.toThrow('S3 did not return the requested byte range')
})
