import type { OverlayPlacement, OverlayTemplate } from '../model.js'

export type OverlayPageSize = Pick<OverlayTemplate['pages'][number], 'widthPt' | 'heightPt'>
export type OverlayRect = OverlayPlacement['rect']
export interface OverlayPoint { readonly xPt: number; readonly yPt: number }

interface ScreenRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

export const overlayGridPt = 72 / 25.4
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const snap = (value: number) => Math.sign(value) * Math.round(Math.abs(value) / overlayGridPt) * overlayGridPt

function snapEdge(value: number, limit: number): number {
  return value >= limit ? limit : clamp(snap(value), 0, limit)
}

export function overlayScreenPoint(page: OverlayPageSize, visible: ScreenRect, x: number, y: number): OverlayPoint | undefined {
  if (visible.width <= 0 || visible.height <= 0) return
  return {
    xPt: clamp((x - visible.left) / visible.width, 0, 1) * page.widthPt,
    yPt: (1 - clamp((y - visible.top) / visible.height, 0, 1)) * page.heightPt,
  }
}

export function projectOverlayRect({ widthPt, heightPt }: OverlayPageSize, rect: OverlayRect) {
  const horizontal = (value: number) => `${100 * value / widthPt}%`
  const vertical = (value: number) => `${100 * value / heightPt}%`
  return {
    left: horizontal(rect.xPt), top: vertical(heightPt - rect.yPt - rect.heightPt),
    width: horizontal(rect.widthPt), height: vertical(rect.heightPt),
  }
}

export function drawOverlayRect(page: OverlayPageSize, start: OverlayPoint, end: OverlayPoint): OverlayRect | undefined {
  const left = snapEdge(Math.min(start.xPt, end.xPt), page.widthPt)
  const right = snapEdge(Math.max(start.xPt, end.xPt), page.widthPt)
  const bottom = snapEdge(Math.min(start.yPt, end.yPt), page.heightPt)
  const top = snapEdge(Math.max(start.yPt, end.yPt), page.heightPt)
  if (left === right || bottom === top) return
  return { xPt: left, yPt: bottom, widthPt: right - left, heightPt: top - bottom }
}

export function moveOverlayRect(page: OverlayPageSize, rect: OverlayRect, delta: OverlayPoint): OverlayRect {
  return {
    ...rect,
    xPt: clamp(rect.xPt + snap(delta.xPt), 0, page.widthPt - rect.widthPt),
    yPt: clamp(rect.yPt + snap(delta.yPt), 0, page.heightPt - rect.heightPt),
  }
}

export function resizeOverlayRect(page: OverlayPageSize, rect: OverlayRect, delta: OverlayPoint): OverlayRect {
  const top = rect.yPt + rect.heightPt
  const widthPt = clamp(rect.widthPt + snap(delta.xPt), Math.min(overlayGridPt, rect.widthPt), page.widthPt - rect.xPt)
  const heightPt = clamp(rect.heightPt - snap(delta.yPt), Math.min(overlayGridPt, rect.heightPt), top)
  return { xPt: rect.xPt, yPt: top - heightPt, widthPt, heightPt }
}
