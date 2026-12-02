import { Button, TrashIcon } from '@wrongform/ui'
import { useId, useRef, useState } from 'react'
import type { PointerEvent, ReactNode } from 'react'

type Point = { readonly x: number; readonly y: number }
type Stroke = Point[]

const moveKeys = {
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
} as const

function paint(context: CanvasRenderingContext2D, color: string, start: Point, end = start) {
  context.lineWidth = 3.5
  context.lineCap = 'round'
  context.strokeStyle = color
  context.beginPath()
  context.moveTo(start.x, start.y)
  context.lineTo(end.x + (start === end ? 0.1 : 0), end.y)
  context.stroke()
}

export function InkPad({ width, height, color, label, instructions, undo, clear, disabled, canvas, setInk, background }: {
  readonly width: number
  readonly height: number
  readonly color: string
  readonly label: string
  readonly instructions: string
  readonly undo: string
  readonly clear: string
  readonly disabled: boolean
  readonly canvas: { current: HTMLCanvasElement | null }
  readonly setInk: (ink: boolean) => void
  readonly background?: ReactNode
}) {
  const help = useId()
  const draft = useRef<Stroke[]>([])
  const pointer = useRef<number | null>(null)
  const penDown = useRef(false)
  const cursor = useRef<Point>({ x: width / 2, y: height / 2 })
  const [caret, setCaret] = useState<Point>()
  const [ink, setLocalInk] = useState(false)

  function started(point: Point) {
    draft.current.push([point])
    const context = canvas.current?.getContext('2d')
    if (context) paint(context, color, point)
    if (!ink) { setLocalInk(true); setInk(true) }
  }

  function traced(point: Point) {
    const stroke = draft.current.at(-1)
    const previous = stroke?.at(-1)
    if (!stroke || !previous || Math.hypot(point.x - previous.x, point.y - previous.y) < 1) return
    stroke.push(point)
    const context = canvas.current?.getContext('2d')
    if (context) paint(context, color, previous, point)
  }

  function redraw() {
    const context = canvas.current?.getContext('2d')
    if (context) {
      context.clearRect(0, 0, width, height)
      for (const stroke of draft.current) {
        let previous = stroke[0]
        if (previous) paint(context, color, previous)
        for (const point of stroke.slice(1)) {
          if (previous) paint(context, color, previous, point)
          previous = point
        }
      }
    }
    const remaining = draft.current.length > 0
    setLocalInk(remaining)
    setInk(remaining)
  }

  function bounded(x: number, y: number): Point {
    return { x: Math.max(2, Math.min(width - 2, x)), y: Math.max(2, Math.min(height - 2, y)) }
  }

  function position(event: PointerEvent<HTMLCanvasElement>, clientX = event.clientX, clientY = event.clientY): Point {
    const rect = event.currentTarget.getBoundingClientRect()
    return bounded((clientX - rect.x) * width / rect.width, (clientY - rect.y) * height / rect.height)
  }

  function stop(event: PointerEvent<HTMLCanvasElement>) {
    if (pointer.current === event.pointerId) pointer.current = null
  }

  return <div className="grid min-w-0 gap-2">
    <div className="relative w-full min-w-0 justify-self-center rounded-xl bg-white" style={{ maxInlineSize: `${width / height * 54}dvh` }}>
      {background}
      <canvas ref={canvas} width={width} height={height} role="img" tabIndex={disabled ? -1 : 0}
        aria-label={label} aria-describedby={help} aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Space"
        className="relative block h-auto w-full touch-none cursor-crosshair rounded-xl border border-(--wf-color-border) focus-visible:outline-2 focus-visible:outline-(--wf-color-primary)"
        onPointerDown={event => {
          if (disabled || event.button !== 0 || !event.isPrimary || pointer.current !== null) return
          pointer.current = event.pointerId
          penDown.current = false
          setCaret(undefined)
          event.currentTarget.setPointerCapture(event.pointerId)
          started(position(event))
        }} onPointerMove={event => {
          if (disabled || pointer.current !== event.pointerId) return
          const samples = event.nativeEvent.getCoalescedEvents?.()
          if (samples?.length) for (const sample of samples) traced(position(event, sample.clientX, sample.clientY))
          else traced(position(event))
        }} onPointerUp={event => {
          if (!disabled && pointer.current === event.pointerId) traced(position(event))
          stop(event)
        }} onPointerCancel={stop} onLostPointerCapture={stop}
        onBlur={() => { penDown.current = false; setCaret(undefined) }}
        onKeyDown={event => {
          if (disabled || pointer.current !== null) return
          if (event.key === ' ') {
            event.preventDefault()
            if (event.repeat) return
            penDown.current = !penDown.current
            if (penDown.current) started(cursor.current)
            setCaret(cursor.current)
            return
          }
          if (!Object.hasOwn(moveKeys, event.key)) return
          const direction = moveKeys[event.key as keyof typeof moveKeys]
          event.preventDefault()
          const step = event.shiftKey ? 20 : 6
          cursor.current = bounded(cursor.current.x + direction.x * step, cursor.current.y + direction.y * step)
          if (penDown.current) traced(cursor.current)
          setCaret(cursor.current)
        }}>
        {label}
      </canvas>
      {caret && <span aria-hidden="true" className="pointer-events-none absolute size-3 -translate-1/2 rounded-full border border-white bg-(--wf-color-primary)"
        style={{ left: `${caret.x / width * 100}%`, top: `${caret.y / height * 100}%` }} />}
    </div>
    <p id={help} className="m-0 text-xs text-(--wf-color-muted)">{instructions}</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="ghost" disabled={!ink || disabled} onClick={() => {
        penDown.current = false
        draft.current.pop()
        redraw()
      }}>{undo}</Button>
      <Button variant="ghost" disabled={!ink || disabled} onClick={() => {
        penDown.current = false
        draft.current = []
        redraw()
      }}><TrashIcon width={15} height={15} />{clear}</Button>
    </div>
  </div>
}
