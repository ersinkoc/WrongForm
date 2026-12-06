import { PDFName } from 'pdf-lib'
import { flattenOverlayFields } from './acroform-fill.js'
import { createOverlayCanvas } from './canvas.js'
import { openOverlayPdf } from './source.js'

export async function prepareOverlayPreviewPage(bytes: Uint8Array, index: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const source = await openOverlayPdf(bytes)
  signal.throwIfAborted()
  const page = source.pages[index]
  if (!page) throw new RangeError('The PDF source page does not exist')
  const interactive = source.document.catalog.getAcroForm()
  if (interactive && !interactive.dict.has(PDFName.of('XFA'))) {
    flattenOverlayFields(source.document.getForm())
  }
  const { document } = await createOverlayCanvas({ ...source, pages: [page] })
  signal.throwIfAborted()
  const result = await document.save()
  signal.throwIfAborted()
  return result
}
