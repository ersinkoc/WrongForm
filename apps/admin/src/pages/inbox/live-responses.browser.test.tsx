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
