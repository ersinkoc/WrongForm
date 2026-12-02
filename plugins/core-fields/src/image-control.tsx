import type { FieldRendererProps, FileRef } from '@wrongform/plugin-sdk/client'
import { Button, Dialog, Slider, SliderThumb } from '@wrongform/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { FileAttachments } from './file-control.js'
import { cropWindow, encodeImage, fitImageDimensions } from './image-processing.js'
import type { CropPosition, CropWindow } from './image-processing.js'
import { imageFormats } from './types/image.js'
import type { ImageProps } from './types/image.js'

type ImageControlProps = FieldRendererProps<ImageProps, FileRef[]>
type Translate = ImageControlProps['t']
interface CropRequest {
  readonly bitmap: ImageBitmap
  readonly name: string
  readonly aspect: number
  readonly finish: (source?: CropWindow) => void
}

const labels = { one: 'form.chooseImage', many: 'form.chooseImages', hint: 'form.imageDropHint', failed: 'form.imageOpenFailed' }

export function ImageControl(view: ImageControlProps) {
  const { uploads, props, t } = view
  const [request, setRequest] = useState<CropRequest>()

  function askForCrop(file: File, bitmap: ImageBitmap, signal: AbortSignal) {
    return new Promise<CropWindow | undefined>(resolve => {
      const cancel = () => finish()
      function finish(source?: CropWindow) {
        signal.removeEventListener('abort', cancel)
        resolve(source)
      }
      signal.addEventListener('abort', cancel, { once: true })
      setRequest({ bitmap, name: file.name, aspect: props.crop?.aspect ?? bitmap.width / bitmap.height, finish })
    })
  }

  async function prepare(files: readonly File[], signal: AbortSignal): Promise<readonly File[] | undefined> {
    const images: File[] = []
    for (const file of files) {
      signal.throwIfAborted()
      const bitmap = await createImageBitmap(file)
      try {
        signal.throwIfAborted()
        const source = props.crop === undefined ? { x: 0, y: 0, width: bitmap.width, height: bitmap.height }
          : await askForCrop(file, bitmap, signal)
        if (signal.aborted) return
        setRequest(undefined)
        if (!source) return
        images.push(await encodeImage(file, bitmap, source, props.maxDimension))
      } finally {
        bitmap.close()
      }
    }
    return images
  }

  return <>
    <FileAttachments {...view} props={{ maxFiles: props.maxFiles, maxSizeMb: props.maxSizeMb, accept: imageFormats }}
      labels={labels} prepare={prepare} renderThumbnail={file => {
        const blob = uploads.localPreview?.(file.fileId)
        return blob && <Thumbnail key={file.fileId} blob={blob} label={t('form.imagePreview', { name: file.name })} />
      }} />
    {request && <CropDialog key={request.name} request={request} t={t} />}
  </>
}

function Thumbnail({ blob, label }: { readonly blob: Blob; readonly label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let active = true
    void createImageBitmap(blob).then(bitmap => {
      const surface = canvas.current
      if (active && surface) {
        const { width, height } = fitImageDimensions(bitmap, 96)
        const context = surface.getContext('2d')
        context?.clearRect(0, 0, 96, 96)
        context?.drawImage(bitmap, (96 - width) / 2, (96 - height) / 2, width, height)
        surface.dataset.previewWidth = String(bitmap.width)
        surface.dataset.previewHeight = String(bitmap.height)
      }
      bitmap.close()
    }).catch(() => undefined)
    return () => { active = false }
  }, [blob])
  return <canvas ref={canvas} width={96} height={96} role="img" aria-label={label}
    className="size-12 shrink-0 rounded-lg bg-(--wf-color-background)" />
}

const centered = { zoom: 1, horizontal: 50, vertical: 50 } as const
const sliders = [
  { key: 'zoom', label: 'form.cropZoom', min: 1, max: 3, step: 0.05 },
  { key: 'horizontal', label: 'form.cropHorizontal', min: 0, max: 100, step: 1 },
  { key: 'vertical', label: 'form.cropVertical', min: 0, max: 100, step: 1 },
] as const

function pointerPosition(pointer: number, position: number, extent: number) {
  if (extent <= 0) return 50
  return Math.round(Math.max(0, Math.min(1, (pointer - position) / extent)) * 100)
}

function CropDialog({ request: { bitmap, aspect, name, finish }, t }: { readonly request: CropRequest; readonly t: Translate }) {
  const [position, setPosition] = useState<Omit<CropPosition, 'aspect'>>(centered)
  const canvas = useRef<HTMLCanvasElement>(null)
  const frame = cropWindow(bitmap, { ...position, aspect })
  const heightLimit = 280
  const preview = fitImageDimensions(bitmap, Math.min(500, heightLimit * Math.max(1, bitmap.width / bitmap.height)))
  useLayoutEffect(() => {
    const context = canvas.current?.getContext('2d')
    if (!context) return
    const bounds = cropWindow(bitmap, { ...position, aspect })
    const widthScale = preview.width / bitmap.width
    const heightScale = preview.height / bitmap.height
    const x = bounds.x * widthScale
    const y = bounds.y * heightScale
    const right = x + bounds.width * widthScale
    const bottom = y + bounds.height * heightScale
    context.clearRect(0, 0, preview.width, preview.height)
    context.drawImage(bitmap, 0, 0, preview.width, preview.height)
    context.fillStyle = 'rgba(0, 0, 0, 0.62)'
    context.fillRect(0, 0, preview.width, y)
    context.fillRect(0, bottom, preview.width, preview.height - bottom)
    context.fillRect(0, y, x, bottom - y)
    context.fillRect(right, y, preview.width - right, bottom - y)
    context.strokeStyle = '#fff'
    context.lineWidth = 2
    context.strokeRect(x, y, right - x, bottom - y)
  }, [aspect, bitmap, position, preview.height, preview.width])

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    const width = frame.width * rect.width / bitmap.width
    const height = frame.height * rect.height / bitmap.height
    setPosition(current => ({ ...current,
      horizontal: pointerPosition(event.clientX, rect.x + width / 2, rect.width - width),
      vertical: pointerPosition(event.clientY, rect.y + height / 2, rect.height - height),
    }))
  }

  return <Dialog.Root open onOpenChange={open => { if (!open) finish() }}>
    <Dialog.Content portalContainer={document.body} onCloseAutoFocus={event => event.preventDefault()}>
      <header className="grid min-w-0 gap-1">
        <Dialog.Title>{t('form.cropImage')}</Dialog.Title>
        <Dialog.Description className="[overflow-wrap:anywhere]">{name}</Dialog.Description>
      </header>
      <div className="flex min-w-0 justify-center overflow-hidden rounded-xl bg-(--wf-color-background)">
        <canvas ref={canvas} width={preview.width} height={preview.height} aria-hidden="true"
          className="h-auto max-w-full touch-none cursor-move" onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return
            event.currentTarget.setPointerCapture(event.pointerId)
            move(event)
          }} onPointerMove={event => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event)
          }} />
      </div>
      <div className="grid min-w-0 gap-3">
        {sliders.map(({ key, label, min, max, step }) => <div key={key} className="grid min-w-0 gap-1 text-sm">
          <span>{t(label)}</span>
          <Slider min={min} max={max} step={step} value={[position[key]]}
            onValueChange={([value]) => { if (value !== undefined) setPosition(current => ({ ...current, [key]: value })) }}>
            <SliderThumb label={t(label)} />
          </Slider>
        </div>)}
      </div>
      <footer className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={() => finish()}>{t('form.cancelImageCrop')}</Button>
        <Button onClick={() => finish(frame)}>{t('form.useImageCrop')}</Button>
      </footer>
    </Dialog.Content>
  </Dialog.Root>
}
