import { documentPdfSourceMaxBytes } from '@wrongform/builder-core/query'
import { WfError } from '@wrongform/kernel'
import type { UploadStorageSelection } from '../files/upload-records.js'
import { readPdfSourceBytes } from './overlay-source.js'
import type { OverlayProvider, OverlaySourceRecord } from './overlay-source.js'
import { printImagePixels } from './print-image-size.js'
import type { resolveDocumentProvider } from './render-jobs.js'

type Renderer = NonNullable<Awaited<ReturnType<typeof resolveDocumentProvider>>>
type Rasterize = NonNullable<Renderer['rasterize']>

export async function rasterizeOverlayPage(storage: UploadStorageSelection, { file, page, overlay, renderer, rasterize, signal }: {
  readonly file: OverlaySourceRecord
  readonly page: number
  readonly overlay: OverlayProvider
  readonly renderer: Renderer
  readonly rasterize: Rasterize
  readonly signal: AbortSignal
}) {
  signal.throwIfAborted()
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
  return result.png
}
