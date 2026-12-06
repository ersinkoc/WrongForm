import { describe, expect, test } from 'vitest'
import { drawOverlayRect, moveOverlayRect, overlayGridPt, overlayScreenPoint, projectOverlayRect, resizeOverlayRect } from './geometry.js'

const mm = overlayGridPt
const page = { widthPt: 210 * mm, heightPt: 297 * mm }

describe('PDF placement coordinates', () => {
  test('uses the visible page at the same physical position for any display scale and scroll position', () => {
    const wide = overlayScreenPoint(page, { left: 20, top: -60, width: 840, height: 1188 }, 230, 831)
    const narrow = overlayScreenPoint(page, { left: 10, top: 20, width: 210, height: 297 }, 62.5, 242.75)
    expect(wide).toEqual(narrow)
    expect(wide?.xPt).toBeCloseTo(page.widthPt / 4)
    expect(wide?.yPt).toBeCloseTo(page.heightPt / 4)
    expect(overlayScreenPoint(page, { left: 20, top: -60, width: 840, height: 1188 }, 0, 2000)).toEqual({ xPt: 0, yPt: 0 })
    expect(overlayScreenPoint(page, { left: 0, top: 0, width: 0, height: 1 }, 0, 0)).toBeUndefined()
  })

  test('draws in either direction, snaps both ends and clamps a non-grid page edge', () => {
    const cropped = { widthPt: 33.25 * mm, heightPt: 45.25 * mm }
    const start = { xPt: 3.2 * mm, yPt: 45.25 * mm }
    const end = { xPt: 50 * mm, yPt: 27.1 * mm }
    const rect = drawOverlayRect(cropped, start, end)
    expect(rect).toEqual(drawOverlayRect(cropped, end, start))
    expect(rect?.xPt).toBeCloseTo(3 * mm)
    expect(rect?.yPt).toBeCloseTo(27 * mm)
    expect(rect?.widthPt).toBeCloseTo(30.25 * mm)
    expect(rect?.heightPt).toBeCloseTo(18.25 * mm)
    expect(drawOverlayRect(cropped, start, { ...start, xPt: 3.3 * mm })).toBeUndefined()
  })

  test('moves in physical grid steps without changing the box dimensions', () => {
    const original = { xPt: 10 * mm, yPt: 15 * mm, widthPt: 97 * mm, heightPt: 20 * mm }
    const raised = moveOverlayRect(page, original, { xPt: 0, yPt: mm })
    expect(raised.yPt).toBeCloseTo(16 * mm)
    const edge = moveOverlayRect(page, raised, { xPt: 301 * mm, yPt: -302 * mm })
    expect(edge.xPt).toBeCloseTo(113 * mm)
    expect(edge.yPt).toBe(0)
    expect(edge.widthPt).toBe(original.widthPt)
    expect(edge.heightPt).toBe(original.heightPt)
  })

  test('resizes around the top-left corner and preserves a nonzero rectangle', () => {
    const original = { xPt: 10 * mm, yPt: 15 * mm, widthPt: 35 * mm, heightPt: 20 * mm }
    const resized = resizeOverlayRect(page, original, { xPt: 1.8 * mm, yPt: -4.1 * mm })
    expect(resized.widthPt).toBeCloseTo(37 * mm)
    expect(resized.heightPt).toBeCloseTo(24 * mm)
    expect(resized.yPt + resized.heightPt).toBeCloseTo(original.yPt + original.heightPt)
    const tiny = resizeOverlayRect(page, resized, { xPt: -300 * mm, yPt: 300 * mm })
    expect(tiny.widthPt).toBeCloseTo(mm)
    expect(tiny.heightPt).toBeCloseTo(mm)
    expect(tiny.xPt).toBe(original.xPt)
    const edge = resizeOverlayRect(page, resized, { xPt: 300 * mm, yPt: -300 * mm })
    expect(edge.xPt + edge.widthPt).toBeCloseTo(page.widthPt)
    expect(edge.yPt).toBe(0)
  })

  test('projects a physical box onto the page for a CSS rectangle', () => {
    expect(projectOverlayRect({ widthPt: 100, heightPt: 200 }, { xPt: 20, yPt: 30, widthPt: 25, heightPt: 50 })).toEqual({
      left: '20%', top: '60%', width: '25%', height: '25%',
    })
  })
})
