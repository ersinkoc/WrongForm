import { PDFDocument, PDFName, PDFNumber } from 'pdf-lib'
import type { PDFPage } from 'pdf-lib'
import { overlayMaxPages } from './model.js'

export const overlayMaxBytes = 20 * 1024 * 1024
const header = [0x25, 0x50, 0x44, 0x46, 0x2d]

export class OverlaySourceError extends Error {
  constructor(readonly code: 'size' | 'invalid' | 'encrypted' | 'pages' | 'geometry', options?: ErrorOptions) {
    super('Invalid overlay PDF source: ' + code, options)
    this.name = 'OverlaySourceError'
  }
}

export interface OverlaySourcePage {
  readonly index: number
  readonly widthPt: number
  readonly heightPt: number
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly rotation: 0 | 90 | 180 | 270
  readonly unit: number
}

function pageGeometry(page: PDFPage, index: number): OverlaySourcePage {
  const media = page.getMediaBox()
  const crop = page.getCropBox()
  const x = Math.max(media.x, crop.x)
  const y = Math.max(media.y, crop.y)
  const width = Math.min(media.x + media.width, crop.x + crop.width) - x
  const height = Math.min(media.y + media.height, crop.y + crop.height) - y
  const unit = page.node.lookupMaybe(PDFName.of('UserUnit'), PDFNumber)?.asNumber() ?? 1
  const rotation = (page.getRotation().angle % 360 + 360) % 360
  if (rotation !== 0 && rotation !== 90 && rotation !== 180 && rotation !== 270) throw new OverlaySourceError('geometry')
  const sideways = rotation === 90 || rotation === 270
  const widthPt = (sideways ? height : width) * unit
  const heightPt = (sideways ? width : height) * unit
  if (![x, y, width, height, unit, widthPt, heightPt].every(Number.isFinite)
    || width <= 0 || height <= 0 || widthPt <= 0 || heightPt <= 0 || unit <= 0 || unit > 75_000) throw new OverlaySourceError('geometry')
  return { index, widthPt, heightPt, x, y, width, height, rotation, unit }
}

export async function openOverlayPdf(bytes: Uint8Array) {
  if (bytes.byteLength > overlayMaxBytes) throw new OverlaySourceError('size')
  if (!header.every((byte, index) => bytes[index] === byte)) throw new OverlaySourceError('invalid')
  let document
  try {
    document = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: true })
  } catch (cause) {
    throw new OverlaySourceError('invalid', { cause })
  }
  if (document.isEncrypted) throw new OverlaySourceError('encrypted')
  try {
    const pages = document.getPages()
    if (pages.length < 1 || pages.length > overlayMaxPages) throw new OverlaySourceError('pages')
    return { document, pages: pages.map(pageGeometry) }
  } catch (cause) {
    if (cause instanceof OverlaySourceError) throw cause
    throw new OverlaySourceError('geometry', { cause })
  }
}
