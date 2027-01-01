import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, SubmissionListItem, SubmissionsPage } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { formInboxPath } from '../../router.js'
import FormInbox from './list.js'

const formId = 'frm_' + '1'.repeat(26)
const versionId = 'fv_' + '1'.repeat(26)
const time = '2026-03-16T12:15:00Z'
const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['submissions:read', 'submissions:edit'], workspaces: {} },
}

function row(number: number): SubmissionListItem {
  return {
    id: 'sub_' + String(number).repeat(26), formId, versionId, version: 1, number, status: 'new',
    createdAt: time, updatedAt: time, assigneeId: null, tags: [], respondentEmail: null,
    meta: { locale: 'en', country: null, device: null, source: 'web' }, cells: {}, truncatedColumns: [],
  }
}

test('displays payment states and keeps the selected payment filter across result pages', async () => {
  const requests: URL[] = []
  const fetch = vi.fn<typeof globalThis.fetch>(async input => {
    const url = new URL(String(input), location.origin)
    if (url.pathname.endsWith('/views')) return Response.json({ items: [], nextCursor: null })
    if (url.pathname.endsWith('/inbox-actions')) return Response.json({ items: [] })
    requests.push(url)
    const cursor = url.searchParams.get('cursor')
    const filtered = url.searchParams.get('paymentStatus') === 'captured'
    const listing: SubmissionsPage = {
      latestNumber: 3, hasPayments: true,
      form: { id: formId, title: 'Requests', workspaceId: 'ws_' + '1'.repeat(26), statuses: [] },
      items: cursor ? [{ ...row(1), paymentStatus: 'captured' }] : filtered ? [{ ...row(2), paymentStatus: 'captured' }]
        : [{ ...row(3), paymentStatus: 'refunded' }, { ...row(2), paymentStatus: 'captured' }],
      fields: [{ field: 'number', kind: 'number' }], nextCursor: cursor ? null : 'next-response-page',
    }
    return Response.json(listing)
  })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const original = window.location.href
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('WebSocket', class { close() {} })
  window.history.replaceState(null, '', formInboxPath(formId))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <FormInbox />
    </TenantScope></I18nProvider>))
    const table = page.getByRole('table', { name: 'Responses', exact: true })
    await expect.element(table.getByRole('columnheader', { name: 'Payment status' })).toBeVisible()
    await expect.element(table.getByText('Refunded', { exact: true })).toBeVisible()
    expect(requests[0]?.searchParams.get('includePaymentStatus')).toBe('true')
    const filter = page.getByRole('combobox', { name: 'Payment status' })
    await filter.click()
    await page.getByRole('option', { name: 'Paid', exact: true }).click()
    await expect.element(table.getByText('Paid', { exact: true })).toBeVisible()
    await expect.element(table.getByText('Refunded', { exact: true })).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Next', exact: true }).click()
    await expect.element(table.getByRole('button', { name: 'Response 1', exact: true })).toBeVisible()
    expect(requests.at(-1)?.searchParams.get('paymentStatus')).toBe('captured')
    expect(requests.at(-1)?.searchParams.get('cursor')).toBe('next-response-page')
    await expect.element(filter).toHaveTextContent('Paid')
    await filter.click()
    await page.getByRole('option', { name: 'All statuses', exact: true }).click()
    await expect.element(table.getByText('Refunded', { exact: true })).toBeVisible()
    expect(requests.at(-1)?.searchParams.has('cursor')).toBe(false)
  } finally {
    root.unmount()
    host.remove()
    window.history.replaceState(null, '', original)
    vi.unstubAllGlobals()
  }
})

test('preserves the filter and selection until the user refreshes new responses', async () => {
  const sockets: NoticeSocket[] = []
  class NoticeSocket {
    static OPEN = 1
    readyState = 1
    readonly send = vi.fn<(frame: string) => void>()
    readonly close = vi.fn<() => void>()
    onopen: (() => void) | null = null
    onmessage: ((event: MessageEvent) => void) | null = null
    constructor() { sockets.push(this) }
  }
  const counters: URL[] = []
  let latestNumber = 1
  const fetch = vi.fn<typeof globalThis.fetch>(async input => {
    const url = new URL(String(input), location.origin)
    if (url.pathname.endsWith('/views')) return Response.json({ items: [], nextCursor: null })
    if (url.pathname.endsWith('/inbox-actions')) return Response.json({ items: [] })
    counters.push(url)
    const listing: SubmissionsPage = {
      latestNumber, form: { id: formId, title: 'Requests', workspaceId: 'ws_' + '1'.repeat(26),
        statuses: [{ key: 'new', label: { en: 'New' }, color: 'blue', final: false }] },
      items: Array.from({ length: latestNumber }, (_, index) => row(latestNumber - index)),
      fields: [{ field: 'number', kind: 'number' }, { field: 'status', kind: 'text' }], nextCursor: null,
    }
    return Response.json(listing)
  })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const original = window.location.href
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('WebSocket', NoticeSocket)
  window.history.replaceState(null, '', formInboxPath(formId))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <FormInbox />
    </TenantScope></I18nProvider>))
    const table = page.getByRole('table', { name: 'Responses', exact: true })
    const first = table.getByRole('checkbox', { name: 'Select response #1', exact: true })
    await expect.element(first).toBeVisible()
    await expect.poll(() => sockets.length).toBe(1)
    const socket = sockets[0] ?? expect.unreachable('Expected an inbox socket')
    socket.onopen?.()
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ t: 'watchResponses', formId }))
    await page.getByRole('combobox', { name: 'Status', exact: true }).click()
    await page.getByRole('option', { name: 'New', exact: true }).click()
    await first.click()
    latestNumber = 2
    socket.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ t: 'responsesChanged', formId, latestNumber }) }))

    const refresh = page.getByRole('button', { name: 'Refresh responses', exact: true })
    await expect.element(refresh).toBeVisible()
    await expect.element(first).toBeChecked()
    const second = table.getByRole('checkbox', { name: 'Select response #2', exact: true })
    await expect.element(second).not.toBeInTheDocument()
    expect(counters).toHaveLength(2)
    await refresh.click()
    await expect.element(second).toBeVisible()
    await expect.element(first).not.toBeChecked()
    await expect.element(refresh).not.toBeInTheDocument()
    expect(counters.at(-1)?.searchParams.get('filter')).toEqual(JSON.stringify({ field: 'status', op: 'eq', value: 'new' }))
  } finally {
    root.unmount()
    host.remove()
    window.history.replaceState(null, '', original)
    vi.unstubAllGlobals()
  }
})

test('deletes only the selected personal view and returns to the custom response list', async () => {
  const firstView = { id: 'svw_' + '1'.repeat(26), formId, name: 'Open requests', visibility: 'personal', query: {},
    revision: 1, createdAt: time, updatedAt: time }
  const sharedView = { ...firstView, id: 'svw_' + '2'.repeat(26), name: 'Team requests', visibility: 'shared' }
  const applied: (string | null)[] = []
  const removed: { path: string; tag: string | null }[] = []
  const viewsPath = '/api/v1/forms/' + formId + '/views'
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, request) => {
    const url = new URL(String(input), location.origin)
    if (request?.method === 'DELETE') {
      removed.push({ path: url.pathname, tag: new Headers(request.headers).get('if-match') })
      return new Response(null, { status: 204 })
    }
    if (url.pathname === viewsPath) return Response.json({ items: removed.length ? [sharedView] : [firstView, sharedView], nextCursor: null })
    if (url.pathname.startsWith(viewsPath + '/')) {
      const current = url.pathname.endsWith(firstView.id) ? firstView : sharedView
      return Response.json(current, { headers: { etag: '"selected-view"' } })
    }
    if (url.pathname.endsWith('/inbox-actions')) return Response.json({ items: [] })
    applied.push(url.searchParams.get('view'))
    const listing: SubmissionsPage = {
      latestNumber: 1, form: { id: formId, title: 'Requests', workspaceId: 'ws_' + '1'.repeat(26), statuses: [] },
      items: [row(1)], fields: [{ field: 'number', kind: 'number' }], nextCursor: null,
    }
    return Response.json(listing)
  })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const original = window.location.href
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('WebSocket', class { close() {} })
  window.history.replaceState(null, '', formInboxPath(formId))
  try {
    const reader = { ...profile, permissions: { tenant: ['submissions:read'], workspaces: {} } }
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={reader}>
      <FormInbox />
    </TenantScope></I18nProvider>))
    const picker = page.getByRole('combobox', { name: 'View', exact: true })
    const remove = page.getByRole('button', { name: 'Delete view', exact: true })
    await picker.click()
    await page.getByRole('option', { name: 'Team requests · Shared', exact: true }).click()
    await expect.poll(() => applied.at(-1)).toBe(sharedView.id)
    await expect.element(remove).not.toBeInTheDocument()
    await picker.click()
    await page.getByRole('option', { name: 'Open requests', exact: true }).click()
    await expect.poll(() => applied.at(-1)).toBe(firstView.id)
    await remove.click()
    const dialog = page.getByRole('alertdialog', { name: 'Delete “Open requests”?', exact: true })
    const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
    await expect.element(cancel).toHaveFocus()
    await cancel.click()
    expect(removed).toEqual([])
    await expect.element(remove).toHaveFocus()
    await remove.click()
    await dialog.getByRole('button', { name: 'Delete view', exact: true }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(page.getByText('Saved view deleted.', { exact: true })).toBeVisible()
    await expect.element(picker).toHaveTextContent('Custom')
    await expect.poll(() => applied.at(-1)).toBe(null)
    const table = page.getByRole('table', { name: 'Responses', exact: true })
    await expect.element(table.getByRole('button', { name: 'Response 1', exact: true })).toBeVisible()
    expect(removed).toEqual([{ path: viewsPath + '/' + firstView.id, tag: '"selected-view"' }])
    await picker.click()
    await expect.element(page.getByRole('option', { name: 'Team requests · Shared', exact: true })).toBeVisible()
    await expect.element(page.getByRole('option', { name: 'Open requests', exact: true })).not.toBeInTheDocument()
  } finally {
    root.unmount()
    host.remove()
    window.history.replaceState(null, '', original)
    vi.unstubAllGlobals()
  }
})

test.each([null, 'sender@example.test'])('shows the first answers until the user changes the columns (sender %s)', async respondentEmail => {
  await page.viewport(1200, 900)
  const requested: (string[] | null)[] = []
  const fields: SubmissionsPage['fields'] = [
    { field: 'number', kind: 'number' }, { field: 'status', kind: 'text' }, { field: 'createdAt', kind: 'timestamp' },
    { field: 'respondentEmail', kind: 'email' }, { field: 'values.details', kind: 'json', label: { en: 'Details' } },
    { field: 'values.items.$count', kind: 'number', label: { en: 'Items' } }, { field: 'values.item', kind: 'text', label: { en: 'Item' } },
    { field: 'values.total', kind: 'number', label: { en: 'Total' } }, { field: 'values.needed', kind: 'date', label: { en: 'Needed by' } },
    { field: 'values.project', kind: 'text', label: { en: 'Project' } },
  ]
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async input => {
    const url = new URL(String(input), location.origin)
    if (url.pathname.endsWith('/views')) return Response.json({ items: [], nextCursor: null })
    if (url.pathname.endsWith('/inbox-actions')) return Response.json({ items: [] })
    const columns = url.searchParams.get('columns')
    requested.push(columns === null ? null : JSON.parse(columns) as string[])
    return Response.json({
      latestNumber: 1, form: { id: formId, title: 'Requests', workspaceId: 'ws_' + '1'.repeat(26), statuses: [] },
      items: [{ ...row(1), respondentEmail, cells: { 'values.item': 'Projector', 'values.total': 120, 'values.needed': '2026-04-01', 'values.project': 'Office' } }],
      fields, nextCursor: null,
    } satisfies SubmissionsPage)
  }))
  vi.stubGlobal('WebSocket', class { close() {} })
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const original = window.location.href
  window.history.replaceState(null, '', formInboxPath(formId))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <FormInbox />
    </TenantScope></I18nProvider>))
    const table = page.getByRole('table', { name: 'Responses', exact: true })
    await expect.element(table.getByText('Projector', { exact: true })).toBeVisible()
    const header = (name: string) => table.getByRole('columnheader', { name, exact: true })
    for (const name of ['Item', 'Total', 'Needed by']) await expect.element(header(name)).toBeInTheDocument()
    for (const name of ['Details', 'Items', 'Project']) await expect.element(header(name)).not.toBeInTheDocument()
    expect(header('Email').query() !== null).toBe(respondentEmail !== null)
    const automatic = ['number', 'status', 'createdAt', ...(respondentEmail ? ['respondentEmail'] : []), 'values.item', 'values.total', 'values.needed']
    expect(requested).toEqual([['number', 'status', 'createdAt', 'respondentEmail'], automatic])
    await page.getByRole('button', { name: 'Columns', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Project', exact: true }).click()
    await expect.element(table.getByText('Office', { exact: true })).toBeInTheDocument()
    expect(requested.slice(2)).toEqual([[...automatic, 'values.project']])
  } finally {
    root.unmount()
    host.remove()
    window.history.replaceState(null, '', original)
    vi.unstubAllGlobals()
    await page.viewport(414, 896)
  }
})
