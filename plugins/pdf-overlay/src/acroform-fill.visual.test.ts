/// <reference types="node" />
import { extractPdfVisualText, loadNotoVisualFont } from '@wrongform/testing/pdf-visual'
import { PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'
import { fillOverlayForm } from './acroform-fill.js'
import { createOverlayCanvas } from './canvas.js'
import { embedOverlayFont } from './fonts.js'
import { openOverlayPdf } from './source.js'

test.runIf(process.env.WRONGFORM_PDF_VISUAL === '1')('retains the filled Unicode field and selected option after flattening and copying the page', async () => {
  const pdf = await PDFDocument.create()
  const form = pdf.getForm()
  const page = pdf.addPage([595, 842])
  form.createTextField('applicant').addToPage(page, { x: 30, y: 720, width: 240, height: 24 })
  const organization = form.createDropdown('organization')
  organization.addOptions(['Kurum', 'Kisi'])
  organization.addToPage(page, { x: 30, y: 670, width: 240, height: 24 })
  const source = await openOverlayPdf(await pdf.save())
  const font = await embedOverlayFont(source.document, 'sans', { sans: await loadNotoVisualFont('sans') })
  fillOverlayForm(source.document, { applicant: { kind: 'field', key: 'title' }, organization: { kind: 'field', key: 'organization' } },
    binding => binding.kind === 'field' ? { kind: 'text', value: binding.key === 'title' ? 'Başvuru ölçüsü' : 'Kurum' } : undefined, font)
  const output = await createOverlayCanvas(source)
  expect(await extractPdfVisualText(await output.document.save())).toEqual([
    expect.stringMatching(/Başvuru ölçüsü[\s\S]*Kurum/u),
  ])
})
