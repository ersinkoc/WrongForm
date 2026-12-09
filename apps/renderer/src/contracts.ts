import { v } from '@oxog/vld'
import { isAbsolute } from 'node:path'

export const maxJobMs = 30_000
export const maxBodyBytes = 24 * 1024 * 1024
export const maxPdfBytes = 32 * 1024 * 1024
export const maxRasterBodyBytes = 28 * 1024 * 1024
export const maxRasterPdfBytes = 20 * 1024 * 1024
export const maxRasterPages = 50
export const defaultConcurrency = 4
export const maxPendingJobs = 64
const assetType = /\.(?:png|jpe?g|gif|webp|svg|css|woff2?|ttf|otf)$/iu
const assetPath = v.string().max(240).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u)
  .refine(path => assetType.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..'))

const millimeters = v.number().finite().nonnegative().max(500)
export const pdfRequestSchema = v.strictObject({
  html: v.string().min(1).max(2_000_000),
  assets: v.record(assetPath, v.string().max(5_600_000).base64()).refine(assets => Object.keys(assets).length <= 100),
  paper: v.enum(['A4', 'A5', 'Letter', 'Legal']),
  orientation: v.enum(['portrait', 'landscape']),
  marginsMm: v.strictObject({ top: millimeters, right: millimeters, bottom: millimeters, left: millimeters }),
  headerHtml: v.string().max(250_000).optional(),
  firstPageHeaderHtml: v.string().max(250_000).exactOptional(),
  footerHtml: v.string().max(250_000).optional(),
  metadataAt: v.iso.datetime().exactOptional(),
  timeoutMs: v.number().int().min(1).max(maxJobMs),
})
export type PdfRequest = v.infer<typeof pdfRequestSchema>

const pageNumber = v.number().int().min(1).max(maxRasterPages)
export const rasterRequestSchema = v.strictObject({
  pdf: v.string().min(1).max(Math.ceil(maxRasterPdfBytes / 3) * 4).base64(),
  pages: v.array(pageNumber).min(1).max(maxRasterPages)
    .refine(pages => new Set(pages).size === pages.length).optional(),
  dpi: v.number().int().min(72).max(200),
  maxSourcePages: pageNumber.exactOptional(),
  maxDimension: v.number().int().min(1).max(10_000).exactOptional(),
})
export type RasterRequest = v.infer<typeof rasterRequestSchema>

export const rendererConfigSchema = v.strictObject({
  token: v.string().regex(/^[A-Za-z0-9._~-]{32,512}$/u),
  host: v.string().min(1),
  port: v.number().int().min(1).max(65535),
  concurrency: v.number().int().min(1).max(16),
  tls: v.strictObject({
    certificateFile: v.string().refine(value => isAbsolute(value) && !value.includes('\0')),
    keyFile: v.string().refine(value => isAbsolute(value) && !value.includes('\0')),
  }).exactOptional(),
})

export class RendererError extends Error {
  constructor(readonly status: 413 | 422 | 503, readonly code: string) { super(code) }
}
