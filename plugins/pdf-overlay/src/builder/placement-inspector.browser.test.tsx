import type { FormSchema, PdfOverlayBinding, PdfOverlayPlacementStyle } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { overlayGridPt } from './geometry.js'
import { OverlayPlacementInspector } from './placement-inspector.js'

const schema: FormSchema = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02', 'nd_03', 'nd_05'] }],
  nodes: {
    nd_01: { id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'name',
      label: { en: 'Applicant' }, layout: { span: 12 } },
    nd_02: { id: 'nd_02', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'secret', sensitive: true,
      label: { en: 'Sensitive field' }, layout: { span: 12 } },
    nd_03: { id: 'nd_03', kind: 'section', type: 'core-display/section', typeVersion: 1, props: {}, children: ['nd_04'],
      layout: { span: 12 }, print: { hidden: true } },
    nd_04: { id: 'nd_04', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'hidden',
      label: { en: 'Hidden field' }, layout: { span: 12 } },
    nd_05: { id: 'nd_05', kind: 'field', type: 'core-fields/signature', typeVersion: 1, props: {}, key: 'signature',
      label: { en: 'Signature' }, layout: { span: 12 } },
  },
  variables: [], plugins: {},
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thanks' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

async function select(label: string, value: string) {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: value, exact: true }).click()
}

test('binds only printable fields and handles field format, marks, images, WFX and QR', async () => {
  const change = vi.fn<(binding: PdfOverlayBinding | undefined) => void>()
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<OverlayPlacementInspector locale="en" schema={schema}
      rect={{ xPt: 0, yPt: 0, widthPt: 80, heightPt: 20 }} onChange={change} onStyleChange={() => {}} />))
    await select('Content type', 'Form field')
    await page.getByRole('combobox', { name: 'Field', exact: true }).click()
    expect(page.getByRole('option').elements().map(option => option.textContent)).toEqual(['Applicant', 'Signature'])
    await page.getByRole('option', { name: 'Applicant', exact: true }).click()
    await select('Format', 'Uppercase')
    expect(change).toHaveBeenLastCalledWith({ kind: 'field', key: 'name', format: 'upper' })

    await select('Content type', 'Conditional mark')
    await select('Field', 'Applicant')
    await select('When the field equals', 'Text')
    await page.getByRole('textbox', { name: 'Text to match', exact: true }).fill('Confirmed')
    await select('Mark', 'Cross')
    expect(change).toHaveBeenLastCalledWith({ kind: 'check', key: 'name', equals: 'Confirmed', mark: 'x' })

    await select('Content type', 'Image')
    await page.getByRole('combobox', { name: 'Field', exact: true }).click()
    expect(page.getByRole('option').elements().map(option => option.textContent)).toEqual(['Signature'])
    await page.getByRole('option', { name: 'Signature', exact: true }).click()
    expect(change).toHaveBeenLastCalledWith({ kind: 'image', key: 'signature' })

    await select('Content type', 'Expression')
    const expression = page.getByRole('textbox', { name: 'WFX expression', exact: true })
    await expression.fill('$form.title')
    expect(change).toHaveBeenLastCalledWith({ kind: 'expr', expr: '$form.title' })
    await expression.fill('(')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Enter a valid WFX expression.')
    expect(change).toHaveBeenLastCalledWith(undefined)

    await select('Content type', 'QR code')
    expect(change).toHaveBeenLastCalledWith({ kind: 'qr', content: 'verify' })
    await select('QR content', 'Expression')
    await expression.fill('"local reference"')
    expect(change).toHaveBeenLastCalledWith({ kind: 'qr', content: '"local reference"' })
  } finally { root.unmount(); host.remove() }
})

test('keeps the physical pitch in sync with box count and resize, and accepts a fixed millimeter spacing', async () => {
  const change = vi.fn<(style: PdfOverlayPlacementStyle) => void>()
  function TypographyFixture() {
    const [style, setStyle] = useState<PdfOverlayPlacementStyle>()
    const [widthMm, setWidth] = useState(55)
    return <>
      <OverlayPlacementInspector locale="en" schema={schema} binding={{ kind: 'field', key: 'name' }}
        rect={{ xPt: 0, yPt: 0, widthPt: widthMm * overlayGridPt, heightPt: 20 }} {...(style && { style })}
        onChange={() => {}} onStyleChange={next => { setStyle(next); change(next) }} />
      <button type="button" onClick={() => setWidth(66)}>Widen box</button>
    </>
  }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<TypographyFixture />))
    await select('Alignment', 'Center')
    await select('Text fit', 'Wrap')
    await page.getByRole('spinbutton', { name: 'Font size (pt)' }).fill('10.5')
    expect(change).toHaveBeenLastCalledWith({ align: 'center', fit: 'wrap', fontSizePt: 10.5 })
    await select('Character boxes', 'By count')
    await page.getByRole('spinbutton', { name: 'Box count' }).fill('11')
    expect(change).toHaveBeenLastCalledWith({ align: 'center', fit: 'wrap', fontSizePt: 10.5, boxes: { kind: 'count', count: 11 } })
    await expect.element(page.getByText('Box spacing 5 mm', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Widen box' }).click()
    await expect.element(page.getByText('Box spacing 6 mm', { exact: true })).toBeVisible()
    await select('Character boxes', 'By spacing')
    const spacing = page.getByRole('spinbutton', { name: 'Spacing (mm)' })
    await spacing.fill('4.5')
    const fixed = change.mock.lastCall?.[0]
    expect(fixed?.boxes?.kind).toBe('pitch')
    expect(fixed?.boxes?.kind === 'pitch' && fixed.boxes.pitchPt).toBeCloseTo(4.5 * overlayGridPt)
    await spacing.fill('99')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Choose a positive spacing within the box width.')
    expect(change.mock.lastCall?.[0]).toBe(fixed)
  } finally { root.unmount(); host.remove() }
})
