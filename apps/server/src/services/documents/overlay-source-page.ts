import { createCache } from '@oxog/cachekeeper'
import { documentPdfSourceMaxBytes } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { readPdfSourceBytes } from './overlay-source.js'
import type { OverlayProvider, OverlaySourceRecord } from './overlay-source.js'
import { printImagePixels } from './print-image-size.js'
import type { resolveDocumentProvider } from './render-jobs.js'

type Renderer = NonNullable<Awaited<ReturnType<typeof resolveDocumentProvider>>>
type Rasterize = NonNullable<Renderer['rasterize']>

interface PreviewEntry {
  readonly overlay: OverlayProvider
  readonly renderer: Renderer
  readonly png: Uint8Array
}

export function createOverlayPageRasterizer(storage: UploadStorageSelection) {
  const cache = createCache<PreviewEntry>({ strategy: 'lru', maxSize: 24, ttl: 600_000, checkInterval: 0 })
  return async ({ tenantId, formId, file, page, overlay, renderer, rasterize, signal }: {
    readonly tenantId: string
    readonly formId: string
    readonly file: OverlaySourceRecord
    readonly page: number
    readonly overlay: OverlayProvider
    readonly renderer: Renderer
    readonly rasterize: Rasterize
    readonly signal: AbortSignal
  }) => {
    signal.throwIfAborted()
    if (file.status !== 'clean') throw new WfError('documents.not_found', 'The PDF source is unavailable')
    const key = JSON.stringify([tenantId, formId, file.fileId, file.sha256, page])
    const cached = cache.get(key)
    if (cached?.overlay === overlay && cached.renderer === renderer) return cached.png
    const source = await readPdfSourceBytes(storage, file, signal)
    let normalized
    try { normalized = await overlay.preview(source, page, signal) } catch (error) {
      signal.throwIfAborted()
      if (error instanceof RangeError) throw new WfError('documents.not_found', 'The PDF source page was not found')
      throw error
    }
    if (normalized.length > documentPdfSourceMaxBytes) throw new WfError('validation.pdf_source', 'The PDF preview page is too large')
    const rendered = await rasterize(normalized, { dpi: 120, pages: [1] }, renderer.configSchema.parse({}), signal)
    signal.throwIfAborted()
    const result = rendered[0]
    if (rendered.length !== 1 || result?.page !== 1 || printImagePixels('image/png', result.png) === 0) {
      throw new WfError('plugin.unavailable', 'The PDF preview returned an invalid image')
    }
    if (result.png.length <= 1 * 1024 ** 2) cache.set(key, { overlay, renderer, png: result.png })
    return result.png
  }
}
