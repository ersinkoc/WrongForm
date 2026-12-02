import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import { expect, test } from 'vitest'
import { prepareStaticFile, serveStaticFile } from './static-web-files.js'

const bytes = Buffer.from('const example = "repeated sample JavaScript"\n'.repeat(256))
const file = prepareStaticFile(bytes, 'text/javascript')
const request = (headers?: HeadersInit, method = 'GET') => new Request('https://forms.example.test/runtime.js', { method, ...(headers && { headers }) })

test('matches preferred compression, validators and decoded bytes', async () => {
  const identity = serveStaticFile(request(), file)
  const brotli = serveStaticFile(request({ 'Accept-Encoding': 'gzip;q=0.7, br' }), file)
  const gzip = serveStaticFile(request({ 'Accept-Encoding': 'br;q=0, *;q=0.5' }), file)
  expect(identity.headers.get('content-encoding')).toBeNull()
  expect(brotli.headers.get('content-encoding')).toBe('br')
  expect(gzip.headers.get('content-encoding')).toBe('gzip')
  expect(brotli.headers.get('vary')).toBe('Accept-Encoding')
  expect(brotliDecompressSync(Buffer.from(await brotli.arrayBuffer()))).toEqual(bytes)
  expect(gunzipSync(Buffer.from(await gzip.arrayBuffer()))).toEqual(bytes)
  const tag = brotli.headers.get('etag') ?? expect.unreachable('Expected a Brotli ETag')
  expect(tag).not.toBe(identity.headers.get('etag'))
  expect(serveStaticFile(request({ 'Accept-Encoding': 'br', 'If-None-Match': tag }), file).status).toBe(304)
  expect(serveStaticFile(request({ 'Accept-Encoding': 'gzip', 'If-None-Match': tag }), file).status).toBe(200)
  const head = serveStaticFile(request({ 'Accept-Encoding': 'br' }, 'HEAD'), file)
  expect(head.body).toBeNull()
  expect(head.headers.get('content-length')).toBe(brotli.headers.get('content-length'))
  expect(serveStaticFile(request({ 'Accept-Encoding': 'br;q=0.2, identity' }), file).headers.get('content-encoding')).toBeNull()
  expect(serveStaticFile(request({ 'Accept-Encoding': '*;q=0' }), file).status).toBe(406)
})
