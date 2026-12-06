import type { PdfOverlayPlacementFrame, PdfOverlayRect } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { overlayGridPt } from './geometry.js'
import { OverlayCanvas } from './placement-canvas.js'

const dimensions = { index: 0, widthPt: 210 * overlayGridPt, heightPt: 297 * overlayGridPt }
const bitmap = document.createElement('canvas')
const preview = await new Promise<Blob>((resolve, reject) => {
  bitmap.toBlob(blob => { if (blob) resolve(blob); else reject(new Error('Could not create fixture PNG')) })
})

function mount() {
  const change = vi.fn<(id: string, rect: PdfOverlayRect) => void>()
  const add = vi.fn<(rect: PdfOverlayRect) => void>()
  function TestCanvas() {
    const [frames, setFrames] = useState<PdfOverlayPlacementFrame[]>([])
    const [selected, select] = useState<string | null>(null)
    return <OverlayCanvas page={dimensions} preview={preview} label="Page 1 of 2" locale="en"
      placements={frames} selected={selected} canAdd onSelect={select} onAdd={rect => {
        add(rect)
        const id = 'frame-' + frames.length
        setFrames([...frames, { id, rect }])
        select(id)
      }} onChange={(id, rect) => {
        change(id, rect)
        setFrames(frames.map(frame => frame.id === id ? { id, rect } : frame))
      }} onRemove={id => {
        setFrames(frames.filter(frame => frame.id !== id))
        select(null)
      }} />
  }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<TestCanvas />))
  return { add, change, dispose: () => { root.unmount(); host.remove() } }
}

test('creates a box by keyboard and moves, resizes and removes it', async () => {
  const { add, change, dispose } = mount()
  try {
    await page.getByRole('button', { name: 'Draw box' }).click()
    await userEvent.keyboard('{Enter}')
    const box = page.getByRole('button', { name: 'Box 1', exact: true })
    await expect.element(box).toBeVisible()
    const original = add.mock.calls[0]?.[0]
    if (!original) expect.unreachable('Expected the new placement')
    const element = box.element()
    if (element instanceof HTMLElement) element.focus()
    await userEvent.keyboard('{ArrowRight}')
    const moved = change.mock.calls[0]?.[1]
    expect(moved?.xPt).toBeCloseTo(original.xPt + overlayGridPt)
    expect(moved?.widthPt).toBeCloseTo(original.widthPt)
    const resize = page.getByRole('button', { name: 'Resize box' }).element()
    if (resize instanceof HTMLElement) resize.focus()
    await userEvent.keyboard('{ArrowDown}')
    const resized = change.mock.calls[1]?.[1]
    expect(resized?.heightPt).toBeCloseTo(original.heightPt + overlayGridPt)
    expect(resized?.yPt).toBeCloseTo(original.yPt - overlayGridPt)
    await page.getByRole('button', { name: 'Remove box' }).click()
    await expect.poll(() => box.elements().length).toBe(0)
  } finally { dispose() }
})

test('applies pointer gestures on release and discards a canceled gesture', async () => {
  const { add, dispose } = mount()
  try {
    await page.getByRole('button', { name: 'Draw box' }).click()
    const stage = page.getByRole('group', { name: 'Placement canvas' }).element()
    if (!(stage instanceof HTMLElement)) expect.unreachable('Expected the placement canvas')
    const bounds = stage.getBoundingClientRect()
    const capture = vi.spyOn(stage, 'setPointerCapture').mockImplementation(() => undefined)
    const pointer = (kind: string, x: number, y: number) => stage.dispatchEvent(new PointerEvent(kind, {
      pointerId: 7, isPrimary: true, clientX: bounds.left + bounds.width * x, clientY: bounds.top + bounds.height * y,
      bubbles: true, cancelable: true,
    }))
    try {
      flushSync(() => { pointer('pointerdown', 0.1, 0.15); pointer('pointermove', 0.5, 0.3); pointer('pointercancel', 0.5, 0.3) })
      expect(add).not.toHaveBeenCalled()
      flushSync(() => { pointer('pointerdown', 0.1, 0.15); pointer('pointermove', 0.5, 0.3) })
      expect(add).not.toHaveBeenCalled()
      flushSync(() => { pointer('pointerup', 0.5, 0.3) })
      const created = add.mock.calls[0]?.[0]
      expect(created?.xPt).toBeCloseTo(21 * overlayGridPt)
      expect(created?.widthPt).toBeCloseTo(84 * overlayGridPt)
      expect(created?.yPt).toBeCloseTo(208 * overlayGridPt)
      expect(created?.heightPt).toBeCloseTo(44 * overlayGridPt)
      expect(capture).toHaveBeenCalledTimes(2)
    } finally { capture.mockRestore() }
  } finally { dispose() }
})
