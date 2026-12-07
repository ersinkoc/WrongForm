import type { FieldNode, FormSchema, Op } from '@wrongform/builder-core'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { FormSettings } from './form-settings.js'
import { notificationSettingsOperations } from './notification-settings.js'

const email: FieldNode = {
  id: 'nd_01', kind: 'field', type: 'core-fields/email', typeVersion: 1, key: 'contact_email',
  label: { en: 'Contact email' }, props: {}, layout: { span: 12 },
}
const original: FormSchema = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 },
    statuses: [{ key: 'new', label: { en: 'New' }, color: 'blue', final: false }], analytics: { enabled: false },
  },
  pages: [{ id: 'pg_01', children: [email.id] }], nodes: { [email.id]: email }, variables: [],
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 },
    showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' },
    showPdfDownload: false, showEditLink: false } },
  plugins: {},
}

function mount(schema = original) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const save = vi.fn<(operations: readonly Op[], label: string) => void>()
  const loadDirectory = async () => ({ members: [{ value: 'usr_01', label: 'Priya Patel' }], roles: [{ value: 'reviewer', label: 'Reviewers' }] })
  const render = (next: FormSchema) => flushSync(() => root.render(<FormSettings schema={next} latestSchema={() => next} scope={undefined} checkPrintLabel={() => true}
    locale="en" label={node => node.label?.en ?? ('key' in node ? node.key : '')}
    t={(key, parameters) => parameters?.recipient ? `${key} ${parameters.recipient}` : key} save={save} loadDirectory={loadDirectory} />))
  render(schema)
  return { save, render, dispose() { root.unmount(); host.remove() } }
}

test('starts with delivery off and saves receipt routing and deduplicated team recipients', async () => {
  const view = mount()
  try {
    const trigger = page.getByRole('button', { name: 'builder.formSettings' })
    await trigger.click()
    await page.getByRole('tab', { name: 'builder.notifications' }).click()
    const receipt = page.getByRole('switch', { name: 'builder.notificationReceiptSwitch' })
    const save = page.getByRole('button', { name: 'builder.notificationSave' })
    await expect.element(receipt).not.toBeChecked()
    await expect.element(save).toBeDisabled()
    await receipt.click()
    const pdf = page.getByRole('checkbox', { name: 'builder.notificationReceiptPdf' })
    await expect.element(pdf).not.toBeChecked()
    await expect.element(pdf).toHaveAccessibleDescription('builder.notificationReceiptPdfPrivacy')
    await pdf.click()
    await page.getByRole('combobox', { name: 'builder.notificationEmailSource' }).click()
    await page.getByRole('option', { name: 'Contact email' }).click()
    await page.getByRole('checkbox', { name: 'builder.notificationReceiptAnswers' }).click()
    const address = page.getByRole('textbox', { name: 'builder.notificationAddress' })
    await address.fill('invalid')
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('alert')).toHaveTextContent('builder.notificationAddressInvalid')
    await address.fill('team@example.test')
    await userEvent.keyboard('{Enter}')
    await address.fill('TEAM@example.test')
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('alert')).toHaveTextContent('builder.notificationAddressDuplicate')
    await address.clear()
    const directory = page.getByRole('combobox', { name: 'builder.notificationDirectory' })
    await directory.fill('Review')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await directory.fill('Priya')
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await page.getByRole('checkbox', { name: 'builder.notificationTeamAnswers' }).click()
    await save.click()
    expect(view.save).toHaveBeenCalledExactlyOnceWith([{ kind: 'form.set', path: ['settings', 'notifications'], value: {
      respondentReceipt: { enabled: true, emailKey: 'contact_email', includeAnswers: true, includePdf: true },
      team: { recipients: [{ email: 'team@example.test' }, { roleKey: 'reviewer' }, { userId: 'usr_01' }], includeAnswers: true },
    } }], 'builder.notifications')
    await expect.element(trigger).toHaveFocus()
  } finally { view.dispose() }
})

test('reloads a concurrent change and preserves the existing PDF and unavailable recipient settings', async () => {
  const receipt = { enabled: true, includeAnswers: false, includePdf: true }
  const team = { recipients: [{ userId: 'usr_missing' }, { email: 'old@example.test' }], includeAnswers: false }
  const initial = { respondentReceipt: receipt, team }
  const next = { ...initial, respondentReceipt: { ...receipt, includeAnswers: true } }
  const schema = { ...original, settings: { ...original.settings, notifications: initial } }
  const updated = { ...schema, settings: { ...schema.settings, notifications: next } }
  const view = mount(schema)
  try {
    await page.getByRole('button', { name: 'builder.formSettings' }).click()
    await page.getByRole('tab', { name: 'builder.notifications' }).click()
    view.render(updated)
    await expect.element(page.getByRole('alert')).toHaveTextContent('builder.notificationChanged')
    await page.getByRole('button', { name: 'builder.responseReload' }).click()
    await expect.element(page.getByRole('checkbox', { name: 'builder.notificationReceiptAnswers' })).toBeChecked()
    await page.getByRole('button', { name: 'builder.notificationRemove old@example.test' }).click()
    await page.getByRole('button', { name: 'builder.notificationSave' }).click()
    const amended = { ...next, team: { ...team, recipients: [{ userId: 'usr_missing' }] } }
    expect(view.save).toHaveBeenCalledExactlyOnceWith([
      { kind: 'form.set', path: ['settings', 'notifications'], value: amended },
    ], 'builder.notifications')
    expect(notificationSettingsOperations(updated, initial, amended)).toBeUndefined()
    expect(notificationSettingsOperations(updated, next, amended)).toEqual([
      { kind: 'form.set', path: ['settings', 'notifications'], value: amended },
    ])
    const missingEmail = { ...amended, respondentReceipt: { ...receipt, emailKey: 'deleted_email' } }
    expect(notificationSettingsOperations(updated, next, missingEmail)).toBeUndefined()
  } finally { view.dispose() }
})

test('turns off the PDF attachment while the receipt remains on', async () => {
  const prior = { respondentReceipt: { enabled: true, includeAnswers: true, includePdf: true } }
  const view = mount({ ...original, settings: { ...original.settings, notifications: prior } })
  try {
    await page.getByRole('button', { name: 'builder.formSettings' }).click()
    await page.getByRole('tab', { name: 'builder.notifications' }).click()
    const pdf = page.getByRole('checkbox', { name: 'builder.notificationReceiptPdf' })
    await expect.element(pdf).toBeChecked()
    await pdf.click()
    await page.getByRole('button', { name: 'builder.notificationSave' }).click()
    expect(view.save).toHaveBeenCalledExactlyOnceWith([{ kind: 'form.set', path: ['settings', 'notifications'], value: {
      respondentReceipt: { ...prior.respondentReceipt, includePdf: false },
    } }], 'builder.notifications')
  } finally { view.dispose() }
})
