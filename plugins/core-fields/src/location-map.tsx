import type { FieldRendererProps, MapApi } from '@wrongform/plugin-sdk/client'
import { IconButton } from '@wrongform/ui'
import { AddIcon } from '@wrongform/ui/icons'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { locationCell } from './types/location.js'
import type { LocationProps } from './types/location.js'
import { project, shift, tileSize, unproject, visibleTiles } from './web-mercator.js'
import type { MapPoint } from './web-mercator.js'

const height = 288
const maxStoredTiles = 160
const requestDelayMs = 120
const tapTolerance = 6
const steps: Readonly<Record<string, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

export interface MapView {
  readonly center: MapPoint
  readonly zoom: number
}

export function LocationMap({ map, view, setView, point, precision, id, label, describedBy, t, onPick }: {
  readonly map: MapApi
  readonly view: MapView
  readonly setView: (view: MapView) => void
  readonly point: MapPoint | undefined
  readonly precision: LocationProps['precision']
  readonly id: string
  readonly label: string
  readonly describedBy: string | undefined
  readonly t: FieldRendererProps<unknown, unknown>['t']
  readonly onPick: (point: MapPoint) => void
}) {
  const { center, zoom } = view
  const canvas = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [loaded, setLoaded] = useState(0)
  const [failed, setFailed] = useState(false)
  const [focused, setFocused] = useState(false)
  const images = useRef(new Map<string, ImageBitmap>())
  const drag = useRef<{ readonly pointer: number; readonly x: number; readonly y: number; readonly center: MapPoint; moved: boolean }>(undefined)
  const keysId = id + '-map-keys'

  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => { if (entry) setWidth(Math.round(entry.contentRect.width)) })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const stored = images.current
    return () => {
      for (const image of stored.values()) image.close()
      stored.clear()
    }
  }, [])

  const load = useEffectEvent(async (tile: { readonly z: number; readonly x: number; readonly y: number }, key: string, signal: AbortSignal) => {
    try {
      const image = await createImageBitmap(await map.tile({ z: tile.z, x: tile.x, y: tile.y }, signal))
      if (signal.aborted) return image.close()
      images.current.get(key)?.close()
      images.current.set(key, image)
      for (const [oldest, stale] of images.current) {
        if (images.current.size <= maxStoredTiles) break
        stale.close()
        images.current.delete(oldest)
      }
      setFailed(false)
      setLoaded(count => count + 1)
    } catch { if (!signal.aborted) setFailed(true) }
  })
  // Only the visible tiles are requested, and only after the map rests for a moment.
  useEffect(() => {
    if (!width) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const wanted = new Map(visibleTiles(center, zoom, width, height).map(tile => [`${tile.z}/${tile.x}/${tile.y}`, tile]))
      for (const [key, tile] of wanted) if (!images.current.has(key)) void load(tile, key, controller.signal)
    }, requestDelayMs)
    return () => { clearTimeout(timer); controller.abort() }
  }, [center, zoom, width])

  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context || !width) return
    const scale = Math.min(2, window.devicePixelRatio || 1)
    element.width = width * scale
    element.height = height * scale
    context.scale(scale, scale)
    const style = getComputedStyle(element)
    for (const tile of visibleTiles(center, zoom, width, height)) {
      const key = `${tile.z}/${tile.x}/${tile.y}`
      const image = images.current.get(key)
      if (!image) continue
      images.current.delete(key)
      images.current.set(key, image)
      context.drawImage(image, Math.round(tile.left), Math.round(tile.top), tileSize, tileSize)
    }
    if (point) {
      const world = tileSize * 2 ** zoom
      const middle = project(center, zoom)
      const target = project(point, zoom)
      // The shortest way around the world, so that the marker also shows next to the date line.
      const across = ((target.x - middle.x + world / 2) % world + world) % world - world / 2
      const x = width / 2 + across
      const y = height / 2 + target.y - middle.y
      context.fillStyle = context.strokeStyle = style.getPropertyValue('--wf-color-primary') || '#1d4ed8'
      if (precision === 'approximate') {
        const cell = locationCell(point)
        const size = (cell.east - cell.west) / 360 * world
        const tall = project({ latitude: cell.south, longitude: 0 }, zoom).y - project({ latitude: cell.north, longitude: 0 }, zoom).y
        context.globalAlpha = 0.25
        context.fillRect(x - size / 2, y - tall / 2, size, tall)
        context.globalAlpha = 1
        context.strokeRect(x - size / 2, y - tall / 2, size, tall)
      }
      context.beginPath()
      context.arc(x, y, 8, 0, Math.PI * 2)
      context.fill()
      context.lineWidth = 3
      context.strokeStyle = '#fff'
      context.stroke()
    }
    if (focused) {
      context.lineWidth = 2
      for (const [color, offset] of [['#fff', 1], ['#111', 0]] as const) {
        context.strokeStyle = color
        context.beginPath()
        context.moveTo(width / 2 - 12, height / 2 + offset)
        context.lineTo(width / 2 + 12, height / 2 + offset)
        context.moveTo(width / 2 + offset, height / 2 - 12)
        context.lineTo(width / 2 + offset, height / 2 + 12)
        context.stroke()
      }
    }
  }, [center, focused, loaded, point, precision, width, zoom])

  function changeZoom(by: number) {
    setView({ center, zoom: Math.max(1, Math.min(map.maxZoom, zoom + by)) })
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const step = steps[event.key]
    if (step) setView({ center: shift(center, zoom, step[0] * (event.shiftKey ? 160 : 40), step[1] * (event.shiftKey ? 160 : 40)), zoom })
    else if (event.key === '+' || event.key === '=') changeZoom(1)
    else if (event.key === '-') changeZoom(-1)
    else if (event.key === 'Enter' || event.key === ' ') onPick(center)
    else return
    event.preventDefault()
  }
  function onPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || !event.isPrimary) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, center, moved: false }
  }
  function onPointerMove(event: PointerEvent) {
    const start = drag.current
    if (start?.pointer !== event.pointerId) return
    const x = start.x - event.clientX
    const y = start.y - event.clientY
    if (!start.moved && Math.hypot(x, y) < tapTolerance) return
    start.moved = true
    setView({ center: shift(start.center, zoom, x, y), zoom })
  }
  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const start = drag.current
    drag.current = undefined
    if (start?.pointer !== event.pointerId || start.moved) return
    const bounds = event.currentTarget.getBoundingClientRect()
    const middle = project(center, zoom)
    onPick(unproject({ x: middle.x + event.clientX - bounds.left - bounds.width / 2, y: middle.y + event.clientY - bounds.top - bounds.height / 2 }, zoom))
  }

  const { attribution } = map
  return <div className="grid min-w-0 gap-1">
    <div className="relative isolate min-w-0 overflow-hidden rounded-lg border border-(--wf-color-border) bg-(--wf-color-background)">
      <div role="application" tabIndex={0} aria-label={label} aria-describedby={[describedBy, keysId].filter(Boolean).join(' ')}
        className="block cursor-crosshair touch-none focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-(--wf-color-primary)"
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onKeyDown={onKeyDown}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => { drag.current = undefined }}>
        <canvas ref={canvas} aria-hidden="true" data-tiles={loaded} style={{ display: 'block', inlineSize: '100%', blockSize: height }} />
      </div>
      <div className="absolute end-2 top-2 grid gap-1 rounded-lg bg-(--wf-color-surface)">
        <IconButton label={t('form.locationZoomIn')} disabled={zoom >= map.maxZoom} onClick={() => changeZoom(1)}><AddIcon width={16} height={16} /></IconButton>
        <IconButton label={t('form.locationZoomOut')} disabled={zoom <= 1} onClick={() => changeZoom(-1)}><span aria-hidden="true">−</span></IconButton>
      </div>
      <small className="absolute end-0 bottom-0 max-w-full bg-(--wf-color-surface) px-1.5 text-xs text-(--wf-color-text)">
        {attribution.url ? <a className="text-inherit" href={attribution.url} target="_blank" rel="noopener noreferrer">{attribution.text}</a> : attribution.text}
      </small>
    </div>
    <small id={keysId} className="text-(--wf-color-muted)">{t('form.locationMapKeys')}</small>
    {failed && <p role="status" className="m-0 text-sm text-(--wf-color-muted)">{t('form.locationMapFailed')}</p>}
  </div>
}
