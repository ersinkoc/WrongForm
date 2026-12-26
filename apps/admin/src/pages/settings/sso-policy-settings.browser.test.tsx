import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { SsoPolicySettings } from './sso-policy-settings.js'

test('shows missing SSO prerequisites and recovers a rejected activation without losing the choice', async () => {
  await page.viewport(390, 844)
  const endpoint = '/api/v1/tenant/sso-policy'
  let required = false
  let ready = false
  let attempts = 0
  let etag = '"sso-1"'
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url !== endpoint) return Response.json({}, { status: 404 })
    if (init?.method === 'PUT') {
      expect(new Headers(init.headers).get('if-match')).toBe(etag)
      expect(JSON.parse(String(init.body))).toEqual({ required: true })
      if (++attempts === 1) return Response.json({ code: 'validation.tenant_sso_activation_signin_required' }, { status: 422 })
      required = true
      etag = '"sso-2"'
    }
    return Response.json({ required, hasVerifiedDomain: ready, hasProvider: ready }, { headers: { ETag: etag } })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <SsoPolicySettings tenant="example" />
  </ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Work account policy' }).click()
    await expect.element(page.getByText('Verify an organization domain to require work sign-in.')).toBeVisible()
    await expect.element(page.getByText('Configure an active work account provider to require work sign-in.')).toBeVisible()
    const toggle = page.getByRole('switch', { name: 'Require work sign-in' })
    await expect.element(toggle).toBeDisabled()
    ready = true
    etag = '"sso-ready"'
    await page.getByRole('button', { name: 'Reload settings' }).click()
    await expect.element(toggle).toBeEnabled()
    await toggle.click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('link', { name: 'Sign in with work account' })).toHaveAttribute(
      'href', '/admin/login?mode=work&tenant=example&returnTo=%2Fadmin%2Fsettings%2Fgeneral%3Fsection%3Dsign-in',
    )
    await expect.element(toggle).toHaveAttribute('aria-checked', 'true')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Work account policy saved.')
    await expect.element(page.getByText('Work sign-in required')).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
