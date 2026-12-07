/// <reference types="vite/client" />
import type { FormSchema, PdfElementInspectorProps, PdfLayoutElementEditor } from '@wrongform/plugin-sdk/client'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { PdfLayoutEditor } from './layout-editor.js'
import { startPdfLayout } from './starter.js'

const schema: FormSchema = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'en', locales: ['en', 'tr'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  pages: [], nodes: {}, variables: [], plugins: {},
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thanks' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}
const form = { title: 'Request', locale: 'en', schema }

function Note({ value, locale, onChange }: PdfElementInspectorProps) {
  return <label>Note ({locale})<input value={String(value.text)} onChange={event => onChange({ text: event.currentTarget.value })} /></label>
}

const elements: readonly PdfLayoutElementEditor[] = [{
  name: 'demo/note', label: { en: 'Note', tr: 'Belge notu' }, defaultProps: { text: 'Draft' }, inspector: Note,
  normalizeProps: value => typeof value.text === 'string' && value.text.trim() ? { text: value.text.trim() } : undefined,
}, {
  name: 'demo/manual', label: { en: 'Manual', tr: 'Sabit blok' }, defaultProps: { text: 'Fixed' },
}, {
  name: 'demo/failure', label: { en: 'Failed block' }, defaultProps: {},
  inspector() { throw new Error('Inspector fixture failure') },
}]

function Fixture({ save }: { readonly save: (definition: Record<string, unknown>) => void }) {
  const [definition, setDefinition] = useState<Record<string, unknown>>(() => startPdfLayout(form))
  return <PdfLayoutEditor {...form} definition={definition} contentLocale="tr" elements={elements} onChange={next => {
    setDefinition(next)
    save(next)
  }} />
}

test('adds translated extension blocks and saves only accepted properties in the document designer', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let result: Record<string, unknown> | undefined
  try {
    flushSync(() => root.render(<Fixture save={definition => { result = definition }} />))
    await page.getByRole('combobox', { name: 'Block type' }).click()
    await page.getByRole('option', { name: 'Belge notu' }).click()
    await page.getByRole('button', { name: 'Add block' }).click()
    const field = page.getByRole('textbox', { name: 'Note (tr)' })
    await expect.element(field).toHaveValue('Draft')
    await field.fill('  Filed  ')
    expect(result?.body).toContainEqual({ type: 'demo/note', props: { text: 'Filed' } })
    await field.fill(' ')
    await expect.element(page.getByRole('alert')).toHaveTextContent('Check the block settings.')
    expect(result?.body).toContainEqual({ type: 'demo/note', props: { text: 'Filed' } })
    await page.getByRole('combobox', { name: 'Block type' }).click()
    await page.getByRole('option', { name: 'Sabit blok' }).click()
    await page.getByRole('button', { name: 'Add block' }).click()
    await expect.element(page.getByText('This block editor is unavailable.')).toBeVisible()
    expect(result?.body).toContainEqual({ type: 'demo/manual', props: { text: 'Fixed' } })
    await page.getByRole('combobox', { name: 'Block type' }).click()
    await page.getByRole('option', { name: 'Failed block' }).click()
    await page.getByRole('button', { name: 'Add block' }).click()
    await expect.element(page.getByText('This block editor is unavailable.')).toBeVisible()
    await page.getByRole('button', { name: /^Heading/, pressed: false }).click()
    await expect.element(page.getByRole('textbox', { name: 'Content' })).toBeVisible()
  } finally { root.unmount(); host.remove() }
})
