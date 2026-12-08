import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '@wrongform/ui/styles.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { RetentionPolicySettings } from './retention-policy-settings.js'

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['tenant:manage'], workspaces: {} },
}

test('validates, saves and disables the minimum retention period on mobile', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let value: number | null = null
  let etag = '"first"'
  let changedElsewhere = false
  const writes: unknown[] = []
  const requests = vi.fn<typeof fetch>(async (input, init) => {
    expect(new URL(String(input), location.origin).pathname).toBe('/api/v1/tenant/retention-policy')
    const headers = new Headers(init?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as { readonly minimumDays: number | null }
      if (headers.get('If-Match') !== etag) return Response.json({ code: 'conflict.stale' }, { status: 409 })
      if (!changedElsewhere) {
        changedElsewhere = true
        value = 45
        etag = '"remote"'
        return Response.json({ code: 'conflict.stale' }, { status: 409 })
      }
      writes.push(body.minimumDays)
      value = body.minimumDays
      etag = '"saved-' + String(writes.length) + '"'
    }
    return Response.json({ minimumDays: value, maximumNewRuleDays: 365 }, { headers: { ETag: etag } })
  })
  vi.stubGlobal('fetch', requests)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <RetentionPolicySettings />
  </TenantScope></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Response retention' }).click()
    const enabled = page.getByRole('switch', { name: 'Set a minimum retention period' })
    const days = page.getByRole('spinbutton', { name: 'Minimum days' })
    const save = page.getByRole('button', { name: 'Save changes' })
    await enabled.click()
    await expect.element(days).toHaveAttribute('max', '365')
    await expect.element(page.getByText('The installation allows up to 365 days.')).toBeVisible()
    await days.fill('366')
    await expect.element(save).toBeDisabled()
    await days.fill('120')
    await save.click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    await expect.element(days).toHaveValue(120)
    await page.getByRole('button', { name: 'Reload settings' }).click()
    await expect.element(days).toHaveValue(45)
    await days.fill('120')
    await save.click()
    await expect.element(page.getByText('Response retention settings saved.')).toBeVisible()
    expect(host.scrollWidth).toBeLessThanOrEqual(host.clientWidth)
    await enabled.click()
    await save.click()
    await expect.element(page.getByText('Response retention settings saved.')).toBeVisible()
    await expect.element(days).not.toBeInTheDocument()
    expect(writes).toEqual([120, null])
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
