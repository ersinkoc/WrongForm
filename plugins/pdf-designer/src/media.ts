import type { EvaluationScope, PdfRenderInput } from '@wrongform/plugin-sdk'
import type { DesignedBlock } from './model.js'

type ImageBlock = Extract<DesignedBlock, { type: 'image' }>
type QrBlock = Extract<DesignedBlock, { type: 'qr' }>
type SignatureBlock = Extract<DesignedBlock, { type: 'signatureBox' }>

interface PrintImage {
  readonly path: string
  readonly alt: string
  readonly inline?: string
}

interface QrMatrix {
  readonly size: number
  readonly modules: Uint8Array
}

export interface DesignedPrintMedia {
  readonly assets: PdfRenderInput['assets']
  readonly readImage: (source: ImageBlock['source'], scope: EvaluationScope) => PrintImage | undefined
  readonly readSignature: (key: string, scope: EvaluationScope) => PrintImage | undefined
  readonly encodeQr: (text: string) => QrMatrix | undefined
  readonly verificationUrl?: string
}

const imagePath = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,230}\.(?:png|jpe?g|gif|webp)$/iu
const inlineImage = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/u
const quietZone = 4

export function createMediaMarkup(media: DesignedPrintMedia | undefined, escape: (text: string) => string, band = false) {
  function imageMarkup(image: PrintImage | undefined, widthMm: number) {
    if (!media || !image || !imagePath.test(image.path) || !Object.hasOwn(media.assets, image.path)
      || image.path.split('/').some(part => !part || part === '.' || part === '..')) return ''
    const source = band ? image.inline : '/' + image.path
    if (!source || (band && (source.length > 200_000 || !inlineImage.test(source)))) return ''
    return `<img src="${escape(source)}" alt="${escape(image.alt)}" style="inline-size:${widthMm}mm">`
  }

  return {
    image(block: ImageBlock, scope: EvaluationScope) {
      const content = imageMarkup(media?.readImage(block.source, scope), block.widthMm)
      return content ? `<figure class="image" data-align="${block.align ?? 'start'}">${content}</figure>` : ''
    },
    signature(block: SignatureBlock, scope: EvaluationScope, label: string) {
      const image = block.fieldKey ? media?.readSignature(block.fieldKey, scope) : undefined
      return `<figure class="signature" style="inline-size:${block.widthMm}mm"><div class="signature-line">${imageMarkup(image, block.widthMm)}</div><figcaption>${label}</figcaption></figure>`
    },
    qr(block: QrBlock, evaluate: (source: string) => unknown) {
      const payload = block.content === 'verify' ? media?.verificationUrl : evaluate(block.content)
      if (payload == null || payload === '') return ''
      if (typeof payload !== 'string') throw new TypeError('Print QR requires a text value')
      const matrix = media?.encodeQr(payload)
      if (!matrix || !Number.isInteger(matrix.size) || matrix.size < 21 || matrix.size > 177
        || matrix.modules.length !== matrix.size ** 2) throw new RangeError('The print value does not fit in a QR code')
      const side = matrix.size + quietZone * 2
      const path = Array.from(matrix.modules, (pixel, index) => !pixel ? '' :
        `M${index % matrix.size + quietZone} ${Math.floor(index / matrix.size) + quietZone}h1v1h-1z`).join('')
      return `<svg class="print-qr" width="${block.sizeMm}mm" height="${block.sizeMm}mm" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges" aria-hidden="true"><path fill="#fff" d="M0 0h${side}v${side}H0z"/><path d="${path}"/></svg>`
    },
  }
}
