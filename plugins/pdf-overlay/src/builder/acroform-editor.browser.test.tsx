import type { FormSchema, PdfOverlayAcroBinding, PdfOverlayAcroFormEditorProps } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { OverlayAcroFormEditor } from './acroform-editor.js'

const fields: PdfOverlayAcroFormEditorProps['fields'] = [
  { name: 'ApplicantName', kind: 'text', readOnly: false, suggestedKey: 'applicant' },
  { name: 'Consent', kind: 'checkbox', readOnly: false, suggestedKey: 'consent' },
  { name: 'OwnerCode', kind: 'text', readOnly: true },
  { name: 'ActionButton', kind: 'unsupported', readOnly: false },
]
const schema: FormSchema = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  pages: [{ id: 'pg_01', children: ['nd_01', 'nd_02'] }],
  nodes: {
    nd_01: { id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'applicant',
      label: { en: 'Applicant name' }, layout: { span: 12 } },
    nd_02: { id: 'nd_02', kind: 'field', type: 'core-fields/checkbox', typeVersion: 1, props: {}, key: 'consent',
      label: { en: 'Consent accepted' }, layout: { span: 12 } },
  },
  variables: [], plugins: {},
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thanks' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

test('waits for confirmation, then allows a text binding, WFX or a conditional checkbox', async () => {
  const change = vi.fn<(name: string, binding: PdfOverlayAcroBinding | undefined) => void>()
  function FormFixture() {
    const [bindings, setBindings] = useState<ReadonlyMap<string, PdfOverlayAcroBinding>>(new Map())
    return <OverlayAcroFormEditor locale="en" schema={schema} fields={fields} bindings={bindings} onChange={(name, binding) => {
      const next = new Map(bindings)
      if (binding) next.set(name, binding)
      else next.delete(name)
      setBindings(next)
      change(name, binding)
    }} />
  }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<FormFixture />))
    await page.getByText('Fillable fields', { exact: true }).click()
    await expect.element(page.getByText('Read only', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Unsupported field type', { exact: true })).toBeVisible()
    expect(page.getByRole('combobox', { name: 'OwnerCode' }).elements()).toHaveLength(0)
    expect(change).not.toHaveBeenCalled()

    await page.getByRole('button', { name: 'Use suggestion ApplicantName' }).click()
    expect(change).toHaveBeenLastCalledWith('ApplicantName', { kind: 'field', key: 'applicant' })
    const applicant = page.getByRole('combobox', { name: 'ApplicantName', exact: true })
    await applicant.click()
    await page.getByRole('option', { name: 'Use WFX expression' }).click()
    expect(change).toHaveBeenLastCalledWith('ApplicantName', undefined)
    const expression = page.getByRole('textbox', { name: 'WFX expression' })
    await expression.fill('$form.title')
    expect(change).toHaveBeenLastCalledWith('ApplicantName', { kind: 'expr', expr: '$form.title' })
    await expression.fill('(')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Enter a valid WFX expression.')
    expect(change).toHaveBeenLastCalledWith('ApplicantName', undefined)

    await page.getByRole('button', { name: 'Use suggestion Consent' }).click()
    expect(change).toHaveBeenLastCalledWith('Consent', { kind: 'check', key: 'consent', equals: true, mark: 'check' })
    await page.getByRole('combobox', { name: 'Check when the field equals' }).click()
    await page.getByRole('option', { name: 'False' }).click()
    expect(change).toHaveBeenLastCalledWith('Consent', { kind: 'check', key: 'consent', equals: false, mark: 'check' })
  } finally { root.unmount(); host.remove() }
})
