import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import Organization from './organization.js'

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['tenant:manage'], workspaces: {} },
}
const tenant = { id: 'tenant', slug: 'test', name: 'Demo', planId: 'starter', settings: {
  locale: 'en', timezone: 'UTC', branding: { primary: null, primaryContrast: null },
} }

test('shows the automatic PDF default and saves the organization preference with its revision', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path.endsWith('/usage')) return Response.json({ usage: { members: 1 }, limits: { members: 10 } })
    if (init?.method === 'GET') return Response.json(tenant, { headers: { ETag: '"initial"' } })
    expect(init?.method).toBe('PATCH')
    expect(new Headers(init?.headers).get('if-match')).toBe('"initial"')
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Demo', settings: { ...tenant.settings, pdfa: true } })
    return Response.json({ ...tenant, settings: { ...tenant.settings, pdfa: true } }, { headers: { ETag: '"saved"' } })
  })
  vi.stubGlobal('fetch', request)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <Organization />
    </TenantScope></I18nProvider>))
    const setting = page.getByRole('switch', { name: 'Archive automatic PDFs' })
    await expect.element(setting).not.toBeChecked()
    await setting.click()
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Changes saved.')
    await expect.element(setting).toBeChecked()
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
