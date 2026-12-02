import type { Node } from '@wrongform/builder-core'
import type { FormViewProps } from '@wrongform/renderer'
import { GripIcon } from '@wrongform/ui'
import { useEffect, useEffectEvent, useRef } from 'react'
import styles from './builder.module.css'

export type FieldSpan = Node['layout']['span']

interface ResizeGesture {
  readonly pointer: number
  readonly start: number
  readonly span: FieldSpan
  readonly column: number
  readonly direction: number
  next: FieldSpan
}

const spans = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

function boundedSpan(value: number): FieldSpan {
  return spans[Math.max(0, Math.min(spans.length - 1, Math.round(value) - 1))] ?? 12
}

function keyboardSpan(key: string, span: FieldSpan, direction: number): number | undefined {
  switch (key) {
    case 'ArrowRight': return span + direction
    case 'ArrowLeft': return span - direction
    case 'ArrowUp': return span + 1
    case 'ArrowDown': return span - 1
    case 'Home': return 1
    case 'End': return 12
  }
}

export function FieldResize({ label, span, preview, commit, t }: {
  readonly label: string
  readonly span: FieldSpan
  readonly preview: (span: FieldSpan | undefined) => void
  readonly commit: (span: FieldSpan) => void
  readonly t: FormViewProps['t']
}) {
  const active = useRef<ResizeGesture | null>(null)
  const clearOnDetach = useEffectEvent(() => preview(undefined))
  useEffect(() => () => {
    if (active.current) clearOnDetach()
  }, [])

  function finish(target: HTMLElement, pointer: number, save: boolean) {
    const gesture = active.current
    if (!gesture || gesture.pointer !== pointer) return
    active.current = null
    if (target.hasPointerCapture(pointer)) target.releasePointerCapture(pointer)
    if (save && gesture.next !== gesture.span) commit(gesture.next)
    preview(undefined)
  }

  return <div role="slider" tabIndex={0} aria-label={label} aria-valuemin={1} aria-valuemax={12} aria-valuenow={span}
    aria-valuetext={t('builder.columns', { count: span })} title={label} className={styles.resizeHandle} data-field-resize
    onClick={event => event.stopPropagation()}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || active.current) return
      const grid = event.currentTarget.closest<HTMLElement>('[data-wf-grid]')
      if (!grid) return
      const style = getComputedStyle(grid)
      const gap = Number.parseFloat(style.columnGap) || 0
      const column = (grid.getBoundingClientRect().width + gap) / 12
      if (column <= 0) return
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
      active.current = { pointer: event.pointerId, start: event.clientX, span, column, direction: style.direction === 'rtl' ? -1 : 1, next: span }
    }}
    onPointerMove={event => {
      const gesture = active.current
      if (!gesture || gesture.pointer !== event.pointerId) return
      const next = boundedSpan(gesture.span + (event.clientX - gesture.start) * gesture.direction / gesture.column)
      if (next === gesture.next) return
      gesture.next = next
      preview(next)
    }}
    onPointerUp={event => finish(event.currentTarget, event.pointerId, true)}
    onPointerCancel={event => finish(event.currentTarget, event.pointerId, false)}
    onLostPointerCapture={event => finish(event.currentTarget, event.pointerId, false)}
    onKeyDown={event => {
      const gesture = active.current
      if (gesture) {
        if (event.key === 'Escape') {
          event.preventDefault()
          finish(event.currentTarget, gesture.pointer, false)
        }
        return
      }
      if (event.altKey) return
      const dir = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1
      const next = keyboardSpan(event.key, span, dir)
      if (next === undefined) return
      event.preventDefault()
      const adjusted = boundedSpan(next)
      if (adjusted !== span) commit(adjusted)
    }}>
    <GripIcon width={17} height={17} />
  </div>
}
