import { overlayCharacterPitch } from '@wrongform/plugin-sdk/client'
import type { PdfOverlayCanvasProps, PdfOverlayPlacementFrame, PdfOverlayRect } from '@wrongform/plugin-sdk/client'
import { Button, LocalImagePreview } from '@wrongform/ui'
import { useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { drawOverlayRect, moveOverlayRect, overlayGridPt, overlayScreenPoint, projectOverlayRect, resizeOverlayRect } from './geometry.js'
import type { OverlayPoint } from './geometry.js'

const text = {
  en: {
    surface: 'Placement canvas', draw: 'Draw box', cancel: 'Cancel drawing', remove: 'Remove box', box: 'Box',
    instructions: 'Drag on the page or press Enter to add a box.', resize: 'Resize box',
  },
  tr: {
    surface: 'Yerleşim alanı', draw: 'Kutu çiz', cancel: 'Çizimi iptal et', remove: 'Kutuyu kaldır', box: 'Kutu',
    instructions: 'Kutu eklemek için sayfada sürükle veya Enter’a bas.', resize: 'Kutuyu boyutlandır',
  },
} as const

const arrowDeltas: Readonly<Record<string, OverlayPoint>> = {
  ArrowLeft: { xPt: -overlayGridPt, yPt: 0 }, ArrowRight: { xPt: overlayGridPt, yPt: 0 },
  ArrowDown: { xPt: 0, yPt: -overlayGridPt }, ArrowUp: { xPt: 0, yPt: overlayGridPt },
}

type EditKind = 'move' | 'resize'
type Gesture = { readonly kind: 'draw' } | { readonly kind: EditKind; readonly frame: PdfOverlayPlacementFrame }
type ActiveGesture = Gesture & { readonly pointerId: number; readonly start: OverlayPoint }
type Draft = { readonly id: string | null; readonly rect: PdfOverlayRect }

export function OverlayCanvas({ page, preview, label, locale, placements, selected, canAdd, onSelect, onAdd, onChange, onRemove }: PdfOverlayCanvasProps) {
  const copy = locale.startsWith('tr') ? text.tr : text.en
  const surface = useRef<HTMLDivElement>(null)
  const gesture = useRef<ActiveGesture>(null)
  const [drawing, setDrawing] = useState(false)
  const [draft, setDraft] = useState<Draft>()
  const drawingEnabled = drawing && canAdd
  const selectedRect = draft?.rect ?? placements.find(frame => frame.id === selected)?.rect
  const pageScale = 1600 / Math.max(page.widthPt, page.heightPt)

  function begin(event: PointerEvent<HTMLElement>, operation: Gesture) {
    const element = surface.current
    if (!element || gesture.current || !event.isPrimary || event.button !== 0) return
    const start = overlayScreenPoint(page, element.getBoundingClientRect(), event.clientX, event.clientY)
    if (!start) return
    event.preventDefault()
    event.stopPropagation()
    if (operation.kind !== 'draw') {
      event.currentTarget.focus()
      onSelect(operation.frame.id)
    }
    element.setPointerCapture(event.pointerId)
    gesture.current = { ...operation, pointerId: event.pointerId, start }
  }

  function measure(event: PointerEvent<HTMLDivElement>, active: ActiveGesture): Draft | undefined {
    const point = overlayScreenPoint(page, event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)
    if (!point) return
    if (active.kind === 'draw') {
      const rect = drawOverlayRect(page, active.start, point)
      return rect && { id: null, rect }
    }
    const delta = { xPt: point.xPt - active.start.xPt, yPt: point.yPt - active.start.yPt }
    const change = active.kind === 'move' ? moveOverlayRect : resizeOverlayRect
    return { id: active.frame.id, rect: change(page, active.frame.rect, delta) }
  }

  function cancel() {
    const active = gesture.current
    gesture.current = null
    if (active && surface.current?.hasPointerCapture(active.pointerId)) surface.current.releasePointerCapture(active.pointerId)
    setDraft(undefined)
  }

  function cancelPointer(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current?.pointerId === event.pointerId) cancel()
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const active = gesture.current
    if (active?.pointerId !== event.pointerId) return
    const next = measure(event, active)
    cancel()
    if (!next) return
    if (next.id === null) {
      onAdd(next.rect)
      setDrawing(false)
    } else if (active.kind !== 'draw' && !sameRect(active.frame.rect, next.rect)) {
      onChange(next.id, next.rect)
    }
  }

  function handleCanvasKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && (drawingEnabled || gesture.current)) {
      cancel()
      setDrawing(false)
      return
    }
    if (event.key !== 'Enter' || !drawingEnabled || event.target !== event.currentTarget) return
    const rect = drawOverlayRect(page, { xPt: page.widthPt * 0.35, yPt: page.heightPt * 0.45 },
      { xPt: page.widthPt * 0.65, yPt: page.heightPt * 0.5 })
    if (!rect) return
    event.preventDefault()
    onAdd(rect)
    setDrawing(false)
  }

  function editWithKeys(event: KeyboardEvent<HTMLButtonElement>, frame: PdfOverlayPlacementFrame, kind: EditKind) {
    const delta = Object.hasOwn(arrowDeltas, event.key) ? arrowDeltas[event.key] : undefined
    if (!delta || drawingEnabled || gesture.current) return
    event.preventDefault()
    const change = kind === 'move' ? moveOverlayRect : resizeOverlayRect
    const next = change(page, frame.rect, delta)
    if (!sameRect(frame.rect, next)) onChange(frame.id, next)
  }

  return <div className="grid gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant={drawingEnabled ? 'secondary' : 'primary'} aria-pressed={drawingEnabled}
        disabled={!canAdd} onClick={() => {
          if (drawingEnabled) { cancel(); setDrawing(false) }
          else { setDrawing(true); surface.current?.focus() }
        }}>{drawingEnabled ? copy.cancel : copy.draw}</Button>
      {selected && <Button type="button" variant="ghost" onClick={() => { onRemove(selected); surface.current?.focus() }}>
        {copy.remove}
      </Button>}
      {selectedRect && <span className="ms-auto text-sm tabular-nums text-(--wf-color-muted)">
        {millimeters(selectedRect.widthPt, locale)} × {millimeters(selectedRect.heightPt, locale)} mm
      </span>}
    </div>
    {drawingEnabled && <p className="m-0 text-sm text-(--wf-color-muted)">{copy.instructions}</p>}
    <div className="min-w-0 rounded-xl bg-slate-100 p-3 dark:bg-slate-950 sm:p-5">
      <div className={'relative overflow-hidden rounded-sm bg-white shadow-sm outline-offset-2 focus-visible:outline-indigo-600' +
        (drawingEnabled ? ' cursor-crosshair touch-none' : '')}
        ref={surface} tabIndex={0} role="group" aria-label={copy.surface} onKeyDown={handleCanvasKey}
        onPointerDown={event => {
          if (drawingEnabled) begin(event, { kind: 'draw' })
          else onSelect(null)
        }}
        onPointerMove={event => {
          const active = gesture.current
          if (active?.pointerId === event.pointerId) setDraft(measure(event, active))
        }}
        onPointerUp={finish} onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}>
        <LocalImagePreview blob={preview} label={label}
          width={Math.max(1, Math.round(page.widthPt * pageScale))} height={Math.max(1, Math.round(page.heightPt * pageScale))}
          className="pointer-events-none block h-auto w-full" />
        {placements.map((frame, index) => {
          const isSelected = selected === frame.id
          const rect = draft?.id === frame.id ? draft.rect : frame.rect
          const textBinding = frame.binding?.kind === 'field' || frame.binding?.kind === 'expr'
          const pitch = textBinding ? overlayCharacterPitch(rect, frame.style?.boxes) : undefined
          const guide = pitch && pitch < rect.widthPt ? `${100 * pitch / rect.widthPt}%` : undefined
          return <div key={frame.id} style={projectOverlayRect(page, rect)} className={'absolute' +
            (drawingEnabled ? ' pointer-events-none' : '') + (isSelected ? ' z-10' : '')}>
            <button type="button" aria-label={`${copy.box} ${index + 1}`} aria-pressed={isSelected}
              className={'absolute inset-0 w-full touch-none cursor-move border focus-visible:outline-2 focus-visible:outline-offset-1' +
                (isSelected ? ' border-indigo-700 bg-indigo-400/30 outline-indigo-700' : ' border-indigo-500 bg-indigo-300/25 outline-indigo-600')}
              onClick={() => onSelect(frame.id)} onPointerDown={event => begin(event, { kind: 'move', frame })}
              onKeyDown={event => editWithKeys(event, frame, 'move')} />
            {guide && <span aria-hidden="true" className="pointer-events-none absolute inset-0 text-indigo-600/70"
              style={{ backgroundImage: `repeating-linear-gradient(to right, transparent 0, transparent calc(${guide} - 1px), currentColor calc(${guide} - 1px), currentColor ${guide})` }} />}
            {isSelected && <button type="button" aria-label={copy.resize}
              className="absolute right-0 bottom-0 size-4 touch-none cursor-nwse-resize rounded-tl-md border border-white bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-indigo-700"
              onPointerDown={event => begin(event, { kind: 'resize', frame })}
              onKeyDown={event => editWithKeys(event, frame, 'resize')} />}
          </div>
        })}
        {draft?.id === null && <span aria-hidden="true" style={projectOverlayRect(page, draft.rect)}
          className="pointer-events-none absolute z-20 border border-dashed border-indigo-700 bg-indigo-300/35" />}
      </div>
    </div>
  </div>
}

function sameRect(before: PdfOverlayRect, after: PdfOverlayRect): boolean {
  return before.xPt === after.xPt && before.yPt === after.yPt && before.widthPt === after.widthPt && before.heightPt === after.heightPt
}

function millimeters(points: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(points / overlayGridPt)
}
