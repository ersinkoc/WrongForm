import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, PrivacyRequest } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import Privacy from './index.js'

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['gdpr:manage'], workspaces: {} },
}
const base = '/api/v1/gdpr-requests'
const id = 'gdr_00000000000000000000000001'

function mount() {
  const request = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, config?: RequestInit) =>
    new URL(String(input), location.origin).pathname === '/api/v1/tenant/legal-holds'
      ? Promise.resolve(Response.json({ items: [], nextCursor: null })) : request(input, config))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><Privacy /></TenantScope></I18nProvider>))
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks() }
}

test('retries intake, follows preparation and streams the ZIP from the current organization', async () => {
  const email = 'subject@example.test'
  const createdAt = new Date().toISOString()
  const keys: (string | null)[] = []
  const downloads: string[] = []
  let request: PrivacyRequest | undefined
  let polls = 0
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.hasAttribute('download')) downloads.push(this.getAttribute('href') ?? '')
  })
  let preflights = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, config) => {
    const { pathname, search } = new URL(String(input), location.origin)
    const headers = new Headers(config?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    if (pathname === base && config?.method === 'POST') {
      expect(JSON.parse(String(config.body))).toEqual({ kind: 'export', email })
      keys.push(headers.get('Idempotency-Key'))
      if (keys.length === 1) return Response.json({ code: 'http.internal' }, { status: 500 })
      request = { id, kind: 'export', status: 'recorded', createdAt, completedAt: null }
      return Response.json(request, { status: 201 })
    }
    if (pathname === base) {
      if (request?.status === 'processing' && ++polls === 1) request = { ...request, status: 'completed', completedAt: createdAt }
      return Response.json({ items: request ? [request] : [], nextCursor: null })
    }
    if (!request) throw new Error('Expected a recorded request')
    if (pathname === `${base}/${id}/prepare`) {
      expect(config?.method).toBe('POST')
      request = { ...request, status: 'processing' }
      return Response.json(request, { status: 202 })
    }
    expect(pathname).toBe(`${base}/${id}/content`)
    expect(config?.method).toBe('HEAD')
    expect(search).toBe('?tenant=tenant')
    preflights++
    return new Response(null, { status: preflights === 1 ? 404 : 200 })
  }))
  const unmount = mount()
  try {
    await expect.element(page.getByRole('heading', { name: 'No data requests yet' })).toBeVisible()
    const trigger = page.getByRole('button', { name: 'New request', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'New data request' })
    const address = dialog.getByRole('textbox', { name: 'Email address' })
    await address.fill(email)
    await dialog.getByRole('button', { name: 'Save request' }).click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    await expect.element(address).toHaveValue(email)
    await dialog.getByRole('button', { name: 'Save request' }).click()
    await expect.element(trigger).toHaveFocus()
    const item = page.getByRole('listitem').filter({ hasText: id })
    await item.getByRole('button', { name: 'Prepare ZIP' }).click()
    await expect.element(item.getByText('Preparing', { exact: true })).toBeVisible()
    await item.getByRole('button', { name: 'Download ZIP' }).click()
    await expect.element(item.getByRole('alert')).toBeVisible()
    expect(downloads).toEqual([])
    await item.getByRole('button', { name: 'Download ZIP' }).click()
    await expect.poll(() => downloads).toEqual([`${base}/${id}/content?tenant=tenant`])
    expect(keys).toEqual([expect.any(String), keys[0]])
    await expect.element(page.getByText(email, { exact: true })).not.toBeInTheDocument()
    expect(polls).toBe(1)
    await trigger.click()
    await expect.element(dialog.getByRole('textbox', { name: 'Email address' })).toHaveValue('')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(trigger).toHaveFocus()
  } finally { unmount() }
}, 15_000)

test('paginates history and shows expired archives and recorded erasure requests', async () => {
  const time = new Date(Date.now() - 8 * 86_400_000).toISOString()
  const expired: PrivacyRequest = { id, kind: 'export', status: 'completed', createdAt: time, completedAt: time }
  const erased: PrivacyRequest = { id: 'gdr_00000000000000000000000002', kind: 'erase', status: 'recorded', createdAt: time, completedAt: null }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async input => {
    const { pathname, searchParams } = new URL(String(input), location.origin)
    expect(pathname).toBe(base)
    return Response.json(searchParams.has('cursor') ? { items: [erased], nextCursor: null } : { items: [expired], nextCursor: 'another' })
  }))
  const unmount = mount()
  try {
    await expect.element(page.getByText('Expired', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Download ZIP' })).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Next page' }).click()
    await expect.element(page.getByText('Awaiting review', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Prepare ZIP' })).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'New request', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'New data request' })
    await dialog.getByRole('combobox', { name: 'Request type' }).click()
    await page.getByRole('option', { name: 'Erasure request' }).click()
    await expect.element(dialog.getByText('The request will be saved for review.')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('button', { name: 'Previous page' }).click()
    await expect.element(page.getByText('Expired', { exact: true })).toBeVisible()
  } finally { unmount() }
})

test('reviews erasure before confirmation and requires another confirmation after the scope changes', async () => {
  const createdAt = new Date().toISOString()
  const original = '"reviewed"'
  const updated = '"updated"'
  const sent: (string | null)[] = []
  let current: PrivacyRequest = { id, kind: 'erase', status: 'recorded', createdAt, completedAt: null }
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, config) => {
    const { pathname } = new URL(String(input), location.origin)
    if (pathname === base) {
      if (current.status === 'processing') current = { ...current, status: 'completed', completedAt: createdAt }
      return Response.json({ items: [current], nextCursor: null })
    }
    if (pathname === `${base}/${id}/erase-scope`) return Response.json({ count: sent.length ? 2 : 1, resume: false },
      { headers: { etag: sent.length ? updated : original } })
    expect(pathname).toBe(`${base}/${id}/erase`)
    expect(config?.method).toBe('POST')
    sent.push(new Headers(config?.headers).get('if-match'))
    if (sent.length === 1) return Response.json({ code: 'conflict.stale' }, { status: 409 })
    current = { ...current, status: 'processing' }
    return Response.json(current, { status: 202 })
  }))
  const unmount = mount()
  try {
    const review = page.getByRole('button', { name: 'Review erasure', exact: true })
    await review.click()
    const dialog = page.getByRole('alertdialog', { name: 'Review erasure', exact: true })
    const approve = dialog.getByRole('button', { name: 'Anonymize responses', exact: true })
    await expect.element(dialog.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await expect.element(dialog.getByText('1 matching response', { exact: true })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(review).toHaveFocus()
    expect(sent).toEqual([])

    await review.click()
    await approve.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('The scope changed. Refresh the review and confirm the current matches.')
    await expect.element(approve).not.toBeInTheDocument()
    await dialog.getByRole('button', { name: 'Refresh scope', exact: true }).click()
    await expect.element(dialog.getByText('2 matching responses', { exact: true })).toBeVisible()
    expect(sent).toEqual([original])
    await approve.click()
    const status = page.getByText('Anonymizing', { exact: true })
    await expect.element(status).toHaveFocus()
    await expect.element(page.getByText('Erasure completed', { exact: true })).toBeVisible()
    expect(sent).toEqual([original, updated])
  } finally { unmount() }
}, 15_000)

test('a failed erasure can resume its approved scope without presenting it as a new erasure', async () => {
  const time = new Date().toISOString()
  const previous: PrivacyRequest = { id, kind: 'erase', status: 'failed', createdAt: time, completedAt: time }
  const confirm = vi.fn()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, config) => {
    const { pathname } = new URL(String(input), location.origin)
    if (pathname === base) return Response.json({ items: [previous], nextCursor: null })
    if (pathname === `${base}/${id}/erase-scope`) return Response.json({ count: 2, resume: true }, { headers: { etag: '"retry"' } })
    expect(pathname).toBe(`${base}/${id}/erase`)
    confirm(new Headers(config?.headers).get('if-match'))
    return Response.json({ ...previous, status: 'completed' }, { status: 202 })
  }))
  const unmount = mount()
  try {
    await page.getByRole('button', { name: 'Review erasure' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Review erasure' })
    await expect.element(dialog.getByText('2 matching responses', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Continue erasure' }).click()
    await expect.element(page.getByText('Erasure completed', { exact: true })).toBeVisible()
    expect(confirm).toHaveBeenCalledExactlyOnceWith('"retry"')
  } finally { unmount() }
})
