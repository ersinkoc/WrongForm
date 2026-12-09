import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import { v } from '@oxog/vld'
import type { PdfRendererTransport } from '@wrongform/plugin-sdk'
import { WfError } from '../errors.js'
import { createPinnedTransport } from './pinned-transport.js'
import { createSafeFetch } from './safe-fetch.js'
import { privateServiceAddressSchema } from './webhook-targets.js'

const renderTimeoutMs = 30_000
const maxPdfBytes = 32 * 1024 * 1024
const maxRasterOutput = Math.ceil(32 * 1024 * 1024 / 3) * 4 + 128 * 1024
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')

export const pdfRendererConfiguration = v.strictObject({
  origin: v.string().trim().max(2048).refine(raw => {
    const url = URL.parse(raw)
    return url !== null && (url.protocol === 'https:' || url.origin === 'http://renderer:3000') &&
      url.pathname === '/' && !url.username && !url.password && !/[?#*]/u.test(url.href) && !url.hostname.endsWith('.')
  }, 'Expected the approved Compose renderer origin or a private HTTPS origin.'),
  token: v.string().regex(/^[A-Za-z0-9._~-]{32,512}$/u),
  caFile: v.string().refine(value => isAbsolute(value) && !value.includes('\0'), 'Expected an absolute CA file path.').exactOptional(),
}).refine(value => value.caFile === undefined || new URL(value.origin).protocol === 'https:', 'A CA file requires an HTTPS renderer origin.')

const rasterResult = v.strictObject({
  pages: v.array(v.strictObject({
    page: v.number().int().min(1).max(50),
    png: v.string().base64(),
    widthPt: v.number().finite().positive(),
    heightPt: v.number().finite().positive(),
  })).min(1).max(50),
})

function unusable() {
  return new WfError('plugin.unavailable', 'The configured PDF renderer returned an unusable response')
}

type TransportOptions = Pick<NonNullable<Parameters<typeof createSafeFetch>[1]>, 'lookup' | 'connect'>

export function createPdfRendererTransport(raw: v.infer<typeof pdfRendererConfiguration>, options: TransportOptions = {}): PdfRendererTransport {
  const parsed = pdfRendererConfiguration.safeParse(raw)
  if (!parsed.success) throw new WfError('validation.pdf_renderer_configuration', 'Invalid private PDF renderer configuration')
  const { origin, token, caFile } = parsed.data
  let ca: string[] | undefined
  if (caFile !== undefined) {
    try {
      const certificates = readFileSync(caFile, 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/gu)
      if (!certificates) throw new Error('Missing PEM certificates')
      ca = certificates.map(certificate => new X509Certificate(certificate).toString())
    } catch {
      throw new WfError('validation.pdf_renderer_configuration', 'The configured PDF renderer CA file could not be loaded')
    }
  }
  const target = new URL(origin)
  const fetch = createSafeFetch([target.hostname.replace(/^\[|\]$/gu, '')], {
    ...options,
    ...(ca && !options.connect && { connect: address => createPinnedTransport(address, ca) }),
    maximumBytes: maxRasterOutput,
    addressAllowed: (url, { address, family }) => url.origin === target.origin &&
      isIP(address) === family && privateServiceAddressSchema.safeParse(address).success,
  })

  async function post(path: '/pdf' | '/rasterize', payload: object, mime: string, signal?: AbortSignal) {
    const response = await fetch(new URL(path, target).href, {
      method: 'POST', redirect: 'error', timeoutMs: renderTimeoutMs + 5000,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(payload), ...(signal && { signal }),
    })
    if (!response.ok || response.headers.get('content-type')?.split(';', 1)[0]?.trim() !== mime) throw unusable()
    return response
  }

  return {
    async render(input, signal) {
      const assets = Object.fromEntries(Object.entries(input.assets).map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]))
      const response = await post('/pdf', { ...input, assets, timeoutMs: renderTimeoutMs }, 'application/pdf', signal)
      const bytes = Buffer.from(await response.arrayBuffer())
      if (bytes.length > maxPdfBytes || bytes.subarray(0, 5).toString() !== '%PDF-') throw unusable()
      return bytes
    },
    async rasterize(pdf, { pages, dpi, maxDimension, maxSourcePages }, signal) {
      const response = await post('/rasterize', { pdf: Buffer.from(pdf).toString('base64'), ...(pages && { pages }), dpi,
        ...(maxDimension !== undefined && { maxDimension }), ...(maxSourcePages !== undefined && { maxSourcePages }),
      }, 'application/json', signal)
      let body: unknown
      try { body = await response.json() } catch { throw unusable() }
      const result = rasterResult.safeParse(body)
      if (!result.success || (pages && result.data.pages.length !== pages.length) ||
        (maxSourcePages !== undefined && result.data.pages.some(page => page.page > maxSourcePages)) ||
        result.data.pages.some(({ page }, index) => page !== (pages ? pages[index] : index + 1))) throw unusable()
      return result.data.pages.map(({ png, ...page }) => {
        const bytes = Buffer.from(png, 'base64')
        if (!bytes.subarray(0, pngSignature.length).equals(pngSignature) ||
          (maxDimension !== undefined && (bytes.length < 24 || Math.max(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) > maxDimension))) throw unusable()
        return { ...page, png: bytes }
      })
    },
  }
}
