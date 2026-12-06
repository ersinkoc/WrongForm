import type { FormSchema, PdfOverlayBinding } from '@wrongform/plugin-sdk/client'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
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
    flushSync(() => root.render(<OverlayPlacementInspector locale="en" schema={schema} onChange={change} />))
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
