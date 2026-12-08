import { readFile } from 'node:fs/promises'
import { WfError } from '@wrongform/kernel'
import type { PrintModel } from '@wrongform/kernel'
import { createQrMatrix } from '@wrongform/renderer/print'
import type { PrintSelection } from '@wrongform/renderer/print'
import type { UploadStorageSelection } from '../files/upload-records.js'
import type { readDocumentTemplate } from './document-template.js'
import { readPdfSourceBytes } from './overlay-source.js'
import type { OverlaySourceRecord } from './overlay-source.js'
import { loadDocumentAssets } from './print-assets.js'
import type { readDocumentImages } from './print-assets.js'
import type { loadDocumentPrintSource } from './print-model.js'
import { projectDocumentPrintScope } from './print-projection.js'

type PrintSource = Pick<Awaited<ReturnType<typeof loadDocumentPrintSource>>, 'context' | 'functions' | 'fieldDefinitions' | 'assertScriptAvailable'>
type Template = Pick<Extract<Awaited<ReturnType<typeof readDocumentTemplate>>, { kind: 'overlay' }>, 'definition' | 'overlay' | 'plan'>
type ImageRecord = Awaited<ReturnType<typeof readDocumentImages>>[number]

const fontFiles = {
  sans: '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
  serif: '/usr/share/fonts/truetype/noto/NotoSerif-Regular.ttf',
  mono: '/usr/share/fonts/truetype/noto/NotoSansMono-Regular.ttf',
}

export async function renderOverlayDocument(template: Template, model: PrintModel, source: PrintSource, selection: PrintSelection,
  file: OverlaySourceRecord, images: readonly ImageRecord[], storage: UploadStorageSelection, signal: AbortSignal,
  options: { readonly verificationUrl?: string; readonly validateSource?: boolean } = {}) {
  const projection = projectDocumentPrintScope(model, source.fieldDefinitions, selection)
  const scope = { values: projection.values, context: source.context }
  const { fontFamily } = template.plan
  const allowedImages = images.filter(image => image.mime === 'image/png' || image.mime === 'image/jpeg')
  const [base, font, { paths, assets }] = await Promise.all([
    readPdfSourceBytes(storage, file, signal),
    readFile(fontFiles[fontFamily], { signal }),
    loadDocumentAssets(allowedImages, storage, signal),
  ])
  if (options.validateSource) {
    if (!template.overlay.validateSource) throw new WfError('plugin.unavailable', 'PDF overlay validation is unavailable')
    if (!await template.overlay.validateSource(template.definition, base, signal)) {
      throw new WfError('validation.document_template', 'The PDF overlay definition does not match its source')
    }
  }
  const imagesById = new Map(allowedImages.map(image => [image.fileId, image]))
  const { verificationUrl } = options
  const bytes = await template.overlay.render(template.definition, {
    ...scope, functions: source.functions, source: base, fonts: { [fontFamily]: font }, locale: model.form.locale,
    signal, encodeQr: createQrMatrix, ...(verificationUrl && { verificationUrl }),
    display(key) {
      const value = projection.readField(key, scope)?.value
      return typeof value === 'string' ? value : undefined
    },
    readImage(key) {
      for (const ref of projection.readField(key, scope)?.files ?? []) {
        const path = paths.get(ref.fileId)
        const bytes = path && assets[path]
        const mime = imagesById.get(ref.fileId)?.mime
        if (bytes && (mime === 'image/png' || mime === 'image/jpeg')) return { bytes, mime }
      }
    },
  })
  source.assertScriptAvailable?.()
  return bytes
}
