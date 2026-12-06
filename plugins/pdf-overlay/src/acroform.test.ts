import { PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'
import { listOverlayFields, suggestOverlayField } from './acroform.js'

const candidate = (key: string, label?: string) => ({ key, ...(label && { label }) })
const field = (name: string) => ({ name, kind: 'text' as const, readOnly: false })

test('reads real AcroForm text, checkbox and dropdown metadata without changing field values', async () => {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage()
  const form = pdf.getForm()
  const name = form.createTextField('basvuru.Sahibi')
  name.setText('Ornek kayit')
  name.addToPage(page, { x: 30, y: 700 })
  const consent = form.createCheckBox('basvuru.Onay')
  consent.enableReadOnly()
  consent.addToPage(page, { x: 30, y: 620 })
  const kind = form.createDropdown('basvuru.Tur')
  kind.addOptions(['Kurum', 'Kisi'])
  kind.addToPage(page, { x: 30, y: 540 })
  const source = await PDFDocument.load(await pdf.save())
  expect(listOverlayFields(source)).toEqual([
    { name: 'basvuru.Sahibi', kind: 'text', readOnly: false }, { name: 'basvuru.Onay', kind: 'checkbox', readOnly: true },
    { name: 'basvuru.Tur', kind: 'choice', readOnly: false, options: ['Kurum', 'Kisi'] },
  ])
  expect(source.getForm().getTextField('basvuru.Sahibi').getText()).toBe(name.getText())
  expect(listOverlayFields(await PDFDocument.create())).toEqual([])
})

test('prefers exact keys and labels, then a close unique candidate', () => {
  const candidates = [candidate('basvuru_sahibi', 'Başvuru sahibi'), candidate('contact_email', 'E-posta'), candidate('district', 'İlçe')]
  expect(suggestOverlayField(field('applicant.Başvuru Sahibi'), candidates)).toBe('basvuru_sahibi')
  expect(suggestOverlayField(field('form.Eposta'), candidates)).toBe('contact_email')
  expect(suggestOverlayField(field('form.disrict'), candidates)).toBe('district')
})

test('withholds ambiguous, irrelevant and read-only proposals', () => {
  const candidates = [candidate('region_north', 'Bölge'), candidate('region_south', 'Bölge')]
  expect(suggestOverlayField(field('Bölge'), candidates)).toBeUndefined()
  expect(suggestOverlayField(field('applicant.age'), candidates)).toBeUndefined()
  expect(suggestOverlayField({ ...field('bölge'), readOnly: true }, candidates.slice(0, 1))).toBeUndefined()
})
