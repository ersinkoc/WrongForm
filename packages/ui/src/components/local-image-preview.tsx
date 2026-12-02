import { useEffect, useRef } from 'react'

export function LocalImagePreview({ blob, label, width, height, className, surface, scaleToFit = false }: {
  readonly blob: Blob
  readonly label?: string
  readonly width?: number
  readonly height?: number
  readonly className: string
  readonly surface?: { current: HTMLCanvasElement | null }
  readonly scaleToFit?: boolean
}) {
  const local = useRef<HTMLCanvasElement>(null)
  const canvas = surface ?? local
  useEffect(() => {
    let active = true
    void createImageBitmap(blob).then(bitmap => {
      try {
        const surface = canvas.current
        if (!active || !surface) return
        const fit = Math.min((width ?? 1600) / bitmap.width, (height ?? 1600) / bitmap.height)
        const scale = scaleToFit ? fit : Math.min(1, fit)
        const drawnWidth = Math.max(1, Math.round(bitmap.width * scale))
        const drawnHeight = Math.max(1, Math.round(bitmap.height * scale))
        const context = surface.getContext('2d')
        if (!context) return
        const canvasWidth = width ?? drawnWidth
        const canvasHeight = height ?? drawnHeight
        if (surface.width !== canvasWidth) surface.width = canvasWidth
        if (surface.height !== canvasHeight) surface.height = canvasHeight
        context.clearRect(0, 0, canvasWidth, canvasHeight)
        context.drawImage(bitmap, (canvasWidth - drawnWidth) / 2, (canvasHeight - drawnHeight) / 2, drawnWidth, drawnHeight)
        surface.dataset.previewWidth = String(bitmap.width)
        surface.dataset.previewHeight = String(bitmap.height)
      } finally { bitmap.close() }
    }).catch(() => undefined)
    return () => { active = false }
  }, [blob, canvas, width, height, scaleToFit])
  return <canvas ref={canvas} width={width} height={height} role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label || undefined} className={className} />
}
