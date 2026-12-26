import { I18nProvider } from '@oxog/i18n-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { MfaPolicySettings } from './mfa-policy-settings.js'

const tenantId = 'tnt_' + '0'.repeat(26)
const rootPath = '/api/v1/tenant/'

test('configures a role on mobile and preserves a usable verification link', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let attempts = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === rootPath + 'mfa-role-options') {
      const cursor = url.searchParams.get('cursor')
      return Response.json(cursor
        ? { items: [{ id: 'editor', key: 'editor', name: 'Editor' }], nextCursor: null }
        : { items: [{ id: 'viewer', key: 'viewer', name: 'Viewer' }], nextCursor: 'page-two' })
    }
    expect(url.pathname).toBe(rootPath + 'mfa-policy')
    if (init?.method !== 'PUT') return Response.json({ requirement: 'optional', methods: ['totp', 'passkey'], availableMethods: ['totp'] }, { headers: { ETag: '"initial"' } })
    expect(new Headers(init.headers).get('if-match')).toBe('"initial"')
    expect(JSON.parse(String(init.body))).toEqual({ requirement: { requiredForRoles: ['editor'] }, methods: ['totp'] })
    attempts += 1
    if (attempts === 1) return Response.json({ code: 'validation.tenant_mfa_activation_signin_required' }, { status: 422 })
    return Response.json({ requirement: { requiredForRoles: ['editor'] }, methods: ['totp'], availableMethods: ['totp'] }, { headers: { ETag: '"updated"' } })
  }))
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <MfaPolicySettings organization={{ tenantId, tenantSlug: 'demo' }} />
  </ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Two-step verification' }).click()
    await page.getByRole('radio', { name: 'Selected roles' }).click()
    await expect.element(page.getByRole('checkbox', { name: 'Authenticator app' })).toBeChecked()
    await expect.element(page.getByRole('checkbox', { name: 'Passkey (unavailable)' })).toBeDisabled()
    await expect.element(page.getByRole('button', { name: 'Save changes' })).toBeDisabled()
    await page.getByRole('button', { name: 'Load more roles' }).click()
    await page.getByRole('checkbox', { name: 'Editor', exact: true }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    const link = page.getByRole('link', { name: 'Verify and sign in' })
    await expect.element(link).toBeVisible()
    const destination = new URL(link.element().getAttribute('href') ?? '', location.origin)
    expect(destination.searchParams.get('returnTo')).toBe('/admin/settings/general?section=security&organization=' + tenantId)
    await expect.element(page.getByRole('checkbox', { name: 'Editor', exact: true })).toBeChecked()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByText('Verification policy saved.')).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
