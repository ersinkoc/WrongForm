import type { PdfRenderInput } from '@wrongform/plugin-sdk'
import type { RequestTransport } from '@oxog/requestkit'
import { expect, test, vi } from 'vitest'
import { createPdfRendererTransport, pdfRendererConfiguration } from './pdf-renderer-transport.js'

const token = 'synthetic-only-renderer-transport-token'
const configuration = { origin: 'http://renderer:3000', token }
const address = { address: '172.20.0.10', family: 4 }
const input: PdfRenderInput = {
  html: '<h1>WrongForm PDF fixture</h1>', assets: { 'assets/example.css': new Uint8Array([9, 8, 7]) },
  paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
  metadataAt: '2026-03-16T08:30:12.123Z',
}

test('posts the expected PDF and raster payloads to one private renderer', async () => {
  const request = vi.fn<RequestTransport>()
    .mockResolvedValueOnce(new Response('%PDF-test', { headers: { 'content-type': 'application/pdf' } }))
    .mockResolvedValueOnce(Response.json({ pages: [{ page: 2, png: 'iVBORw0KGgo=', widthPt: 595, heightPt: 842 }] }))
  const connect = vi.fn(() => request)
  const transport = createPdfRendererTransport(configuration, { lookup: async () => [address], connect })
  const pdf = await transport.render(input)
  expect(Buffer.from(pdf).toString()).toBe('%PDF-test')
  await expect(transport.rasterize(pdf, { pages: [2], dpi: 120 })).resolves.toEqual([
    { page: 2, png: Buffer.from('iVBORw0KGgo=', 'base64'), widthPt: 595, heightPt: 842 },
  ])
  const calls = request.mock.calls.map(([call]) => call)
  expect(calls.map(call => call.url)).toEqual(['http://renderer:3000/pdf', 'http://renderer:3000/rasterize'])
  expect(calls.map(call => call.headers.get('authorization'))).toEqual(['Bearer ' + token, 'Bearer ' + token])
  expect(await calls[0]?.json()).toMatchObject({ html: input.html, assets: { 'assets/example.css': 'CQgH' }, metadataAt: input.metadataAt, timeoutMs: 30_000 })
  expect(await calls[1]?.json()).toEqual({ pdf: Buffer.from(pdf).toString('base64'), pages: [2], dpi: 120 })
  expect(connect.mock.calls).toEqual([[address], [address]])
})

test('bounds source pages and raster dimensions for digitization through the existing endpoint', async () => {
  const png = Buffer.alloc(24)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(png)
  png.writeUInt32BE(1400, 16)
  png.writeUInt32BE(2000, 20)
  const reply = (page: number) => Response.json({ pages: [{ page, widthPt: 610, heightPt: 900, png: png.toString('base64') }] })
  const request = vi.fn<RequestTransport>().mockResolvedValueOnce(reply(1)).mockResolvedValueOnce(reply(21))
  const transport = createPdfRendererTransport(configuration, { lookup: async () => [address], connect: () => request })
  const bounds = { dpi: 150, maxDimension: 2000, maxSourcePages: 20 }
  const bytes = Buffer.from('%PDF-fixture')
  await expect(transport.rasterize(bytes, bounds)).resolves.toHaveLength(1)
  expect(request.mock.calls[0]?.[0].url).toBe('http://renderer:3000/rasterize')
  expect(await request.mock.calls[0]?.[0].json()).toEqual({ pdf: bytes.toString('base64'), ...bounds })
  await expect(transport.rasterize(bytes, { ...bounds, pages: [21] })).rejects.toMatchObject({ code: 'plugin.unavailable' })
  png.writeUInt32BE(2001, 20)
  request.mockResolvedValueOnce(reply(1))
  await expect(transport.rasterize(bytes, bounds)).rejects.toMatchObject({ code: 'plugin.unavailable' })
})

test('rejects a public result, infrastructure addresses and redirects before reaching a second destination', async () => {
  const request = vi.fn<RequestTransport>().mockResolvedValue(new Response(null, {
    status: 307, headers: { location: 'https://other.example.test/pdf' },
  }))
  const connect = vi.fn(() => request)
  for (const blocked of [{ address: '1.1.1.1', family: 4 }, { address: '169.254.169.254', family: 4 },
    { address: 'fd00:ec2::254', family: 6 }]) {
    const transport = createPdfRendererTransport(configuration, { lookup: async () => [address, blocked], connect })
    await expect(transport.render(input)).rejects.toMatchObject({ code: 'network.address_denied' })
  }
  expect(connect).not.toHaveBeenCalled()
  const transport = createPdfRendererTransport(configuration, { lookup: async () => [address], connect })
  await expect(transport.render(input)).rejects.toMatchObject({ code: 'network.redirect_denied' })
  expect(request).toHaveBeenCalledTimes(1)
  await expect(transport.render(input, AbortSignal.abort())).rejects.toMatchObject({ code: 'network.cancelled' })
  expect(request).toHaveBeenCalledTimes(1)
})

test('validates the origin and formats without exposing a remote error body', async () => {
  for (const origin of ['http://10.0.0.5:3000', 'https://u:p@renderer.example.test', 'https://renderer.example.test/docs',
    'https://renderer.example.test/?target=x', 'https://*.example.test']) {
    expect(pdfRendererConfiguration.safeParse({ origin, token }).success).toBe(false)
  }
  expect(pdfRendererConfiguration.safeParse({ origin: 'https://renderer.lan', token }).success).toBe(true)
  const request = vi.fn<RequestTransport>()
    .mockResolvedValueOnce(new Response('private upstream text', { status: 503 }))
    .mockResolvedValueOnce(new Response('not a PDF', { headers: { 'content-type': 'application/pdf' } }))
    .mockResolvedValueOnce(Response.json({ pages: [{ page: 1, png: 'eA==', widthPt: 595, heightPt: 842 }] }))
  const transport = createPdfRendererTransport(configuration, { lookup: async () => [address], connect: () => request })
  await expect(transport.render(input)).rejects.toThrow('The configured PDF renderer returned an unusable response')
  await expect(transport.render(input)).rejects.toMatchObject({ code: 'plugin.unavailable' })
  await expect(transport.rasterize(new Uint8Array([1]), { pages: [1], dpi: 72 })).rejects.toMatchObject({ code: 'plugin.unavailable' })
})
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('requires HTTPS and readable PEM certificates when the renderer CA is configured', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-renderer-ca-'))
  const caFile = join(directory, 'ca.pem')
  const secure = { origin: 'https://renderer:3000', token, caFile }
  try {
    expect(pdfRendererConfiguration.safeParse({ ...configuration, caFile }).success).toBe(false)
    expect(pdfRendererConfiguration.safeParse({ ...secure, caFile: 'relative.pem' }).success).toBe(false)
    expect(() => createPdfRendererTransport(secure)).toThrow('CA file could not be loaded')
    await writeFile(caFile, 'Garbage')
    expect(() => createPdfRendererTransport(secure)).toThrow('CA file could not be loaded')
    await writeFile(caFile, '-----BEGIN CERTIFICATE-----\nYQ==\n-----END CERTIFICATE-----\n')
    expect(() => createPdfRendererTransport(secure)).toThrow('CA file could not be loaded')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
