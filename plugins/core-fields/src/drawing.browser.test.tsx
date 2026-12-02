import type { FileRef } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { DrawingControl } from './drawing-control.js'
import { drawingField } from './types/drawing.js'

function Sample({ picture, onUpload }: { readonly picture: Blob; readonly onUpload: (file: File) => void }) {
  const [value, setValue] = useState<FileRef | null>(null)
  const [drawing, setDrawing] = useState<File>()
  const props = drawingField.propsSchema.parse({ width: 800, height: 400,
    background: { fileId: 'reference', name: 'background.png', size: picture.size, mime: 'image/png' } })
  return <main>
    <label htmlFor="drawing" id="drawing-label">Sketch</label>
    <DrawingControl props={props} value={value} state={{ visible: true, enabled: true, readonly: false, required: false, value, issues: [] }}
      mode="fill" locale="en" t={key => key} onChange={setValue} onBlur={() => {}}
      ids={{ input: 'drawing', label: 'drawing-label', description: 'drawing-help', error: 'drawing-error' }}
      uploads={{ async upload(file) {
        setDrawing(file)
        onUpload(file)
        return { fileId: 'saved', name: file.name, size: file.size, mime: file.type }
      }, localPreview: id => id === 'reference' ? picture : drawing }} dataSource={async () => []}
      node={{ id: 'nd_01', kind: 'field', type: 'core-fields/drawing', typeVersion: 1, props, layout: { span: 12 }, key: 'drawing' }} />
  </main>
}

test('composites an accessible local background and keyboard ink in the configured pixel dimensions', async () => {
  const source = document.createElement('canvas')
  source.width = 60
  source.height = 30
  const context = source.getContext('2d') ?? expect.unreachable('Expected canvas fixture rendering')
  context.fillStyle = '#ffaa00'
  context.fillRect(0, 0, 60, 30)
  const picture = await new Promise<Blob | null>(resolve => source.toBlob(resolve, 'image/png')) ?? expect.unreachable()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  let response: File | undefined
  try {
    flushSync(() => root.render(<Sample picture={picture} onUpload={file => { response = file }} />))
    await page.getByRole('button', { name: 'form.addDrawing', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'form.addDrawing', exact: true })
    await expect.poll(() => document.querySelector('canvas[data-preview-width="60"]')?.getAttribute('height')).toBe('400')
    const pad = dialog.getByRole('img', { name: 'form.drawingCanvas', exact: true })
    pad.element().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    pad.element().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    pad.element().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    await dialog.getByRole('button', { name: 'form.saveDrawing', exact: true }).click()
    await expect.element(page.getByRole('img', { name: 'form.drawingPreview', exact: true })).toBeVisible()
    const encoded = response ?? expect.unreachable('Expected a local capture')
    expect(encoded.type).toBe('image/png')
    const bitmap = await createImageBitmap(encoded)
    try {
      expect([bitmap.width, bitmap.height]).toEqual([800, 400])
      source.width = bitmap.width
      source.height = bitmap.height
      context.drawImage(bitmap, 0, 0)
      expect(Array.from(context.getImageData(0, 0, 1, 1).data)).toEqual([255, 170, 0, 255])
      expect(Array.from(context.getImageData(402, 200, 1, 1).data)).toEqual([23, 34, 58, 255])
    } finally { bitmap.close() }
  } finally { root.unmount(); host.remove() }
})
