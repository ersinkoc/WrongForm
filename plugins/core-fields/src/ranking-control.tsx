import { resolveText } from '@wrongform/plugin-sdk/client'
import type { FieldRendererProps } from '@wrongform/plugin-sdk/client'
import { AddIcon, Button, ChevronDownIcon, CloseIcon, GripIcon, IconButton } from '@wrongform/ui'
import { useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { rankingLimits } from './types/ranking.js'
import type { RankingProps } from './types/ranking.js'

type Action = 'handle' | 'up' | 'down' | 'remove' | 'add'
interface Drag { readonly key: string; readonly pointer: number; readonly start: number; readonly offset: number; readonly from: number; readonly to: number; readonly centers: readonly number[] }

const target = { minInlineSize: '2.75rem', minBlockSize: '2.75rem' }
const rowStyle = {
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--wf-space-1)', minInlineSize: 0,
  padding: 'var(--wf-space-1)', border: '1px solid var(--wf-color-border)', borderRadius: 'var(--wf-radius)', background: 'var(--wf-color-surface)',
} as const

function move(keys: readonly string[], from: number, to: number): string[] {
  const next = [...keys]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

function dragged(drag: Drag, clientY: number): Pick<Drag, 'offset' | 'to'> {
  const offset = clientY - drag.start
  const center = (drag.centers[drag.from] ?? 0) + offset
  const to = drag.centers.filter((other, index) => index !== drag.from && (index < drag.from ? other < center : other <= center)).length
  return { offset, to }
}

export function RankingControl(field: FieldRendererProps<RankingProps, string[]>) {
  const { ids, props, state, locale, t } = field
  const editable = field.mode === 'fill' && state.enabled && !state.readonly
  const ranked = field.value ?? []
  const { max } = rankingLimits(props)
  const labels = new Map(props.options.map(option => [option.value, resolveText(option.label, locale, 'en') || option.value]))
  const label = (key: string) => labels.get(key) ?? key
  const remaining = props.options.filter(option => !ranked.includes(option.value))
  const group = useRef<HTMLDivElement>(null)
  const nextFocus = useRef<readonly [Action, string][]>([])
  const [picked, setPicked] = useState<{ readonly key: string; readonly original: readonly string[] } | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [announcement, setAnnouncement] = useState('')

  useLayoutEffect(() => {
    const candidates = nextFocus.current
    nextFocus.current = []
    for (const [action, key] of candidates) {
      const button = group.current?.querySelector<HTMLButtonElement>(`[data-ranking-${action}="${CSS.escape(key)}"]:not(:disabled)`)
      if (button) { button.focus(); return }
    }
  })

  function reorder(key: string, to: number, focus: Action = 'handle') {
    const from = ranked.indexOf(key)
    if (!editable || from < 0 || to < 0 || to >= ranked.length || to === from) return
    nextFocus.current = [[focus, key], ['handle', key]]
    field.onChange(move(ranked, from, to))
    setAnnouncement(t('form.rankingMoved', { label: label(key), position: to + 1, count: ranked.length }))
  }
  function add(key: string) {
    if (!editable || ranked.length >= max) return
    const following = remaining[remaining.findIndex(option => option.value === key) + 1] ?? remaining.find(option => option.value !== key)
    nextFocus.current = [...(following ? [['add', following.value] as [Action, string]] : []), ['handle', key]]
    field.onChange([...ranked, key])
    setAnnouncement(t('form.rankingMoved', { label: label(key), position: ranked.length + 1, count: ranked.length + 1 }))
  }
  function remove(key: string) {
    if (!editable) return
    nextFocus.current = [['add', key]]
    setPicked(null)
    field.onChange(ranked.filter(item => item !== key))
    setAnnouncement(t('form.rankingRemoved', { label: label(key) }))
  }
  function onKeyDown(event: KeyboardEvent, key: string) {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      const position = { label: label(key), position: ranked.indexOf(key) + 1, count: ranked.length }
      setPicked(picked ? null : { key, original: ranked })
      setAnnouncement(t(picked ? 'form.rankingDropped' : 'form.rankingPicked', position))
      return
    }
    if (picked?.key !== key) return
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      reorder(key, ranked.indexOf(key) + (event.key === 'ArrowUp' ? -1 : 1))
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      nextFocus.current = [['handle', key]]
      field.onChange([...picked.original])
      setPicked(null)
      setAnnouncement(t('form.rankingCancelled', { label: label(key) }))
    }
  }
  function onPointerDown(event: PointerEvent<HTMLButtonElement>, key: string) {
    if (!editable || drag || event.button !== 0) return
    const rows = group.current?.querySelectorAll('[data-ranking-row]') ?? []
    const centers = Array.from(rows, row => { const box = row.getBoundingClientRect(); return box.top + box.height / 2 })
    const from = ranked.indexOf(key)
    event.currentTarget.setPointerCapture(event.pointerId)
    setPicked(null)
    setDrag({ key, pointer: event.pointerId, start: event.clientY, offset: 0, from, to: from, centers })
  }
  function onPointerMove(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return
    setDrag({ ...drag, ...dragged(drag, event.clientY) })
  }
  function shift(index: number): number {
    if (!drag) return 0
    if (index === drag.from) return drag.offset
    const step = drag.from < index && index <= drag.to ? -1 : drag.to <= index && index < drag.from ? 1 : 0
    return step * Math.abs((drag.centers[index] ?? 0) - (drag.centers[index + step] ?? 0))
  }

  const hint = editable ? `${ids.input}-ranking-hint` : undefined
  const handleHint = editable ? `${ids.input}-ranking-keys` : undefined
  const description = [field.control?.['aria-describedby'], hint].filter(Boolean).join(' ')
  return <div ref={group} id={ids.input} role="group" tabIndex={-1} aria-labelledby={ids.label} aria-describedby={description || undefined}
    aria-invalid={field.control?.['aria-invalid']} style={{ display: 'grid', gap: 'var(--wf-space-2)', minInlineSize: 0 }}
    onBlur={event => {
      if (event.currentTarget.contains(event.relatedTarget)) return
      setPicked(null)
      if (editable) field.onBlur()
    }}>
    {hint && <small id={hint} style={{ color: 'var(--wf-color-muted)' }}>{t('form.rankingHint', { count: ranked.length, max })}</small>}
    {handleHint && <span id={handleHint} hidden>{t('form.rankingKeyboard')}</span>}
    {ranked.length > 0 && <ol aria-label={t('form.rankingRanked')} style={{ display: 'grid', gap: 'var(--wf-space-1)', margin: 0, padding: 0, listStyle: 'none' }}>
      {ranked.map((key, index) => {
        const name = label(key)
        const active = drag?.key === key || picked?.key === key
        return <li key={key} data-ranking-row style={{ ...rowStyle, position: 'relative', zIndex: active ? 1 : undefined,
          transform: drag ? `translateY(${shift(index)}px)` : undefined,
          outline: active ? '2px solid var(--wf-color-primary)' : undefined }}>
          {editable && <Button variant="ghost" data-ranking-handle={key} aria-label={t('form.rankingHandle', { label: name })}
            aria-describedby={handleHint} aria-pressed={picked?.key === key}
            style={{ ...target, padding: 0, touchAction: 'none', cursor: drag ? 'grabbing' : 'grab' }}
            onKeyDown={event => { onKeyDown(event, key) }} onPointerDown={event => { onPointerDown(event, key) }} onPointerMove={onPointerMove}
            onPointerUp={event => {
              if (drag?.pointer !== event.pointerId) return
              setDrag(null)
              // The last move may not have rendered yet, so measure the release itself.
              reorder(key, dragged(drag, event.clientY).to)
            }}
            onPointerCancel={() => { setDrag(null) }}><GripIcon width={18} height={18} /></Button>}
          <span style={{ flex: '1 1 6rem', minInlineSize: 0, overflowWrap: 'anywhere', paddingInline: 'var(--wf-space-1)' }}>
            <strong>{index + 1}.</strong> {name}
          </span>
          {editable && <span style={{ display: 'flex', marginInlineStart: 'auto' }}>
            <IconButton label={t('form.rankingMoveUp', { label: name })} data-ranking-up={key} style={target} disabled={index === 0}
              onClick={() => { reorder(key, index - 1, 'up') }}><ChevronDownIcon width={18} height={18} style={{ transform: 'rotate(180deg)' }} /></IconButton>
            <IconButton label={t('form.rankingMoveDown', { label: name })} data-ranking-down={key} style={target} disabled={index === ranked.length - 1}
              onClick={() => { reorder(key, index + 1, 'down') }}><ChevronDownIcon width={18} height={18} /></IconButton>
            <IconButton label={t('form.rankingRemove', { label: name })} data-ranking-remove={key} style={target}
              onClick={() => { remove(key) }}><CloseIcon width={18} height={18} /></IconButton>
          </span>}
        </li>
      })}
    </ol>}
    {remaining.length > 0 && <ul aria-label={t('form.rankingRemaining')} style={{ display: 'grid', gap: 'var(--wf-space-1)', margin: 0, padding: 0, listStyle: 'none' }}>
      {remaining.map(option => <li key={option.value}>
        {editable ? <Button variant="secondary" data-ranking-add={option.value} disabled={ranked.length >= max}
          aria-label={t('form.rankingAdd', { label: label(option.value) })}
          style={{ ...target, inlineSize: '100%', justifyContent: 'flex-start', textAlign: 'start', whiteSpace: 'normal', overflowWrap: 'anywhere' }}
          onClick={() => { add(option.value) }}><AddIcon width={18} height={18} />{label(option.value)}</Button>
          : <span style={{ ...rowStyle, color: 'var(--wf-color-muted)' }}>{label(option.value)}</span>}
      </li>)}
    </ul>}
    <span role="status" style={{ position: 'absolute', inlineSize: 1, blockSize: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>{announcement}</span>
  </div>
}
