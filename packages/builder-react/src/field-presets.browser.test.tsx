import { newBuilderNode, parseBuilderField } from '@wrongform/builder-core'
import type { BuilderField, FormSchema } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { Tools } from './field-panels.js'

test('adds a ready-made question from the palette with one click', async () => {
  const radio = parseBuilderField({ id: 'core-fields/radio', kind: 'field', version: 1, category: 'choice',
    label: { en: 'Single choice', tr: 'Tek seçim' }, defaultProps: { columns: 1 } }) ?? expect.unreachable('Expected the choice field')
  const fields = [{ ...radio, presets: [{ name: 'gender', label: { en: 'Gender', tr: 'Cinsiyet' }, sensitive: true, props: { columns: 2 } }] }]
  const add = vi.fn<(field: BuilderField) => void>()
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  const schema: FormSchema = {
    schemaVersion: 1, nodes: {}, variables: [], plugins: {}, pages: [{ id: 'pg_01', children: [] }],
    settings: {
      defaultLocale: 'tr', locales: ['tr'], mode: 'single',
      saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
      antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
    },
    print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
    submit: { confirmation: { kind: 'message', title: { tr: 'Tamam' }, body: { tr: '' }, showPdfDownload: false, showEditLink: false } },
  }
  try {
    flushSync(() => root.render(<Tools fields={fields} locale="tr" schema={schema} page={schema.pages[0]} selected={new Set()} label={() => ''}
      add={add} pick={() => {}} edit outline={false} onOutline={() => {}} t={(key, params) => params?.field ? `${key} ${String(params.field)}` : key} />))
    await page.getByRole('searchbox').fill('cinsiyet')
    await expect.element(page.getByRole('button', { name: 'builder.addField Tek seçim', exact: true })).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'builder.addField Cinsiyet', exact: true }).click()
    expect(add).toHaveBeenCalledTimes(1)
    expect(newBuilderNode(add.mock.calls[0]![0], 'tr')).toMatchObject({ label: { tr: 'Cinsiyet' }, sensitive: true, props: { columns: 2 } })
  } finally { root.unmount(); container.remove() }
})
