import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { WorkspaceEntry } from './workspace-entry.js'

const selected = 'tnt_' + '1'.repeat(26)
const target = 'tnt_' + '2'.repeat(26)
const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: selected, permissions: { tenant: [], workspaces: {} },
  memberships: [
    { tenantId: selected, tenantName: 'Current organization', tenantSlug: 'current', roleId: 'member' },
    { tenantId: target, tenantName: 'Target organization', tenantSlug: 'target', roleId: 'member' },
  ],
}

function mount(organization: string, destination = '/admin/tasks') {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <WorkspaceEntry profile={profile} organization={organization} destination={destination} />
  </ApiProvider></I18nProvider>)
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals() }
}

test('asks before switching to the organization named in an email link', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'conflict.stale' }, { status: 409 }))
  vi.stubGlobal('fetch', fetch)
  const dispose = mount(target)
  try {
    await expect.element(page.getByRole('heading', { name: 'Target organization', exact: true })).toBeVisible()
    expect(fetch).not.toHaveBeenCalled()
    await page.getByRole('button', { name: 'Open this organization', exact: true }).click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(fetch.mock.calls.map(([url, init]) => [String(url), init?.method, JSON.parse(String(init?.body))]))
      .toEqual([['/api/v1/session/switch-tenant', 'POST', { tenantId: target }]])
  } finally { dispose() }
})

test.each(['#details', '#previous'])('loads a new document after switching organizations from %s', async previousFragment => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => new Response(null, { status: 204 })))
  const original = window.location.href
  const originalState = window.history.state
  const path = '/admin/tasks?organization=target'
  const destination = path + '#details'
  window.history.replaceState(null, '', path + previousFragment)
  const navigations: { type: string; sameDocument: boolean; url: string }[] = []
  function record(event: NavigateEvent) {
    if (new URL(event.destination.url).pathname !== '/admin/tasks') return
    if (!event.destination.sameDocument || event.hashChange) event.preventDefault()
    navigations.push({ type: event.navigationType, sameDocument: event.destination.sameDocument, url: event.destination.url })
  }
  window.navigation.addEventListener('navigate', record)
  const dispose = mount(target, destination)
  try {
    await page.getByRole('button', { name: 'Open this organization', exact: true }).click()
    await expect.poll(() => navigations, { timeout: 2_000 })
      .toContainEqual({ type: 'reload', sameDocument: false, url: new URL(destination, window.location.origin).href })
  } finally {
    window.navigation.removeEventListener('navigate', record)
    window.history.replaceState(originalState, '', original)
    dispose()
  }
})

test('does not disclose or request an organization outside the active profile memberships', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  const dispose = mount('tnt_' + '3'.repeat(26))
  try {
    await expect.element(page.getByRole('heading', { name: 'Organization link unavailable', exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Open this organization', exact: true })).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  } finally { dispose() }
})

test('links a required work sign-in to the chosen organization and original destination', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'auth.tenant_sso_required' }, { status: 403 })))
  const dispose = mount(target)
  try {
    await page.getByRole('button', { name: 'Open this organization', exact: true }).click()
    await expect.element(page.getByRole('link', { name: 'Sign in with work account' }))
      .toHaveAttribute('href', '/admin/login?mode=work&tenant=target&returnTo=%2Fadmin%2Ftasks')
  } finally { dispose() }
})

test('keeps the selected organization and destination when another verification method is required', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'auth.tenant_mfa_required' }, { status: 403 })))
  const dispose = mount(target)
  try {
    await page.getByRole('button', { name: 'Open this organization', exact: true }).click()
    const link = page.getByRole('link', { name: 'Verify and sign in' })
    await expect.element(link).toBeVisible()
    const targetUrl = new URL(link.element().getAttribute('href') ?? '', location.origin)
    expect(targetUrl.searchParams.get('verify')).toBe('1')
    expect(targetUrl.searchParams.get('tenant')).toBe('target')
    expect(targetUrl.searchParams.get('returnTo')).toBe('/admin/tasks?organization=' + target)
    await expect.element(page.getByRole('link', { name: 'Account security' })).toHaveAttribute('href', '/admin/account/security')
  } finally { dispose() }
})

test('offers a new sign-in for an expired organization without losing the destination', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'auth.tenant_session_expired' }, { status: 403 })))
  const dispose = mount(target)
  try {
    await page.getByRole('button', { name: 'Open this organization', exact: true }).click()
    const link = page.getByRole('link', { name: 'Sign in again' })
    await expect.element(link).toBeVisible()
    const url = new URL(link.element().getAttribute('href') ?? '', location.origin)
    expect(url.searchParams.get('renew')).toBe('1')
    expect(url.searchParams.get('tenant')).toBe('target')
    expect(url.searchParams.get('returnTo')).toBe('/admin/tasks?organization=' + target)
  } finally { dispose() }
})
