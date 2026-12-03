import type { FormSchema, Op } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { RespondentSettings, respondentSettingsOperations } from './respondent-settings.js'

const schema: FormSchema = {
  schemaVersion: 1, nodes: {}, variables: [], plugins: {},
  pages: [{ id: 'pg_01', children: [] }],
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Done' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
}

test('normalizes the embedded origins in a draft and rejects full page URLs', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let operations: readonly Op[] | undefined
  flushSync(() => root.render(<RespondentSettings schema={schema} label={() => ''} t={key => key} save={(previous, next) => {
    operations = respondentSettingsOperations(schema, previous, next)
    return operations !== undefined
  }} />))
  try {
    await page.getByRole('button', { name: 'builder.responseSettings' }).click()
    const origins = page.getByRole('textbox', { name: 'builder.embedOrigins' })
    const save = page.getByRole('button', { name: 'builder.responseSave' })
    await origins.fill('https://www.example.org/page')
    await expect.element(save).toBeDisabled()
    await expect.element(page.getByText('builder.embedOrigins.invalid')).toBeInTheDocument()
    await origins.fill('https://BÜRO.example.org/\nhttps://xn--bro-hoa.example.org\nhttp://127.0.0.1:4189')
    await save.click()
    expect(operations).toEqual([{ kind: 'form.set', path: ['settings', 'embed'], value: {
      allowedOrigins: ['https://xn--bro-hoa.example.org', 'http://127.0.0.1:4189'],
    } }])
  } finally { root.unmount(); host.remove() }
})
