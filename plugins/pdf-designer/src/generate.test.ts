import type { FormSchema } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { prepareGeneratedTemplate } from './generate.js'
import { designedTemplateSchema } from './model.js'

const form: FormSchema = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'tr', locales: ['tr'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  pages: [{ id: 'pg_1', children: ['nd_1', 'nd_2'] }], variables: [], plugins: {},
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { tr: 'Teşekkürler' }, body: { tr: '' }, showPdfDownload: false, showEditLink: false } },
  nodes: {
    nd_1: { id: 'nd_1', kind: 'field', type: 'fixture/text', typeVersion: 1, key: 'name', props: {}, layout: { span: 12 } },
    nd_2: { id: 'nd_2', kind: 'field', type: 'fixture/text', typeVersion: 1, key: 'secret', sensitive: true, props: {}, layout: { span: 12 } },
  } }
const outline = { title: 'Teslim tutanağı', paper: 'A5', orientation: 'landscape', sections: [
  { newPage: true, fields: ['unknown', 'secret'] }, { heading: 'Kimlik', fields: ['name', 'name'] },
  { heading: 'Notlar', newPage: true }, { note: 'Eksiksiz teslim edildi.' },
], signature: 'Teslim alan' }

test('converts an outline to valid blocks with only printable form fields', () => {
  const automated = prepareGeneratedTemplate({ title: 'Form', schema: form, locale: 'tr' })
  const template = designedTemplateSchema.parse(automated.toDefinition(outline))
  expect(template).toMatchObject({ paper: 'A5', orientation: 'landscape', body: [
    { type: 'heading', level: 1, content: { tr: 'Teslim tutanağı' } },
    { type: 'heading', level: 2, content: { tr: 'Kimlik' } },
    { type: 'fieldsGrid', keys: ['name'], columns: 2 },
    { type: 'pageBreak' }, { type: 'heading', level: 2, content: { tr: 'Notlar' } },
    { type: 'text', content: { tr: 'Eksiksiz teslim edildi.' } },
    { type: 'signatureBox', label: { tr: 'Teslim alan' } },
  ] })
  expect(automated.toDefinition({ ...outline, sections: [] }).body).toMatchObject([
    { type: 'heading' }, { type: 'fieldsGrid', keys: ['name'] }, { type: 'signatureBox' },
  ])
  for (const invalid of ['', ' ', '{{ contact }}']) expect(automated.schema.safeParse({ ...outline, title: invalid }).success).toBe(false)
})
