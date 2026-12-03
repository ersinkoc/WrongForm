import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, InboxActionDescriptor, SubmissionListItem } from '@wrongform/sdk'
import { Button } from '@wrongform/ui'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { SubmissionDrawer } from './detail.js'

const formId = 'frm_' + '1'.repeat(26)
const versionId = 'fv_' + '1'.repeat(26)
const id = 'sub_' + '1'.repeat(26)
const at = '2026-03-16T12:15:00Z'
const meta = { locale: 'en', country: null, device: null, source: 'web' }
const record = { id, formId, versionId, version: 1, number: 2, status: 'new', createdAt: at, updatedAt: at,
  assigneeId: null, tags: [], respondentEmail: null }
const item: SubmissionListItem = { ...record, meta, cells: {}, truncatedColumns: [] }
const profile: AccountProfile = {
  user: { id: 'reader', email: 'reader@example.test', name: 'Reader', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['submissions:read'], workspaces: {} },
}
const pageId = `pg_${'1'.repeat(26)}`
const nodeId = `nd_${'1'.repeat(26)}`
const snapshot = {
  schemaVersion: 1,
  settings: {
    defaultLocale: 'en', locales: ['en'], mode: 'single',
    saveAndResume: { enabled: false, emailLink: false, ttlDays: 30 }, limits: { onePer: 'none' },
    antiAbuse: { pow: 'off', honeypot: true, minFillSeconds: 0 }, statuses: [], analytics: { enabled: false },
  },
  pages: [{ id: pageId, children: [nodeId] }],
  nodes: { [nodeId]: { id: nodeId, kind: 'field', type: 'core-fields/text', key: 'title', label: { en: 'Original request' },
    typeVersion: 1, props: {}, layout: { span: 12 } } },
  variables: [],
  print: { paper: 'A4', orientation: 'portrait', marginsMm: { top: 15, right: 15, bottom: 15, left: 15 }, showEmpty: false, showQr: false },
  submit: { confirmation: { kind: 'message', title: { en: 'Thank you' }, body: { en: '' }, showPdfDownload: false, showEditLink: false } },
  plugins: {},
}

function TestInbox({ actions = [] }: { readonly actions?: readonly InboxActionDescriptor[] }) {
  const [selected, setSelected] = useState<SubmissionListItem>()
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <Button ref={trigger} onClick={() => setSelected(item)}>Open response</Button>
    <SubmissionDrawer item={selected} pluginActions={actions} onClose={() => setSelected(undefined)} onRestoreFocus={() => trigger.current?.focus()} />
  </>
}

test('reads stored values, files and history and restores keyboard focus after closing', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
    ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
    publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} },
    files: [{ fileId: 'fil_' + '1'.repeat(26), name: 'Invoice.pdf', mime: 'application/pdf', status: 'rejected', size: 4000 }],
    events: [{ id: 'evt_' + '1'.repeat(26), type: 'created', actor: { type: 'respondent' }, data: {}, createdAt: at }],
  }))
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox />
    </TenantScope></I18nProvider>))
    const trigger = page.getByRole('button', { name: 'Open response' })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Response 2' })
    await expect.element(dialog.getByText('Original request', { exact: true })).toBeVisible()
    await expect.element(dialog.getByText('Replace team laptop', { exact: true })).toBeVisible()
    await dialog.getByRole('tab', { name: 'Files' }).click()
    await expect.element(dialog.getByText('Invoice.pdf')).toBeVisible()
    await expect.element(dialog.getByText('File rejected')).toBeVisible()
    await dialog.getByRole('tab', { name: 'History' }).click()
    await expect.element(dialog.getByText('Response received')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(trigger).toHaveFocus()
    expect(fetch.mock.calls[0]?.[0]).toBe('/api/v1/submissions/' + id)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('runs a single-response plugin action inside the drawer and reloads the detail', async () => {
  const action: InboxActionDescriptor = { pluginId: 'review-tool', name: 'inspect', label: { en: 'Inspect response' },
    icon: 'check', scope: 'single', paramsSchema: { type: 'array', items: { type: 'string' } } }
  const reads = vi.fn()
  const fetch = vi.fn<typeof globalThis.fetch>(async (_input, options) => {
    if (options?.method === 'POST') return Response.json({ message: { en: 'Inspection completed' } })
    reads()
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [], events: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox actions={[action]} />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const drawer = page.getByRole('dialog', { name: 'Response 2', exact: true })
    const menu = drawer.getByRole('button', { name: 'Plugin actions', exact: true })
    await menu.click()
    await page.getByRole('menuitem', { name: 'Inspect response' }).click()
    const dialog = page.getByRole('dialog', { name: 'Inspect response', exact: true })
    const input = dialog.getByRole('textbox', { name: 'Parameters (JSON)' })
    await input.fill('[')
    await dialog.getByRole('button', { name: 'Run action' }).click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Enter valid JSON.')
    await input.fill('["subject"]')
    await dialog.getByRole('button', { name: 'Run action' }).click()
    await expect.element(drawer.getByText('Inspection completed', { exact: true })).toBeVisible()
    await expect.element(menu).toHaveFocus()
    await expect.poll(() => reads.mock.calls.length).toBe(2)
    expect(fetch.mock.calls.find(([, options]) => options?.method === 'POST')).toEqual([
      `/api/v1/forms/${formId}/inbox-actions/review-tool/inspect`,
      expect.objectContaining({ body: JSON.stringify({ ids: [id], mode: 'single', params: ['subject'] }) }),
    ])
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('opens the notification summary and refreshes team delivery statuses', async () => {
  const notices = vi.fn()
  const fetch = vi.fn<typeof globalThis.fetch>(async path => {
    if (String(path).endsWith('/notifications')) {
      notices()
      return Response.json({ receipt: 'sent', team: [{ status: notices.mock.calls.length === 1 ? 'retry_wait' : 'sent', count: 2 }] })
    }
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null, files: [], events: [],
      publication: { id: versionId, version: 1, pluginLock: {}, schema: {
        ...snapshot, settings: { ...snapshot.settings, notifications: {
          respondentReceipt: { enabled: true, includeAnswers: false, includePdf: false },
          team: { recipients: [{ email: 'team@example.test' }], includeAnswers: false },
        } },
      } },
    })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const drawer = page.getByRole('dialog', { name: 'Response 2', exact: true })
    await drawer.getByRole('tab', { name: 'Notifications', exact: true }).click()
    const team = drawer.getByRole('list', { name: 'Team emails', exact: true })
    await expect.element(team.getByText('Retry scheduled', { exact: true })).toBeVisible()
    await drawer.getByRole('button', { name: 'Refresh delivery status', exact: true }).click()
    await expect.element(team.getByText('Sent', { exact: true })).toBeVisible()
    expect(notices).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[1]?.[0]).toBe('/api/v1/submissions/' + id + '/notifications')
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
