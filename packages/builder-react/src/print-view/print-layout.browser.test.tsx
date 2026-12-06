import { apply } from '@wrongform/builder-core'
import type { FormSchema, NodeId, Op } from '@wrongform/builder-core'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { PrintLayout } from './print-layout.js'
import type { LoadPrintTemplates } from './print-template.js'

const fixture: FormSchema = {
  schemaVersion: 1, nodes: {}, variables: [], plugins: {},
  pages: [{ id: 'pg_01', children: [] }],
  settings: {
    defaultLocale: 'en', locales: ['en', 'tr'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
    header: { en: 'Account record' }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

function mount(canEdit: boolean, options: {
  readonly schema?: FormSchema
  readonly loadTemplates?: LoadPrintTemplates
  readonly locate?: (id: NodeId) => void
} = {}) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const operations: Op[] = []
  function Page() {
    const [schema, setSchema] = useState(options.schema ?? fixture)
    return <PrintLayout title="Application form" schema={schema} interfaceLocale="en" canEdit={canEdit} t={key => key}
      {...(options.loadTemplates && { loadTemplates: options.loadTemplates })}
      {...(options.locate && { locate: options.locate })} save={updates => {
      operations.push(...updates)
      setSchema(current => updates.reduce((draft, op) => {
        const result = apply(draft, op)
        if (!result.success) throw new Error('Rejected test print operation')
        return result.data.schema
      }, current))
    }} />
  }
  flushSync(() => root.render(<Page />))
  return { operations, close() { root.unmount(); host.remove() } }
}

test('updates the paper guide immediately and saves only the edited settings and language', async () => {
  const view = mount(true)
  try {
    const guide = page.getByRole('region', { name: 'builder.printLayoutGuide' })
    const paper = page.getByRole('combobox', { name: 'builder.printPaper' })
    await paper.click()
    await page.getByRole('option', { name: 'A5' }).click()
    await expect.element(guide.getByText('A5 · 148 × 210 mm')).toBeVisible()
    const orientation = page.getByRole('combobox', { name: 'builder.printOrientation' })
    await orientation.click()
    await page.getByRole('option', { name: 'builder.printLandscape' }).click()
    await expect.element(guide.getByText('A5 · 210 × 148 mm')).toBeVisible()
    const margin = page.getByRole('spinbutton', { name: 'builder.printMarginTop' })
    await margin.fill('22')
    await expect.element(guide.getByRole('article')).toHaveAttribute('data-print-top', '22')
    expect(view.operations).toHaveLength(2)
    await userEvent.tab()
    await expect.element(guide.getByRole('article')).toHaveAttribute('data-print-top', '22')
    await page.getByRole('switch', { name: 'builder.printShowQr' }).click()
    await expect.element(guide.getByText('builder.printQrArea')).toBeVisible()
    await page.getByRole('combobox', { name: 'builder.printLanguage' }).click()
    await page.getByRole('option', { name: 'Türkçe' }).click()
    const header = page.getByRole('textbox', { name: 'builder.printHeader' })
    await header.fill('Başvuru kaydı')
    await expect.element(guide.getByText('Başvuru kaydı')).toBeVisible()
    await userEvent.tab()
    expect(view.operations).toEqual([
      { kind: 'form.set', path: ['print', 'paper'], value: 'A5' },
      { kind: 'form.set', path: ['print', 'orientation'], value: 'landscape' },
      { kind: 'form.set', path: ['print', 'marginsMm', 'top'], value: 22 },
      { kind: 'form.set', path: ['print', 'showQr'], value: true },
      { kind: 'form.set', path: ['print', 'header', 'tr'], value: 'Başvuru kaydı' },
    ])
    await page.getByRole('combobox', { name: 'builder.printLanguage' }).click()
    await page.getByRole('option', { name: 'English' }).click()
    await expect.element(header).toHaveValue('Account record')
  } finally { view.close() }
})

test('shows settings and the guide in a read-only editor', async () => {
  const view = mount(false)
  try {
    await expect.element(page.getByRole('region', { name: 'builder.printLayoutGuide' }).getByText('A4 · 210 × 297 mm')).toBeVisible()
    await expect.element(page.getByRole('combobox', { name: 'builder.printPaper' })).toBeDisabled()
    await expect.element(page.getByRole('switch', { name: 'builder.printShowQr' })).toBeDisabled()
    await expect.element(page.getByRole('textbox', { name: 'builder.printHeader' })).toHaveAttribute('readonly')
    expect(view.operations).toEqual([])
  } finally { view.close() }
})

test('selects and resets a document template and locates flagged fields in form order', async () => {
  const template = 'dt_' + '1'.repeat(26)
  const located: NodeId[] = []
  const fixtures: FormSchema = { ...fixture,
    pages: [{ id: 'pg_01', children: ['nd_02', 'nd_01'] }],
    nodes: {
      nd_01: { id: 'nd_01', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'name',
        label: { en: 'Name' }, layout: { span: 12 }, print: { keepTogether: true } },
      nd_02: { id: 'nd_02', kind: 'field', type: 'core-fields/text', typeVersion: 1, props: {}, key: 'notes',
        label: { en: 'Internal notes' }, layout: { span: 12 }, print: { hidden: true, label: { en: 'Private notes' } } },
    },
  }
  const view = mount(true, { schema: fixtures, locate: id => located.push(id),
    loadTemplates: async () => [{ id: template, name: 'Shared layout' }] })
  try {
    const picker = page.getByRole('combobox', { name: 'builder.printDefaultTemplate' })
    await picker.click()
    await page.getByRole('option', { name: 'Shared layout' }).click()
    await expect.element(picker).toHaveTextContent('Shared layout')
    await expect.poll(() => page.getByRole('combobox', { name: 'builder.printAutomaticFormat' }).elements().length).toBe(0)
    await picker.click()
    await page.getByRole('option', { name: 'builder.printAutomaticTemplate' }).click()
    expect(view.operations).toEqual([
      { kind: 'form.set', path: ['print', 'defaultTemplateId'], value: template },
      { kind: 'form.unset', path: ['print', 'defaultTemplateId'] },
    ])
    const flags = page.getByRole('region', { name: 'builder.printItemFlags' })
    await expect.element(flags.getByRole('listitem').first().getByRole('button', { name: 'Internal notes', exact: true })).toBeVisible()
    await expect.element(flags.getByText('builder.hideInPrint')).toBeVisible()
    await expect.element(flags.getByText('builder.printLabel')).toBeVisible()
    await flags.getByRole('button', { name: 'Name', exact: true }).click()
    expect(located).toEqual(['nd_01'])
  } finally { view.close() }
})

test('sets and clears the automatic archival policy through the draft command bus', async () => {
  const view = mount(true)
  try {
    const format = page.getByRole('combobox', { name: 'builder.printAutomaticFormat' })
    await expect.element(format).toHaveTextContent('builder.printOrganizationFormat')
    await format.click()
    await page.getByRole('option', { name: 'PDF/A-2b', exact: true }).click()
    await expect.element(format).toHaveTextContent('PDF/A-2b')
    await format.click()
    await page.getByRole('option', { name: 'builder.printStandardPdf' }).click()
    await expect.element(format).toHaveTextContent('builder.printStandardPdf')
    await format.click()
    await page.getByRole('option', { name: 'builder.printOrganizationFormat' }).click()
    await expect.element(format).toHaveTextContent('builder.printOrganizationFormat')
    expect(view.operations).toEqual([
      { kind: 'form.set', path: ['print', 'pdfa'], value: true },
      { kind: 'form.set', path: ['print', 'pdfa'], value: false },
      { kind: 'form.unset', path: ['print', 'pdfa'] },
    ])
  } finally { view.close() }
})


test('enables receipt PDF download only for the default confirmation message', async () => {
  const view = mount(true)
  const setting = page.getByRole('switch', { name: 'builder.printReceiptDownload' })
  try {
    await expect.element(setting).not.toBeChecked()
    await setting.click()
    await expect.element(setting).toBeChecked()
    expect(view.operations).toEqual([{ kind: 'form.set', path: ['submit', 'confirmation', 'showPdfDownload'], value: true }])
    await setting.click()
    await expect.element(setting).not.toBeChecked()
  } finally { view.close() }
  const readonly = mount(false)
  try { await expect.element(setting).toBeDisabled() } finally { readonly.close() }
  const redirect = mount(true, { schema: { ...fixture, submit: { confirmation: { kind: 'redirect', url: '"https://example.test/thanks"' } } } })
  try { expect(setting.elements()).toHaveLength(0) } finally { redirect.close() }
})
