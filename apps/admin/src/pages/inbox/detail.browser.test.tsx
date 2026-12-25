import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, InboxActionDescriptor, SubmissionListItem, SubmissionsPage } from '@wrongform/sdk'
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

function TestInbox({ actions = [], statuses, onSaved, canComment = false, canReadDocuments = false, canRegenerateDocuments = false, onHidden }: { readonly actions?: readonly InboxActionDescriptor[];
  readonly statuses?: SubmissionsPage['form']['statuses']; readonly onSaved?: () => void; readonly canComment?: boolean; readonly canReadDocuments?: boolean; readonly canRegenerateDocuments?: boolean; readonly onHidden?: () => void }) {
  const [selected, setSelected] = useState<SubmissionListItem>()
  const trigger = useRef<HTMLButtonElement>(null)
  return <>
    <Button ref={trigger} onClick={() => setSelected(item)}>Open response</Button>
    <SubmissionDrawer item={selected} pluginActions={actions} canComment={canComment} canReadDocuments={canReadDocuments} canRegenerateDocuments={canRegenerateDocuments} {...(statuses && { editableStatuses: statuses })}
      {...(onHidden && { onHidden: () => { setSelected(undefined); onHidden() } })}
      {...(onSaved && { onActionApplied: onSaved })} onClose={() => setSelected(undefined)} onRestoreFocus={() => trigger.current?.focus()} />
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
    await expect.element(dialog.getByRole('button', { name: 'Hide response', exact: true })).not.toBeInTheDocument()
    await expect.element(dialog.getByRole('tab', { name: 'Documents' })).not.toBeInTheDocument()
    await expect.element(dialog.getByRole('tab', { name: 'Payment' })).not.toBeInTheDocument()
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

test('switches between the original order and the order that the respondent saw', async () => {
  const ids = Array.from({ length: 6 }, (_, index) => `nd_${String(index + 1).repeat(26)}`)
  const labels = ids.map((_, index) => `Question ${index + 1}`)
  const shuffled = { ...snapshot, pages: [{ id: pageId, children: ids, shuffle: true }],
    nodes: Object.fromEntries(ids.map((key, index) => [key, { ...snapshot.nodes[nodeId], id: key, key: `q${index}`, label: { en: labels[index] } }])) }
  const { shuffleForm } = await import('@wrongform/renderer')
  const seed = `rs_${'1'.repeat(26)}`
  const seen = shuffleForm(shuffled as unknown as Parameters<typeof shuffleForm>[0], seed).pages[0]?.children.map(key => labels[ids.indexOf(key)])
  expect(seen).not.toEqual(labels)
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({
    ...record, meta, values: Object.fromEntries(ids.map((_, index) => [`q${index}`, `Answer ${index + 1}`])), nextEventCursor: null, shuffleSeed: seed,
    publication: { id: versionId, version: 1, schema: shuffled, pluginLock: {} }, files: [], events: [],
  })))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const dialog = page.getByRole('dialog', { name: 'Response 2' })
    const order = () => dialog.element().textContent.match(/Question \d/gu)
    await expect.element(dialog.getByText('Question 1', { exact: true })).toBeVisible()
    expect(order()).toEqual(labels)
    const toggle = dialog.getByRole('switch', { name: 'Show in the order the respondent saw' })
    await toggle.click()
    await vi.waitFor(() => expect(order()).toEqual(seen))
    await toggle.click()
    await vi.waitFor(() => expect(order()).toEqual(labels))
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('shows the recorded payment and refund history when opening a paid response', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({
    ...record, meta, values: {}, events: [], files: [], nextEventCursor: null,
    publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} },
    payment: { amountMinor: 1200, currency: 'EUR', status: 'partially_refunded', refundedMinor: 500,
      refunds: [{ refundId: 'prf_' + '1'.repeat(26), amountMinor: 100, status: 'pending', createdAt: at },
        { refundId: 'prf_' + '2'.repeat(26), amountMinor: 500, status: 'succeeded', createdAt: at }] },
  }))
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox />
    </TenantScope></I18nProvider>))
    const dialog = page.getByRole('dialog', { name: 'Response 2' })
    for (const opening of [1, 2]) {
      await page.getByRole('button', { name: 'Open response' }).click()
      await dialog.getByRole('tab', { name: 'Payment' }).click()
      const panel = dialog.getByRole('tabpanel', { name: 'Payment' })
      await expect.element(panel.getByText('Partially refunded', { exact: true })).toBeVisible()
      await expect.element(panel.getByText(/EUR\s+12\.00/)).toBeVisible()
      await expect.element(panel.getByText('Pending with provider')).toBeVisible()
      await expect.element(panel.getByText('Completed', { exact: true })).toBeVisible()
      await expect.element(panel.getByRole('button', { name: 'Refund payment' })).not.toBeInTheDocument()
      await expect.element(panel.getByRole('button', { name: 'Check status' })).not.toBeInTheDocument()
      expect(fetch).toHaveBeenCalledTimes(opening)
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await expect.element(dialog).not.toBeInTheDocument()
    }
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('confirms exact partial and full refunds and rechecks pending state after reopening', async () => {
  const refundId = 'prf_' + '1'.repeat(26)
  const paymentPath = '/api/v1/submissions/' + id + '/payment/refunds'
  const manager = { ...profile, permissions: { ...profile.permissions, tenant: ['submissions:read', 'tenant:manage'] } }
  const submissions: { body: unknown; key: string | null }[] = []
  let refundStatus = ''
  let total = 0
  let checks = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === paymentPath) {
      expect(init?.method).toBe('POST')
      submissions.push({ body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get('idempotency-key') })
      if (submissions.length === 1) return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
      if (submissions.length === 2) {
        refundStatus = 'pending'
        return Response.json({ refundId, amountMinor: 425, status: refundStatus, currency: 'EUR' })
      }
      total = 1200
      return Response.json({ refundId: 'prf_' + '2'.repeat(26), amountMinor: 775, status: 'succeeded', currency: 'EUR' })
    }
    if (url === paymentPath + '/' + refundId + '/refresh') {
      expect(init?.method).toBe('POST')
      checks++
      total = 425
      refundStatus = 'succeeded'
      return Response.json({ refundId, amountMinor: 425, status: refundStatus, currency: 'EUR' })
    }
    return Response.json({
      ...record, meta, values: {}, events: [], files: [], nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} },
      payment: { amountMinor: 1200, currency: 'EUR', status: total === 1200 ? 'refunded' : total ? 'partially_refunded' : 'captured',
        refundedMinor: total, refunds: refundStatus ? [{ refundId, amountMinor: 425, status: refundStatus, createdAt: at }] : [] },
    })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={manager}>
      <TestInbox />
    </TenantScope></I18nProvider>))
    const open = page.getByRole('button', { name: 'Open response' })
    const drawer = page.getByRole('dialog', { name: 'Response 2' })
    const payment = drawer.getByRole('tabpanel', { name: 'Payment' })
    await open.click()
    await drawer.getByRole('tab', { name: 'Payment' }).click()
    await payment.getByRole('button', { name: 'Refund payment' }).click()
    const confirmation = page.getByRole('dialog', { name: 'Refund payment' })
    await confirmation.getByRole('combobox').click()
    await page.getByRole('option', { name: 'Partial refund' }).click()
    await confirmation.getByRole('textbox', { name: 'Refund amount (EUR)' }).fill('4.25')
    const partial = confirmation.getByRole('button', { name: /Refund EUR\s+4\.25/ })
    await partial.click()
    await expect.element(confirmation.getByRole('alert')).toBeVisible()
    await partial.click()
    await expect.element(payment.getByText('Pending with provider')).toBeVisible()
    expect(submissions[0]).toEqual({ body: { amountMinor: 425 }, key: expect.any(String) })
    expect(submissions[1]).toEqual(submissions[0])
    await drawer.getByRole('button', { name: 'Close', exact: true }).click()
    await open.click()
    await drawer.getByRole('tab', { name: 'Payment' }).click()
    await payment.getByRole('button', { name: 'Check status' }).click()
    await expect.element(payment.getByText('Partially refunded', { exact: true })).toBeVisible()
    expect(checks).toBe(1)
    expect(submissions).toHaveLength(2)
    await payment.getByRole('button', { name: 'Refund payment' }).click()
    await confirmation.getByRole('button', { name: /Refund EUR\s+7\.75/ }).click()
    await expect.element(payment.getByText('Refunded', { exact: true })).toBeVisible()
    expect(submissions[2]).toEqual({ body: { amountMinor: 775 }, key: expect.any(String) })
    expect(submissions[2]?.key).not.toBe(submissions[1]?.key)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('checks one reserved refund by reference and reloads the confirmed balance', async () => {
  const refundId = 'prf_' + '1'.repeat(26)
  const manager = { ...profile, permissions: { ...profile.permissions, tenant: ['submissions:read', 'tenant:manage'] } }
  const refundPath = '/api/v1/submissions/' + id + '/payment/refunds'
  let confirmed = false
  let checks = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (init?.method === 'POST') {
      expect(url).toBe(refundPath + '/' + refundId + '/refresh')
      if (++checks === 1) return Response.json({ code: 'conflict.refund_pending' }, { status: 409 })
      confirmed = true
      return Response.json({ refundId, amountMinor: 425, status: 'succeeded', currency: 'TRY' })
    }
    return Response.json({
      ...record, meta, values: {}, events: [], files: [], nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} },
      payment: { amountMinor: 1200, currency: 'TRY', status: confirmed ? 'partially_refunded' : 'captured',
        refundedMinor: confirmed ? 425 : 0, refunds: [{ refundId, amountMinor: 425, createdAt: at,
          status: confirmed ? 'succeeded' : 'reserved', ...(!confirmed && { canCheck: true }) }] },
    })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={manager}>
      <TestInbox />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const drawer = page.getByRole('dialog', { name: 'Response 2' })
    await drawer.getByRole('tab', { name: 'Payment' }).click()
    const panel = drawer.getByRole('tabpanel', { name: 'Payment' })
    await expect.element(panel.getByRole('button', { name: 'Refund payment' })).not.toBeInTheDocument()
    await panel.getByRole('button', { name: 'Check status' }).click()
    await expect.element(panel.getByRole('alert')).toBeVisible()
    await expect.element(panel.getByRole('button', { name: 'Refund payment' })).not.toBeInTheDocument()
    await panel.getByRole('button', { name: 'Check status' }).click()
    await expect.element(panel.getByText('Partially refunded', { exact: true })).toBeVisible()
    await expect.element(panel.getByRole('button', { name: 'Check status' })).not.toBeInTheDocument()
    expect(checks).toBe(2)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('previews stored PDF pages and streams a download from the selected organization', async () => {
  const documentId = 'doc_' + '1'.repeat(26)
  const resource = `/api/v1/documents/${documentId}`
  const url = `${resource}/content?tenant=tenant`
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAFUlEQVR4nGOUDJrMwMDAwMDAxAADABGeAQJHeJcBAAAAAElFTkSuQmCC'
  let previewRequests = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, config) => {
    if (input === url) {
      expect(config).toMatchObject({ method: 'HEAD', headers: { 'X-WF-Tenant': 'tenant' } })
      return new Response(null, { status: 200 })
    }
    if (input === `${resource}/preview`) {
      previewRequests += 1
      if (previewRequests === 1) return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
      return Response.json({ pages: [1, 2].map(page => ({ page, widthPt: 595, heightPt: 842, png })) })
    }
    if (input === `/api/v1/submissions/${id}/documents`) return Response.json({ nextCursor: null, items: [
      { id: documentId, submissionId: id, templateName: 'Application summary', templateVersion: 1, createdAt: at, revokedAt: null, downloadable: true },
      { id: 'doc_' + '2'.repeat(26), submissionId: id, templateName: 'Earlier copy', templateVersion: 1, createdAt: at, revokedAt: at, downloadable: false },
    ] })
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [], events: [] })
  })
  const clicked = vi.fn()
  const link = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicked(this.getAttribute('href')) })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    const reader = { ...profile, permissions: { tenant: ['submissions:read', 'documents:read'], workspaces: {} } }
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={reader}>
      <TestInbox canReadDocuments />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    await page.getByRole('tab', { name: 'Documents' }).click()
    await expect.element(page.getByText('Application summary')).toBeVisible()
    await expect.element(page.getByText('Revoked')).toBeVisible()
    expect(fetch).not.toHaveBeenCalledWith(url, expect.anything())
    expect(previewRequests).toBe(0)
    const trigger = page.getByRole('button', { name: 'Preview PDF' })
    await trigger.click()
    const preview = page.getByRole('dialog', { name: 'PDF preview' })
    await preview.getByRole('button', { name: 'Try again' }).click()
    await expect.element(preview.getByRole('img', { name: 'Page 1' })).toHaveAttribute('data-preview-width', '3')
    await preview.getByRole('button', { name: 'Next page' }).click()
    await expect.element(preview.getByRole('img', { name: 'Page 2' })).toBeVisible()
    await preview.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.element(trigger).toHaveFocus()
    expect(previewRequests).toBe(2)
    await page.getByRole('button', { name: 'Download PDF' }).click()
    await expect.poll(() => clicked.mock.calls).toEqual([[url]])
  } finally {
    root.unmount()
    host.remove()
    link.mockRestore()
    vi.unstubAllGlobals()
  }
})

test('explains a PDF signing identity failure and offers a new generation attempt', async () => {
  const documentId = 'doc_' + '1'.repeat(26)
  const collection = `/api/v1/submissions/${id}/documents`
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, options) => {
    if (input === collection && options?.method === 'POST') return Response.json({ id: documentId, status: 'queued' }, { status: 202 })
    if (input === `/api/v1/document-jobs/${documentId}`) {
      return Response.json({ id: documentId, status: 'failed', failureCode: 'signing_identity_unavailable' })
    }
    if (input === collection) return Response.json({ generationAvailable: true, nextCursor: null, items: [] })
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [], events: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    const reader = { ...profile, permissions: { tenant: ['submissions:read', 'documents:read', 'documents:generate'], workspaces: {} } }
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={reader}>
      <TestInbox canReadDocuments />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    await page.getByRole('tab', { name: 'Documents' }).click()
    const produce = page.getByRole('button', { name: 'Generate PDF' })
    await produce.click()
    await expect.element(page.getByText('The PDF signing certificate is unavailable. Ask an organization manager to check it, then try again.')).toBeVisible()
    await expect.element(produce).toBeEnabled()
    await produce.click()
    await expect.poll(() => fetch.mock.calls.filter(([input, options]) => input === collection && options?.method === 'POST')).toHaveLength(2)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('generates a PDF, waits for its job and refreshes the response document list', async () => {
  const documentId = 'doc_' + '1'.repeat(26)
  const collection = `/api/v1/submissions/${id}/documents`
  let finishJob!: () => void
  const jobCompletion = new Promise<void>(resolve => { finishJob = resolve })
  let ready = false
  let checks = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, options) => {
    if (input === `${collection}` && options?.method === 'POST') return Response.json({ id: documentId, status: 'queued' }, { status: 202 })
    if (input === `/api/v1/document-jobs/${documentId}`) {
      if (++checks === 1) return Response.json({ id: documentId, status: 'queued' })
      await jobCompletion
      ready = true
      return Response.json({ id: documentId, status: 'ready' })
    }
    if (input === collection) return Response.json({ generationAvailable: true, nextCursor: null, items: ready ? [
      { id: documentId, submissionId: id, templateName: 'Automatic PDF', templateVersion: 1, createdAt: at, revokedAt: null, downloadable: true },
    ] : [] })
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [], events: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    const reader = { ...profile, permissions: { tenant: ['submissions:read', 'documents:read', 'documents:generate'], workspaces: {} } }
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={reader}>
      <TestInbox canReadDocuments />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    await page.getByRole('tab', { name: 'Documents' }).click()
    const produce = page.getByRole('button', { name: 'Generate PDF' })
    await produce.click()
    await expect.element(page.getByText('Preparing your PDF…')).toBeVisible()
    await expect.element(produce).toBeDisabled()
    finishJob()
    await expect.element(page.getByText('Automatic PDF')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Download PDF' })).toBeVisible()
  } finally { finishJob(); root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('requires a reason to revoke a PDF and removes its download action', async () => {
  const documentId = 'doc_' + '1'.repeat(26)
  const collection = `/api/v1/submissions/${id}/documents`
  let revokedAt: string | null = null
  const postedReason = vi.fn()
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, options) => {
    if (input === `/api/v1/documents/${documentId}/revoke` && options?.method === 'POST') {
      postedReason(JSON.parse(String(options.body)))
      revokedAt = at
      return Response.json({ id: documentId, revokedAt })
    }
    if (input === collection) return Response.json({ nextCursor: null, revocationAvailable: true, items: [
      { id: documentId, submissionId: id, templateName: 'Automatic PDF', templateVersion: 1, createdAt: at, revokedAt, downloadable: !revokedAt },
    ] })
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [], events: [] })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    const manager = { ...profile, permissions: { tenant: ['submissions:read', 'documents:read', 'documents:manage'], workspaces: {} } }
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={manager}>
      <TestInbox canReadDocuments />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    await page.getByRole('tab', { name: 'Documents' }).click()
    await page.getByRole('button', { name: 'Revoke PDF' }).click()
    const confirmation = page.getByRole('alertdialog', { name: 'Revoke this PDF?' })
    const confirm = confirmation.getByRole('button', { name: 'Revoke PDF' })
    await expect.element(confirm).toBeDisabled()
    await confirmation.getByRole('radio', { name: 'Incorrect content' }).click()
    await confirm.click()
    await expect.element(page.getByText('Revoked', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument()
    expect(postedReason).toHaveBeenCalledExactlyOnceWith({ reason: 'incorrect' })
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('runs a single-response plugin action inside the drawer and reloads the detail', async () => {
  const action: InboxActionDescriptor = { pluginId: 'review-tool', name: 'inspect', label: { en: 'Inspect response' },
    icon: 'check', scope: 'single', paramsSchema: { type: 'array', items: { type: 'string' } } }
  const actionPath = `/api/v1/forms/${formId}/inbox-actions/review-tool/inspect`
  const detailPath = `/api/v1/submissions/${id}`
  let title = 'Replace team laptop'
  const fetch = vi.fn<typeof globalThis.fetch>(async (path, options) => {
    if (path === actionPath && options?.method === 'POST') {
      title = 'Laptop request inspected'
      return Response.json({ message: { en: 'Inspection completed' } })
    }
    if (path !== detailPath) return new Response(null, { status: 404 })
    return Response.json({ ...record, meta, values: { title }, nextEventCursor: null,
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
    await expect.element(drawer.getByText('Replace team laptop', { exact: true })).toBeVisible()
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
    await expect.element(drawer.getByText('Laptop request inspected', { exact: true })).toBeVisible()
    expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toEqual([[
      actionPath,
      expect.objectContaining({ body: JSON.stringify({ ids: [id], mode: 'single', params: ['subject'] }) }),
    ]])
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('opens the notification summary and refreshes team delivery statuses', async () => {
  const notificationsPath = `/api/v1/submissions/${id}/notifications`
  let notices = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async path => {
    if (path === notificationsPath) {
      notices++
      return Response.json({ receipt: 'sent', team: [{ status: notices === 1 ? 'retry_wait' : 'sent', count: 2 }] })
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
    expect(notices).toBe(2)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('edits a response’s settings from the drawer and reloads the current revision when stale', async () => {
  const statuses = [
    { key: 'new', label: { en: 'New' }, color: 'gray', final: false },
    { key: 'in_review', label: { en: 'In review' }, color: 'blue', final: false },
  ] as const
  const member = { id: 'usr_' + '1'.repeat(26), name: 'Ada Review' }
  const edits: { tag: string | null; body: unknown }[] = []
  const settled = vi.fn()
  let value: Record<string, unknown> = record
  const revision = () => '"' + String(edits.length).repeat(64) + '"'
  const fetch = vi.fn<typeof globalThis.fetch>(async (path, request) => {
    if (String(path).includes('/assignees')) return Response.json({ items: [member], nextCursor: null })
    if (request?.method === 'PATCH') {
      const body: unknown = JSON.parse(String(request.body))
      edits.push({ tag: new Headers(request.headers).get('if-match'), body })
      if (edits.length === 1) return Response.json({ code: 'conflict.stale' }, { status: 409 })
      value = { ...value, ...(typeof body === 'object' && body) }
      return Response.json({ id, status: value.status, tags: value.tags, assigneeId: value.assigneeId, updatedAt: at }, { headers: { ETag: revision() } })
    }
    return Response.json({ ...value, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [],
      events: edits.length === 2 ? [{ id: 'evt_' + '1'.repeat(26), type: 'status_changed', actor: { type: 'user' }, data: {}, createdAt: at }] : [],
    }, { headers: { ETag: revision() } })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox statuses={[...statuses]} onSaved={settled} />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const drawer = page.getByRole('dialog', { name: 'Response 2' })
    await drawer.getByRole('tab', { name: 'Response settings' }).click()
    async function fill() {
      await drawer.getByRole('combobox', { name: 'Status' }).click()
      await page.getByRole('option', { name: 'In review' }).click()
      await drawer.getByRole('combobox', { name: 'Assignee' }).click()
      await page.getByRole('option', { name: member.name }).click()
      const field = drawer.getByRole('textbox', { name: 'New tag' })
      await field.fill('Urgent')
      await userEvent.keyboard('{Enter}')
      await expect.element(drawer.getByRole('button', { name: 'Remove Urgent' })).toBeVisible()
    }
    await fill()
    await drawer.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(drawer.getByRole('alert')).toHaveTextContent('This response changed while you were editing.')
    await drawer.getByRole('button', { name: 'Reload response' }).click()
    await fill()
    await drawer.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(drawer.getByText('Response settings saved.', { exact: true })).toBeVisible()
    expect(settled).toHaveBeenCalledOnce()
    expect(edits.map(edit => edit.tag)).toEqual(['"' + '0'.repeat(64) + '"', '"' + '1'.repeat(64) + '"'])
    expect(edits[1]?.body).toEqual({ status: 'in_review', assigneeId: member.id, tags: ['Urgent'] })
    await drawer.getByRole('tab', { name: 'History' }).click()
    await expect.element(drawer.getByText('Status changed', { exact: true })).toBeVisible()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('adds a team note from the active history tab and displays the saved text', async () => {
  const note = { id: 'evt_' + '1'.repeat(26), createdAt: at }
  const text = 'Follow up next week.'
  let saved = false
  const fetch = vi.fn<typeof globalThis.fetch>(async (_path, request) => {
    if (request?.method === 'POST') {
      saved = true
      return Response.json(note, { status: 201 })
    }
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [],
      events: saved ? [{ ...note, type: 'note', actor: { type: 'user' }, data: { text } }] : [],
    })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox canComment />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const drawer = page.getByRole('dialog', { name: 'Response 2' })
    await drawer.getByRole('tab', { name: 'History' }).click()
    const add = drawer.getByRole('button', { name: 'Add note' })
    await expect.element(add).toBeDisabled()
    await drawer.getByRole('textbox', { name: 'Team note' }).fill(' ' + text + ' ')
    await add.click()
    await expect.element(drawer.getByText('Note added.', { exact: true })).toBeVisible()
    await expect.element(drawer.getByText(text, { exact: true })).toBeVisible()
    await expect.element(drawer.getByRole('textbox', { name: 'Team note' })).toHaveValue('')
    const [url, options] = fetch.mock.calls.find(([, request]) => request?.method === 'POST') ?? []
    expect(url).toBe(`/api/v1/submissions/${id}/notes`)
    expect(options?.body).toBe(JSON.stringify({ text }))
    expect(new Headers(options?.headers).get('idempotency-key')).toBeTruthy()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test.each([false, true])('requests a correction only with a verified recipient (%s)', async verifiedRecipient => {
  const edits: { body: unknown; etag: string | null; key: string | null }[] = []
  const etag = '"' + 'a'.repeat(64) + '"'
  const staged = vi.fn()
  const fetch = vi.fn<typeof globalThis.fetch>(async (path, options) => {
    if (String(path).endsWith('/edit-context')) return Response.json({
      form: { id: formId, title: 'Requests', version: 1, versionId, schema: snapshot },
      session: { id: 'response-session', nowAnchor: at, locale: 'en', timezone: 'UTC' },
      values: { title: 'Replace team laptop' }, lockedKeys: [], linkContext: { prefill: {}, url: {} }, verified: {}, plugins: [],
      correction: { verifiedRecipient, fields: [{ key: 'title', label: { en: 'Original request' } }] },
    }, { headers: { etag } })
    if (String(path).endsWith('/request-changes')) {
      const headers = new Headers(options?.headers)
      edits.push({ body: JSON.parse(String(options?.body)), etag: headers.get('if-match'), key: headers.get('idempotency-key') })
      if (edits.length === 1) return Response.json({ code: 'http.unavailable' }, { status: 503 })
      return Response.json({ id: 'cor_' + '1'.repeat(26), createdAt: at, expiresAt: '2026-03-23T12:15:00Z' }, { status: 201 })
    }
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [], events: edits.length === 2 ? [{
        id: 'evt_' + '1'.repeat(26), type: 'correction_requested', actor: { type: 'user' }, data: {}, createdAt: at,
      }] : [] })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox statuses={[]} onSaved={staged} />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: 'Response 2', exact: true })
    const trigger = drawer.getByRole('button', { name: 'Request changes', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Request changes', exact: true })
    const send = dialog.getByRole('button', { name: 'Send request', exact: true })
    if (!verifiedRecipient) {
      await expect.element(dialog.getByText('The respondent did not verify an email address.', { exact: true })).toBeVisible()
      await expect.element(send).not.toBeInTheDocument()
      expect(edits).toEqual([])
      return
    }
    const note = dialog.getByRole('textbox', { name: 'What should they change?', exact: true })
    await note.fill('Please update the request title.')
    await dialog.getByRole('radio', { name: 'Selected fields', exact: true }).click()
    await expect.element(send).toBeDisabled()
    await dialog.getByRole('checkbox', { name: 'Original request', exact: true }).click()
    await send.click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    await expect.element(note).toHaveValue('Please update the request title.')
    await send.click()
    await expect.element(drawer.getByText('Correction request queued.', { exact: true })).toBeVisible()
    await expect.element(trigger).toHaveFocus()
    expect(staged).toHaveBeenCalledOnce()
    expect(edits).toHaveLength(2)
    expect(edits[0]).toMatchObject({ body: { note: 'Please update the request title.', fieldKeys: ['title'] }, etag, key: expect.any(String) })
    expect(edits[1]).toEqual(edits[0])
    await drawer.getByRole('tab', { name: 'History', exact: true }).click()
    await expect.element(drawer.getByText('Correction requested', { exact: true })).toBeVisible()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('confirms hiding the visible response, reloads a stale revision and restores focus', async () => {
  const etags = ['"before"', '"latest"']
  const requests: (string | null)[] = []
  const hidden = vi.fn()
  const fetch = vi.fn<typeof globalThis.fetch>(async (path, request) => {
    expect(path).toBe('/api/v1/submissions/' + id)
    if (request?.method === 'DELETE') {
      requests.push(new Headers(request.headers).get('if-match'))
      return requests.length === 1 ? Response.json({ code: 'conflict.stale' }, { status: 409 }) : new Response(null, { status: 204 })
    }
    const current = requests.length === 0
    return Response.json({ ...record, meta, values: { title: current ? 'Replace laptop' : 'Replace laptop and dock' },
      nextEventCursor: null, publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} }, files: [], events: [],
    }, { headers: { etag: current ? '"before"' : '"latest"' } })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox onHidden={hidden} />
    </TenantScope></I18nProvider>))
    const entry = page.getByRole('button', { name: 'Open response', exact: true })
    await entry.click()
    const drawer = page.getByRole('dialog', { name: 'Response 2', exact: true })
    const trigger = drawer.getByRole('button', { name: 'Hide response', exact: true })
    const dialog = page.getByRole('alertdialog', { name: 'Hide response 2?', exact: true })
    await trigger.click()
    await expect.element(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(trigger).toHaveFocus()
    expect(requests).toEqual([])
    await trigger.click()
    await dialog.getByRole('button', { name: 'Hide response' }).click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent(
      'This record changed. Load the latest version and review it before confirming again.')
    await expect.element(dialog.getByRole('button', { name: 'Hide response' })).not.toBeInTheDocument()
    await dialog.getByRole('button', { name: 'Load latest version' }).click()
    await expect.element(drawer.getByText('Replace laptop and dock', { exact: true })).toBeVisible()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(requests).toEqual(etags.slice(0, 1))
    await trigger.click()
    await dialog.getByRole('button', { name: 'Hide response' }).click()
    await expect.element(drawer).not.toBeInTheDocument()
    await expect.element(entry).toHaveFocus()
    expect(requests).toEqual(etags)
    expect(hidden).toHaveBeenCalledTimes(1)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})


test('regenerates the selected PDF even when the form default is unavailable', async () => {
  const original = 'doc_' + '1'.repeat(26)
  const renewed = 'doc_' + '2'.repeat(26)
  const summary = { id: original, submissionId: id, templateName: 'Application summary', templateVersion: 1, createdAt: at,
    revokedAt: at, downloadable: false }
  let ready = false
  const request = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === `/api/v1/documents/${original}/regenerate`) {
      expect(init?.method).toBe('POST')
      expect(new Headers(init?.headers).get('idempotency-key')).toMatch(/^[a-f0-9-]{36}$/u)
      return Response.json({ id: renewed, status: 'queued' }, { status: 202 })
    }
    if (url === `/api/v1/document-jobs/${renewed}`) {
      ready = true
      return Response.json({ id: renewed, status: 'ready' })
    }
    if (url === `/api/v1/submissions/${id}/documents`) return Response.json({ nextCursor: null, generationAvailable: false,
      items: [...(ready ? [{ ...summary, id: renewed, revokedAt: null, downloadable: true }] : []), summary] })
    return Response.json({ ...record, meta, values: {}, files: [], events: [], nextEventCursor: null,
      publication: { id: versionId, version: 1, schema: snapshot, pluginLock: {} } })
  })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <TestInbox canReadDocuments canRegenerateDocuments />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response', exact: true }).click()
    await page.getByRole('tab', { name: 'Documents', exact: true }).click()
    expect(page.getByRole('button', { name: 'Generate PDF', exact: true }).elements()).toHaveLength(0)
    await page.getByRole('button', { name: 'Regenerate PDF', exact: true }).click()
    await expect.element(page.getByRole('button', { name: 'Download PDF', exact: true })).toBeVisible()
    await expect.element(page.getByText('Revoked', { exact: true })).toBeVisible()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test.each([false, true])('previews authorized analysis with the current revision and edit access %s', async editable => {
  await page.viewport(390, 844)
  const etags = ['"' + 'a'.repeat(64) + '"', '"' + 'b'.repeat(64) + '"']
  const relatedFile = 'fil_' + '4'.repeat(26)
  const quarantinedFile = 'fil_' + '5'.repeat(26)
  const unrelatedFile = 'fil_' + '6'.repeat(26)
  const address = '/api/v1/submissions/' + id
  const requested: { readonly kind: string; readonly name?: string; readonly fileId?: string; readonly etag: string | null }[] = []
  const failures = [
    { code: 'ai.provider_failed', status: 502, message: 'The model could not finish the analysis. Try running it again.' },
    { code: 'quota.ai_tokens', status: 402, message: 'This organization has reached its AI usage limit.' },
    { code: 'validation.ai_request', status: 400, message: 'Check that the configured fields contain usable data or choose another verified attachment.' },
  ]
  let stale = true
  let snapshots = 0
  let inFlight: AbortSignal | undefined
  const editContext = vi.fn()
  const baseFile = { mime: 'application/pdf', size: 800 }
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === address + '/edit-context?scriptStatus=1') {
      editContext()
      return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
    }
    if (String(url).startsWith(address + '/ai/extraction?')) {
      const current = new URL(String(url), window.location.origin)
      expect(current.searchParams.get('fileId')).toBe(relatedFile)
      expect(current.searchParams.get('name')).toBe('Invoice')
      expect(new Headers(init?.headers).get('if-match')).toBe(etags[Math.min(snapshots - 1, 1)])
      return Response.json({ kind: 'extract', data: { name: 'Invoice', values: { title: 'Saved document suggestion' } } })
    }
    if (url === address + '/ai/preview') {
      const input = JSON.parse(String(init?.body))
      requested.push({ ...input, etag: new Headers(init?.headers).get('if-match') })
      if (stale) {
        stale = false
        return Response.json({ code: 'conflict.stale' }, { status: 409 })
      }
      if (input.kind === 'classification') {
        const failure = failures.shift()
        if (failure) return Response.json({ code: failure.code }, { status: failure.status })
        return Response.json({ kind: 'classification', data: { key: 'billing', confidence: 0.94 } })
      }
      if (input.kind === 'extract') return Response.json({ kind: 'extract', data: { name: 'Invoice', values: { title: 'Extracted reference' } } })
      inFlight = init?.signal ?? undefined
      return new Promise((_resolve, reject) => {
        inFlight?.addEventListener('abort', () => reject(inFlight?.reason), { once: true })
      })
    }
    const etag = etags[Math.min(snapshots++, 1)] ?? expect.unreachable()
    return Response.json({ ...record, meta, values: { title: 'Replace team laptop', invoice: [
      { ...baseFile, fileId: relatedFile, name: 'Attached invoice.pdf' },
      { ...baseFile, fileId: quarantinedFile, name: 'Pending scan.pdf' },
    ] }, nextEventCursor: null, publication: { id: versionId, version: 1, schema: { ...snapshot, settings: { ...snapshot.settings, ai: {
      summarize: { autoRun: false, maxWords: 120, sources: ['title'] },
      classify: { autoRun: false, applyAsTag: false, sources: ['title'], labels: [{ key: 'billing', description: 'Payment requests' }] },
      extract: [{ autoRun: true, autoApply: false, name: 'Invoice', sourceFileKey: 'invoice', targets: [{ key: 'title' }] }],
    } } }, pluginLock: {} }, files: [
      { ...baseFile, fileId: relatedFile, name: 'Attached invoice.pdf', status: 'clean' },
      { ...baseFile, fileId: quarantinedFile, name: 'Pending scan.pdf', status: 'quarantined' },
      { ...baseFile, fileId: unrelatedFile, name: 'Unrelated.pdf', status: 'clean' },
    ], events: [] }, { headers: { etag } })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    const reader = { ...profile, permissions: { tenant: ['submissions:read', 'ai:use', ...(editable ? ['submissions:edit'] : [])], workspaces: {} } }
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={reader}>
      <TestInbox {...(editable && { statuses: [] })} />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const dialog = page.getByRole('dialog', { name: 'Response 2' })
    await dialog.getByRole('tab', { name: 'Analysis' }).click()
    await expect.element(dialog.getByText('Run a temporary preview for this response.')).toBeVisible()
    const savedDocument = dialog.getByRole('region', { name: 'Automatic document suggestion' })
    await expect.element(savedDocument.getByText('Saved document suggestion')).toBeVisible()
    expect(requested).toHaveLength(0)
    await dialog.getByRole('button', { name: 'Summarize' }).click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    const classify = dialog.getByRole('button', { name: 'Classify' })
    await expect.element(classify).toBeDisabled()
    await dialog.getByRole('button', { name: 'Reload response' }).click()
    for (const { message } of [...failures]) {
      await classify.click()
      await expect.element(dialog.getByRole('alert')).toHaveTextContent(message)
      await expect.element(dialog.getByRole('button', { name: 'Reload response' })).not.toBeInTheDocument()
      await expect.element(classify).toBeEnabled()
    }
    await classify.click()
    const preview = dialog.getByRole('region', { name: 'Analysis preview' })
    await expect.element(preview.getByText('billing', { exact: true })).toBeVisible()
    await expect.element(preview.getByText('94% confidence', { exact: false })).toBeVisible()
    const source = dialog.getByRole('combobox', { name: 'Document to analyze' })
    await expect.element(source.getByText('Invoice · Attached invoice.pdf')).toBeVisible()
    await source.click()
    await expect.element(page.getByRole('option', { name: /Pending scan|Unrelated/u })).not.toBeInTheDocument()
    await page.getByRole('option', { name: 'Invoice · Attached invoice.pdf' }).click()
    await dialog.getByRole('button', { name: 'Extract values' }).click()
    await expect.element(preview.getByText('Original request', { exact: true })).toBeVisible()
    await expect.element(preview.getByText('Extracted reference', { exact: true })).toBeVisible()
    expect(requested).toEqual([
      { kind: 'summary', etag: etags[0] },
      ...Array.from({ length: 4 }, () => ({ kind: 'classification', etag: etags[1] })),
      { kind: 'extract', name: 'Invoice', fileId: relatedFile, etag: etags[1] },
    ])
    const review = preview.getByRole('button', { name: 'Review suggested values' })
    const reviewSaved = savedDocument.getByRole('button', { name: 'Review suggested values' })
    if (editable) {
      await expect.element(review).toBeVisible()
      await reviewSaved.click()
      await expect.element(dialog.getByRole('tab', { name: 'Edit response' })).toHaveAttribute('aria-selected', 'true')
      await expect.poll(() => editContext.mock.calls.length).toBe(1)
      expect(fetch.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
      return
    }
    await expect.element(review).not.toBeInTheDocument()
    await expect.element(reviewSaved).not.toBeInTheDocument()
    await dialog.getByRole('button', { name: 'Summarize' }).click()
    await expect.element(dialog.getByText('Analyzing the response…')).toBeVisible()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect.poll(() => inFlight?.aborted).toBe(true)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('refreshes current automatic analysis and keeps manual preview separate on mobile', async () => {
  await page.viewport(390, 844)
  const address = '/api/v1/submissions/' + id
  const etags = ['"' + 'a'.repeat(64) + '"', '"' + 'b'.repeat(64) + '"']
  const summary = 'Invoice-' + 'reference'.repeat(15)
  const inspected: (string | null)[] = []
  let details = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === address + '/ai/insights') {
      inspected.push(new Headers(init?.headers).get('if-match'))
      if (inspected.length === 1 || inspected.length === 4) return Response.json([])
      if (inspected.length === 3) return Response.json({ code: 'conflict.stale' }, { status: 409 })
      return Response.json([{ kind: 'summary', data: { summary } }, { kind: 'classification', data: { key: 'billing', confidence: 0.94 } }])
    }
    if (url === address + '/ai/preview') return Response.json({ kind: 'summary', data: { summary: 'A new temporary preview' } })
    const etag = etags[Math.min(details++, 1)] ?? expect.unreachable()
    const schema = { ...snapshot, settings: { ...snapshot.settings, ai: {
      summarize: { autoRun: true, maxWords: 120, sources: ['title'] },
      classify: { autoRun: true, applyAsTag: false, sources: ['title'], labels: [{ key: 'billing', description: 'Payment requests' }] },
    } } }
    return Response.json({ ...record, meta, values: { title: 'Send an invoice' }, nextEventCursor: null,
      publication: { id: versionId, version: 1, schema, pluginLock: {} }, files: [], events: [] }, { headers: { etag } })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  try {
    const reader = { ...profile, permissions: { tenant: ['submissions:read', 'ai:use'], workspaces: {} } }
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={reader}>
      <TestInbox />
    </TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Open response' }).click()
    const dialog = page.getByRole('dialog', { name: 'Response 2' })
    await dialog.getByRole('tab', { name: 'Analysis' }).click()
    const stored = dialog.getByRole('region', { name: 'Automatic analysis' })
    await expect.element(stored.getByText('No automatic analysis for this revision yet.')).toBeVisible()
    await stored.getByRole('button', { name: 'Refresh results' }).click()
    await expect.element(stored.getByText(summary)).toBeVisible()
    await expect.element(stored.getByText('94% confidence', { exact: false })).toBeVisible()
    const section = document.querySelector<HTMLElement>('[aria-label="Automatic analysis"]') ?? expect.unreachable()
    expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth)
    await dialog.getByRole('button', { name: 'Summarize' }).click()
    const preview = dialog.getByRole('region', { name: 'Analysis preview' })
    await expect.element(preview.getByText('A new temporary preview')).toBeVisible()
    await expect.element(stored.getByText(summary)).toBeVisible()
    await stored.getByRole('button', { name: 'Refresh results' }).click()
    await stored.getByRole('button', { name: 'Reload response' }).click()
    await expect.element(stored.getByText('No automatic analysis for this revision yet.')).toBeVisible()
    await expect.element(preview).not.toBeInTheDocument()
    expect(inspected).toEqual([etags[0], etags[0], etags[0], etags[1]])
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
