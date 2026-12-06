import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import { fillOverlayForm } from './acroform-fill.js'

async function exampleForm() {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage()
  const form = pdf.getForm()
  const name = form.createTextField('application.name')
  name.setText('Defaults')
  name.addToPage(page, { x: 30, y: 700 })
  const status = form.createDropdown('application.status')
  status.addOptions(['Pending', 'Accepted'])
  status.addToPage(page, { x: 30, y: 620 })
  const consent = form.createCheckBox('application.consent')
  consent.check()
  consent.addToPage(page, { x: 30, y: 550 })
  return { pdf, form, font: await pdf.embedFont(StandardFonts.Helvetica), name, status }
}

test('validates all mappings before changing earlier fields', async () => {
  const { pdf, font, name } = await exampleForm()
  expect(() => fillOverlayForm(pdf, {
    'application.name': { kind: 'field', key: 'name' }, 'missing.field': { kind: 'field', key: 'dept' },
  }, () => ({ kind: 'text', value: 'New' }), font)).toThrow('not found')
  expect(name.getText()).toBe('Defaults')
})

test('rejects unknown choices and readonly fields', async () => {
  const { pdf, font, name, status } = await exampleForm()
  expect(() => fillOverlayForm(pdf, { [status.getName()]: { kind: 'field', key: 'status' } },
    () => ({ kind: 'text', value: 'Unknown' }), font)).toThrow('not a valid choice')
  name.enableReadOnly()
  expect(() => fillOverlayForm(pdf, { [name.getName()]: { kind: 'field', key: 'name' } },
    () => ({ kind: 'text', value: 'New' }), font)).toThrow('read-only')
})

test('flattens real widget appearances without leaving interactive fields', async () => {
  const { pdf, form, font } = await exampleForm()
  fillOverlayForm(pdf, {
    'application.name': { kind: 'field', key: 'name' }, 'application.status': { kind: 'field', key: 'status' },
    'application.consent': { kind: 'check', key: 'consent', equals: true, mark: 'check' },
  }, binding => binding.kind === 'field' ? { kind: 'text', value: binding.key === 'name' ? 'Form preview' : 'Accepted' } : undefined, font)
  expect(form.getFields()).toEqual([])
  const reloaded = await PDFDocument.load(await pdf.save())
  expect(reloaded.getForm().getFields()).toEqual([])
  expect(reloaded.getPage(0).node.Contents()).toBeDefined()
})
