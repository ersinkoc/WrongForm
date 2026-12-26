import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/styles.css'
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
  const chosen = { locale: 'tr', timezone: 'Europe/Istanbul', branding: { primary: '#0a7d4f', primaryContrast: null }, pdfa: true }
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path.endsWith('/oidc-provider-options')) return Response.json({ publicOrigin: 'https://forms.example.test', roles: [] })
    if (path.endsWith('/oidc-providers')) return Response.json({ items: [], nextCursor: null })
    if (path.endsWith('/usage')) return Response.json({ usage: { forms: 5, members: 1, submissionsPerMonth: 23 },
      limits: { forms: 8, members: 10, submissionsPerMonth: 60, storageBytes: 2_000_000 }, storage: { retainedBytes: '1500000', reservedBytes: '75000' } })
    if (init?.method === 'GET') return Response.json(tenant, { headers: { ETag: '"initial"' } })
    expect(init?.method).toBe('PATCH')
    expect(new Headers(init?.headers).get('if-match')).toBe('"initial"')
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Demo', settings: chosen })
    return Response.json({ ...tenant, settings: chosen }, { headers: { ETag: '"saved"' } })
  })
  vi.stubGlobal('fetch', request)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <Organization />
    </TenantScope></I18nProvider>))
    await expect.element(page.getByText('Forms in use', { exact: true })).toBeVisible()
    await expect.element(page.getByText('5 of 8', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Responses this month', { exact: true })).toBeVisible()
    await expect.element(page.getByText('23 of 60', { exact: false })).toBeVisible()
    await expect.element(page.getByText('File storage', { exact: true })).toBeVisible()
    await expect.element(page.getByText('1.5 MB stored of 2 MB', { exact: false })).toBeVisible()
    await expect.element(page.getByText('75 kB reserved for uploads', { exact: true })).toBeVisible()
    const setting = page.getByRole('switch', { name: 'Archive automatic PDFs' })
    await expect.element(setting).not.toBeChecked()
    await setting.click()
    const language = page.getByRole('combobox', { name: 'Default language' })
    await expect.element(language).toHaveValue('English (en)')
    await language.fill('turk')
    await page.getByRole('option', { name: 'Turkish (tr)' }).click()
    await page.getByRole('combobox', { name: 'Time zone' }).fill('istanbul')
    await page.getByRole('option', { name: 'Europe/Istanbul' }).click()
    await page.getByLabelText('Pick Primary color').fill('#0a7d4f')
    await expect.element(page.getByRole('textbox', { name: 'Primary color' })).toHaveValue('#0a7d4f')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.element(page.getByRole('status').filter({ hasText: 'Changes saved.' })).toBeVisible()
    await expect.element(setting).toBeChecked()
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('adds a provider and activates it with the current revision and canonical callback address', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const providerId = 'oid_' + '0'.repeat(26)
  const address = location.href
  const publicOrigin = 'https://forms.example.test'
  const saves: unknown[] = []
  const mapping = { source: 'group', attribute: 'groups', rules: [], defaultRoleKey: 'viewer', syncOnLogin: true }
  let provider = { id: providerId, name: 'Work account', issuer: 'https://id.example.test/', clientId: 'work', scopes: ['email', 'profile'],
    trustedOrigins: [], claimMapping: mapping, enabled: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
  let created = false
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path.endsWith('/oidc-provider-options')) return Response.json({ publicOrigin, roles: [{ key: 'viewer', name: 'Viewer' }] })
    if (path.endsWith('/oidc-providers')) {
      if (init?.method === 'POST') {
        saves.push(JSON.parse(String(init.body)))
        created = true
        return Response.json(provider, { status: 201, headers: { ETag: '"created"' } })
      }
      return Response.json({ items: created ? [provider] : [], nextCursor: null })
    }
    if (path.endsWith('/' + providerId)) {
      if (init?.method === 'PATCH') {
        saves.push(JSON.parse(String(init.body)))
        expect(new Headers(init.headers).get('if-match')).toBe('"created"')
        provider = { ...provider, enabled: true }
        return Response.json(provider, { headers: { ETag: '"enabled"' } })
      }
      return Response.json(provider, { headers: { ETag: '"created"' } })
    }
    if (path.endsWith('/usage')) return Response.json({ usage: { members: 1 }, limits: { members: 10 } })
    return Response.json(tenant, { headers: { ETag: '"initial"' } })
  }))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
      <Organization />
    </TenantScope></I18nProvider>))
    await page.getByRole('link', { name: 'Sign-in', exact: true }).click()
    await page.getByRole('button', { name: 'Add provider' }).click()
    const add = page.getByRole('dialog', { name: 'Add provider' })
    await add.getByRole('textbox', { name: /Provider name/u }).fill(provider.name)
    await add.getByRole('textbox', { name: /Issuer URL/u }).fill(provider.issuer)
    await add.getByRole('textbox', { name: /Client ID/u }).fill(provider.clientId)
    await add.getByLabelText(/Client secret/u).fill('fixture-secret')
    await add.getByRole('combobox', { name: /Default role/u }).click()
    await page.getByRole('option', { name: 'Viewer' }).click()
    await add.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Organization sign-in link' })).toHaveValue(publicOrigin + '/admin/login?tenant=test&returnTo=%2Fadmin%2Fforms')
    await page.getByRole('button', { name: 'Edit provider' }).click()
    const edit = page.getByRole('dialog', { name: 'Edit provider' })
    await expect.element(edit.getByLabelText('Client secret')).toHaveValue('')
    await expect.element(edit.getByRole('textbox', { name: 'Callback URL' })).toHaveValue(`${publicOrigin}/api/v1/auth/oidc/${providerId}/callback`)
    await edit.getByRole('switch', { name: 'Enable provider' }).click()
    await edit.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByText('Enabled', { exact: true })).toBeVisible()
    const { name, issuer, clientId, scopes, trustedOrigins } = provider
    expect(saves).toEqual([
      { name, issuer, clientId, scopes, trustedOrigins, claimMapping: mapping, clientSecret: 'fixture-secret' },
      { name, issuer, clientId, scopes, trustedOrigins, claimMapping: mapping, enabled: true },
    ])
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally {
    history.replaceState(null, '', address)
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
