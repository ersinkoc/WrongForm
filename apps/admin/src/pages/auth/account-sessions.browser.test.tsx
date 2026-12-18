import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { createPortal, flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import SecuritySettings from './totp.js'
import { AccountSessions } from './account-sessions.js'

test('shows open devices and ends another session from account security on a small screen', async () => {
  await page.viewport(390, 844)
  const collection = '/api/v1/me/sessions'
  const active = {
    id: 'ses_' + '0'.repeat(26), current: true, method: 'password', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/133.0',
    ip: '192.0.2.19', createdAt: '2026-03-10T09:00:00Z', expiresAt: '2026-03-10T21:00:00Z',
  }
  const remote = {
    ...active, id: 'ses_' + '1'.repeat(26), current: false, method: 'passkey', userAgent: 'Mozilla/5.0 (X11; Linux) Firefox/130.0',
    ip: '2001:db8:2001:2001:2001:2001:2001:ff',
  }
  let requests = 0
  let bulkRequests = 0
  let respond!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { respond = resolve })
  const unavailable = () => Response.json({ code: 'server.unavailable' }, { status: 503 })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/me/totp?includeRemoval=1') return Response.json({ enrolled: false, available: false })
    if (url === '/api/v1/me/passkeys') return Response.json({ keys: [], origin: window.location.origin })
    if (url === collection && init?.method === 'DELETE') {
      bulkRequests++
      if (bulkRequests === 1) return pending
      return Response.json({ code: 'auth.session_reauthentication_required' }, { status: 403 })
    }
    if (url === collection) return Response.json({ items: requests > 1 ? [active] : [remote, active], nextCursor: null })
    if (url === `${collection}/${remote.id}` && init?.method === 'DELETE') {
      requests++
      return requests === 1 ? unavailable() : new Response(null, { status: 204 })
    }
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <SecuritySettings />
    {createPortal(<div>Private account overlay</div>, document.body)}
  </ApiProvider></I18nProvider>))
  try {
    const devices = page.getByRole('region', { name: 'Signed-in devices' })
    await expect.element(devices.getByText('This device')).toBeVisible()
    await expect.element(devices.getByText('Chrome on Windows')).toBeVisible()
    await expect.element(devices.getByText('Firefox on Linux')).toBeVisible()
    await expect.element(devices.getByRole('button', { name: 'End session' })).toHaveLength(1)
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    await devices.getByRole('button', { name: 'End session' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog.getByText(/Firefox on Linux/u)).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(requests).toBe(0)
    await devices.getByRole('button', { name: 'End session' }).click()
    await dialog.getByRole('button', { name: 'End session' }).click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    expect(host.getClientRects().length).toBeGreaterThan(0)
    await dialog.getByRole('button', { name: 'End session' }).click()
    await expect.element(devices.getByText('Session ended.')).toBeVisible()
    await expect.element(devices.getByText('Firefox on Linux')).not.toBeInTheDocument()
    await expect.element(devices.getByText('This device')).toBeVisible()
    expect(requests).toBe(2)
    const endAll = devices.getByRole('button', { name: 'Sign out everywhere' })
    const overlay = page.getByText('Private account overlay').element()
    const trigger = endAll.element()
    await endAll.click()
    await expect.element(dialog.getByText('Sign out on every device, including this one?')).toBeVisible()
    expect(host.getClientRects().length).toBeGreaterThan(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(bulkRequests).toBe(0)
    await endAll.click()
    const confirm = dialog.getByRole('button', { name: 'Sign out everywhere' })
    await confirm.click()
    expect(host.getClientRects()).toHaveLength(0)
    expect(overlay.getClientRects()).toHaveLength(0)
    await expect.element(dialog.getByRole('status')).toHaveTextContent('Signing out…')
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).toBeVisible()
    respond(unavailable())
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    expect(host.getClientRects()).toHaveLength(0)
    await userEvent.keyboard('{Tab}{Tab}')
    await expect.element(confirm).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(dialog.getByRole('button', { name: 'Sign in again' })).toBeVisible()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Sign in again to confirm this change.')
    expect(overlay.getClientRects()).toHaveLength(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(devices.getByText('This device')).toBeVisible()
    await expect.element(endAll).toHaveFocus()
    expect(endAll.element()).toBe(trigger)
    expect(overlay.getClientRects().length).toBeGreaterThan(0)
    expect(bulkRequests).toBe(2)
  } finally { respond(unavailable()); root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test.each(['oidc', 'saml'] as const)('uses the current %s provider to verify a scoped sign-out', async method => {
  const collection = '/api/v1/me/sessions'
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === collection && init?.method === 'GET') return Response.json({
      items: [{ id: 'ses_' + '0'.repeat(26), current: true, method, userAgent: null, ip: null,
        createdAt: '2026-03-10T09:00:00Z', expiresAt: '2026-03-10T21:00:00Z' }], nextCursor: null,
    })
    if (url === collection && init?.method === 'DELETE') {
      return Response.json({ code: 'auth.session_reauthentication_required' }, { status: 403 })
    }
    return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
  })
  vi.stubGlobal('fetch', fetch)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><AccountSessions /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Sign out of work account sessions' }).click()
    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog.getByText('End all sessions for this organization and sign-in provider, including this device?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Sign out of work account sessions' }).click()
    const reauthenticate = dialog.getByRole('button', { name: 'Sign in again' })
    await reauthenticate.click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    await expect.element(reauthenticate).toBeVisible()
    expect(host.getClientRects()).toHaveLength(0)
    expect(fetch).toHaveBeenLastCalledWith(`/api/v1/auth/${method}/reauthenticate`, expect.objectContaining({ method: 'POST' }))
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
