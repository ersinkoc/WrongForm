import type { FormSchema, Op } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FormSettings } from './form-settings.js'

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
  flushSync(() => root.render(<FormSettings schema={schema} latestSchema={() => schema} scope={undefined} checkPrintLabel={() => true}
    locale="en" label={() => ''} t={key => key} save={ops => { operations = ops }} />))
  try {
    await page.getByRole('button', { name: 'builder.formSettings' }).click()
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

test('sets and removes the response retention rule in the draft', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let operations: readonly Op[] | undefined
  function render(draft: FormSchema) {
    flushSync(() => root.render(<FormSettings schema={draft} latestSchema={() => draft} scope={undefined} checkPrintLabel={() => true}
      locale="en" label={() => ''} t={key => key} save={ops => { operations = ops }} />))
  }
  render(schema)
  try {
    const settings = page.getByRole('button', { name: 'builder.formSettings' })
    const action = page.getByRole('combobox', { name: 'builder.responseRetentionAction' })
    const save = page.getByRole('button', { name: 'builder.responseSave' })
    await settings.click()
    await expect.element(action).toHaveTextContent('builder.responseRetention.keep')
    await action.click()
    await page.getByRole('option', { name: 'builder.responseRetention.delete' }).click()
    await expect.element(page.getByText('builder.responseRetentionHelp.delete')).toBeVisible()
    await expect.element(save).toBeDisabled()
    const days = page.getByRole('spinbutton', { name: 'builder.responseRetentionDays' })
    await days.fill('0')
    await expect.element(save).toBeDisabled()
    await days.fill('90')
    await save.click()
    const retention = { action: 'delete', afterDays: 90 } as const
    expect(operations).toEqual([{ kind: 'form.set', path: ['settings', 'retention'], value: retention }])

    render({ ...schema, settings: { ...schema.settings, retention } })
    await settings.click()
    await expect.element(days).toHaveValue(90)
    await action.click()
    await page.getByRole('option', { name: 'builder.responseRetention.keep' }).click()
    await save.click()
    expect(operations).toEqual([{ kind: 'form.unset', path: ['settings', 'retention'] }])
  } finally { root.unmount(); host.remove() }
})

test('changes analytics for the next published version through form settings', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let operations: readonly Op[] | undefined
  flushSync(() => root.render(<FormSettings schema={schema} latestSchema={() => schema} scope={undefined} checkPrintLabel={() => true}
    locale="en" label={() => ''} t={key => key} save={ops => { operations = ops }} />))
  try {
    await page.getByRole('button', { name: 'builder.formSettings' }).click()
    const analytics = page.getByRole('switch', { name: 'builder.responseAnalytics' })
    await expect.element(analytics).not.toBeChecked()
    await analytics.click()
    await page.getByRole('button', { name: 'builder.responseSave' }).click()
    expect(operations).toEqual([{ kind: 'form.set', path: ['settings', 'analytics'], value: { enabled: true } }])
  } finally { root.unmount(); host.remove() }
})

test('sets and removes the time settings of the form', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let operations: readonly Op[] | undefined
  const render = (draft: FormSchema) => flushSync(() => root.render(<FormSettings schema={draft} latestSchema={() => draft} scope={undefined}
    checkPrintLabel={() => true} locale="en" label={() => ''} t={key => key} save={ops => { operations = ops }} />))
  render(schema)
  try {
    const settings = page.getByRole('button', { name: 'builder.formSettings' })
    const save = page.getByRole('button', { name: 'builder.responseSave' })
    const limit = page.getByRole('spinbutton', { name: 'builder.time.limit' })
    const action = page.getByRole('combobox', { name: 'builder.time.onTimeout' })
    const warnings = page.getByRole('textbox', { name: 'builder.time.warnAt' })
    await settings.click()
    await expect.element(action).not.toBeInTheDocument()
    await expect.element(warnings).toHaveValue('60, 30')
    await limit.fill('600')
    await action.click()
    await page.getByRole('option', { name: 'builder.time.onTimeout.block' }).click()
    await warnings.fill('soon')
    await expect.element(page.getByText('builder.time.warnAtInvalid')).toBeVisible()
    await expect.element(save).toBeDisabled()
    await warnings.fill('120, 10')
    await page.getByRole('switch', { name: 'builder.time.track' }).click()
    await save.click()
    const timing = { limitSeconds: 600, onTimeout: 'block', warnAt: [120, 10], trackQuestions: true } as const
    expect(operations).toEqual([{ kind: 'form.set', path: ['settings', 'timing'], value: timing }])
    render({ ...schema, settings: { ...schema.settings, timing: { ...timing, warnAt: [...timing.warnAt] } } })
    await settings.click()
    await limit.fill('')
    await warnings.fill('60, 30')
    await page.getByRole('switch', { name: 'builder.time.track' }).click()
    await save.click()
    expect(operations).toEqual([{ kind: 'form.unset', path: ['settings', 'timing'] }])
  } finally { root.unmount(); host.remove() }
})
