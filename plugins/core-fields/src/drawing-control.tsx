import { Button, Dialog, LocalImagePreview } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { CaptureField, useCaptureSave } from './capture-field.js'
import type { CaptureView } from './capture-field.js'
import { InkPad } from './ink-pad.js'
import type { DrawingProps } from './types/drawing.js'

type DrawingView = CaptureView<DrawingProps>
const labels = { add: 'form.addDrawing', replace: 'form.replaceDrawing', remove: 'form.removeDrawing',
  empty: 'form.noDrawing', saved: 'form.drawingSaved', preview: 'form.drawingPreview' }

export function DrawingControl(view: DrawingView) {
  return <CaptureField view={view} labels={labels} thumbnail={{ width: 256, height: 128 }}
    edit={close => <DrawingDialog view={view} close={close} />} />
}

function composite(strokes: HTMLCanvasElement, background: HTMLCanvasElement | null): HTMLCanvasElement {
  if (!background) return strokes
  const canvas = strokes.ownerDocument.createElement('canvas')
  canvas.width = strokes.width
  canvas.height = strokes.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas is unavailable')
  context.drawImage(background, 0, 0)
  context.drawImage(strokes, 0, 0)
  return canvas
}

function DrawingDialog({ view, close }: { readonly view: DrawingView; readonly close: () => void }) {
  const { props, t, uploads, value } = view
  const [ink, setInk] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const background = useRef<HTMLCanvasElement>(null)
  const { busy, failed, save, scanning } = useCaptureSave(view, 'drawing.png', close)
  const { width, height } = props
  const blob = props.background ? uploads.localPreview?.(props.background.fileId) : undefined
  return <Dialog.Content portalContainer={document.body}
    onEscapeKeyDown={event => { if (busy) event.preventDefault() }}
    onPointerDownOutside={event => { if (busy) event.preventDefault() }} className="[inline-size:min(44rem,calc(100%-2rem))]!">
    <header className="grid min-w-0 gap-1">
      <Dialog.Title>{t(value ? labels.replace : labels.add)}</Dialog.Title>
      <Dialog.Description>{t('form.drawingDescription', { width, height })}</Dialog.Description>
    </header>
    <InkPad width={width} height={height} color="#17223a" label={t('form.drawingCanvas')}
      instructions={t('form.signatureInstructions')} undo={t('form.undoStroke')} clear={t('form.clearSignature')}
      disabled={busy || failed} canvas={canvas} setInk={setInk}
      background={blob && <LocalImagePreview blob={blob} width={width} height={height} surface={background} scaleToFit
        className="pointer-events-none absolute inset-0 h-full w-full rounded-xl" />} />
    {failed && <p role="alert" className="m-0 text-sm text-(--wf-color-danger)">{t('form.drawingSaveFailed')}</p>}
    <footer className="flex flex-wrap justify-end gap-2">
      <Dialog.Close asChild><Button variant="secondary" disabled={busy}>{t('form.cancelSignature')}</Button></Dialog.Close>
      <Button disabled={busy || !ink} onClick={() => {
        const drawing = canvas.current
        if (drawing) void save(() => composite(drawing, background.current))
      }}>
        <span aria-live="polite">{t(scanning ? 'form.scanningFile' : busy ? 'form.filesAttaching' : failed ? 'form.retryFileTransfer' : 'form.saveDrawing')}</span>
      </Button>
    </footer>
  </Dialog.Content>
}
