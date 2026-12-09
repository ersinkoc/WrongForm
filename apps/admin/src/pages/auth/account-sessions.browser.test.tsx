import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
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
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/me/totp?includeRemoval=1') return Response.json({ enrolled: false, available: false })
    if (url === '/api/v1/me/passkeys') return Response.json({ keys: [], origin: window.location.origin })
    if (url === collection && init?.method === 'DELETE') {
      bulkRequests++
      return Response.json({ code: 'auth.session_reauthentication_required' }, { status: 403 })
    }
    if (url === collection) return Response.json({ items: requests > 1 ? [active] : [remote, active], nextCursor: null })
    if (url === `${collection}/${remote.id}` && init?.method === 'DELETE') {
      requests++
      return requests === 1 ? Response.json({ code: 'server.unavailable' }, { status: 503 }) : new Response(null, { status: 204 })
    }
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><SecuritySettings /></ApiProvider></I18nProvider>))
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
    await dialog.getByRole('button', { name: 'End session' }).click()
    await expect.element(devices.getByText('Session ended.')).toBeVisible()
    await expect.element(devices.getByText('Firefox on Linux')).not.toBeInTheDocument()
    await expect.element(devices.getByText('This device')).toBeVisible()
    expect(requests).toBe(2)
    const endAll = devices.getByRole('button', { name: 'Sign out everywhere' })
    await endAll.click()
    await expect.element(dialog.getByText('Sign out on every device, including this one?')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(bulkRequests).toBe(0)
    await endAll.click()
    await dialog.getByRole('button', { name: 'Sign out everywhere' }).click()
    await expect.element(dialog.getByRole('button', { name: 'Sign in again' })).toBeVisible()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Sign in again to confirm this change.')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(devices.getByText('This device')).toBeVisible()
    expect(bulkRequests).toBe(1)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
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
    expect(fetch).toHaveBeenLastCalledWith(`/api/v1/auth/${method}/reauthenticate`, expect.objectContaining({ method: 'POST' }))
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
