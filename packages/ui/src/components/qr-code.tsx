import { useEffect, useRef } from 'react'
import type { QrMatrix } from '../qr.js'

interface QrCodeProps {
  readonly matrix: QrMatrix
  readonly label: string
  readonly className?: string | undefined
}

const modulePixels = 4
const quietModules = 4

export function QrCode({ matrix, label, className }: QrCodeProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const side = (matrix.size + quietModules * 2) * modulePixels
  useEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (!context) return
    context.fillStyle = '#fff'
    context.fillRect(0, 0, side, side)
    context.fillStyle = '#000'
    for (const [index, dark] of matrix.modules.entries()) {
      if (!dark) continue
      const x = index % matrix.size + quietModules
      const y = Math.floor(index / matrix.size) + quietModules
      context.fillRect(x * modulePixels, y * modulePixels, modulePixels, modulePixels)
    }
  }, [matrix, side])
  return <canvas ref={canvas} role="img" aria-label={label} className={className} width={side} height={side} />
}
