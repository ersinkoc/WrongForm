import { degrees, PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'
import type { OverlayTemplate } from './model.js'
import { validateOverlaySource } from './source-validation.js'

const template: OverlayTemplate = {
  baseFileId: 'fil_01J3PQ4ZVY9QWSG5JDT9HGTAB0',
  pages: [{ index: 0, widthPt: 370, heightPt: 240 }],
  placements: [],
  font: { family: 'sans', sizePt: 12, color: '#000000' },
}

async function makeSource() {
  const document = await PDFDocument.create()
  const page = document.addPage([300, 450])
  page.setCropBox(30, 40, 240, 370)
  page.setRotation(degrees(90))
  const form = document.getForm()
  form.createTextField('application.name')
  form.createCheckBox('confirmed')
  form.createTextField('locked').enableReadOnly()
  return document.save()
}

test('matches the visible rotated page and compatible writable PDF fields without changing the source', async () => {
  const source = await makeSource()
  const original = source.slice()
  const signal = new AbortController().signal
  await expect(validateOverlaySource({ ...template, acroForm: { mapping: {
    'application.name': { kind: 'field', key: 'name' },
    confirmed: { kind: 'check', key: 'approve', equals: true, mark: 'check' },
  } } }, source, signal)).resolves.toBe(true)
  expect(source).toEqual(original)
})

test('rejects original page sizes, missing fields, incompatible bindings and read-only fields', async () => {
  const source = await makeSource()
  const signal = new AbortController().signal
  await expect(validateOverlaySource({ ...template, pages: [{ index: 0, widthPt: 300, heightPt: 450 }] },
    source, signal)).resolves.toBe(false)
  for (const field of ['absent', 'confirmed', 'locked']) {
    await expect(validateOverlaySource({ ...template, acroForm: { mapping: { [field]: { kind: 'field', key: 'name' } } } },
      source, signal)).resolves.toBe(false)
  }
  await expect(validateOverlaySource(template, source, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})
