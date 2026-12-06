import { createQrMatrix } from '@wrongform/ui'

const quietZone = 4

export function PrintVerificationQr({ url, rightMm }: { readonly url: string; readonly rightMm: number }) {
  const matrix = createQrMatrix(url)
  if (!matrix) throw new RangeError('The verification URL does not fit in a QR code')
  const side = matrix.size + quietZone * 2
  const path = Array.from(matrix.modules, (pixel, index) => {
    if (!pixel) return ''
    const x = index % matrix.size + quietZone
    const y = Math.floor(index / matrix.size) + quietZone
    return `M${x} ${y}h1v1h-1z`
  }).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${side}v${side}H0z"/><path d="${path}"/></svg>`
  return <img alt="" src={'data:image/svg+xml;base64,' + btoa(svg)} style={{
    width: '25mm', height: '25mm', position: 'absolute', top: 0, right: `${rightMm}mm`,
  }} />
}
