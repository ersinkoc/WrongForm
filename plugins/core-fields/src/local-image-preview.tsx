import { useEffect, useRef } from 'react'

export function LocalImagePreview({ blob, label, width, height, className }: {
  readonly blob: Blob
  readonly label: string
  readonly width: number
  readonly height: number
  readonly className: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let active = true
    void createImageBitmap(blob).then(bitmap => {
      try {
        const surface = canvas.current
        if (!active || !surface) return
        const scale = Math.min(1, width / bitmap.width, height / bitmap.height)
        const drawnWidth = Math.max(1, Math.round(bitmap.width * scale))
        const drawnHeight = Math.max(1, Math.round(bitmap.height * scale))
        const context = surface.getContext('2d')
        if (!context) return
        context.clearRect(0, 0, width, height)
        context.drawImage(bitmap, (width - drawnWidth) / 2, (height - drawnHeight) / 2, drawnWidth, drawnHeight)
        surface.dataset.previewWidth = String(bitmap.width)
        surface.dataset.previewHeight = String(bitmap.height)
      } finally { bitmap.close() }
    }).catch(() => undefined)
    return () => { active = false }
  }, [blob, width, height])
  return <canvas ref={canvas} width={width} height={height} role="img" aria-label={label} className={className} />
}
