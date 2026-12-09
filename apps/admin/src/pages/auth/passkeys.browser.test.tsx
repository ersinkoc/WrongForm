import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { PasskeySettings } from './passkeys.js'

test('offers sign-in again when revocation requires a fresh session', async () => {
  const id = 'pky_' + 'A'.repeat(26)
  const revoke = vi.fn()
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url === '/api/v1/me/passkeys') return Response.json({
      origin: window.location.origin, keys: [{ id, label: 'Fixture laptop', createdAt: '2026-01-01T00:00:00Z', lastUsedAt: null }],
    })
    if (url === '/api/v1/me/passkeys/' + id && init?.method === 'DELETE') {
      revoke()
      return Response.json({ code: 'auth.passkey_reauthentication_required' }, { status: 403 })
    }
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><PasskeySettings /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Revoke passkey', exact: true }).click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: 'Revoke passkey', exact: true }).click()
    await expect.element(dialog.getByText('Sign in again before changing your passkeys.')).toBeVisible()
    await expect.element(dialog.getByRole('button', { name: 'Sign out and sign in again', exact: true })).toBeVisible()
    await expect.element(dialog.getByRole('button', { name: 'Revoke passkey', exact: true })).not.toBeInTheDocument()
    expect(revoke).toHaveBeenCalledTimes(1)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
