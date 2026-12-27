import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/styles.css'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../api.js'
import { createAdminI18n } from '../i18n.js'
import PlatformTenants from './platform/tenants.js'
import Audit from './settings/audit.js'
import Plugins from './settings/plugins.js'

let clean: (() => void) | undefined
afterEach(() => { clean?.(); vi.unstubAllGlobals() })

function show(content: ReactNode, tenant: string[] = ['plugins:read', 'audit:read']) {
  const profile: AccountProfile = {
    user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: true },
    activeTenantId: 'tenant', memberships: [], permissions: { tenant, workspaces: {} },
  }
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  clean = () => { root.unmount(); host.remove() }
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>{content}</TenantScope></I18nProvider>))
}

test('shows the plan of an organization by its name', async () => {
  const at = '2026-01-01T00:00:00Z'
  const tenant = (id: string, planId: string) => ({ id, slug: id, name: id, status: 'active', planId, createdAt: at, updatedAt: at })
  const limits = { forms: null, members: null, submissionsPerMonth: null, storageBytes: null, aiTokensPerMonth: null, customDomains: null }
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async input => Response.json(new URL(String(input), location.origin).pathname.endsWith('/plans')
    ? { items: [{ id: 'team-2026', name: 'Team', limits, createdAt: at }], nextCursor: null }
    : { items: [tenant('first', 'team-2026'), tenant('second', 'removed')], nextCursor: null })))
  show(<PlatformTenants />)
  await expect.element(page.getByRole('cell', { name: /Team$/u })).toBeVisible()
  await expect.element(page.getByRole('cell', { name: /removed$/u })).toBeVisible()
})

test('lists the settings of a plugin with their names', async () => {
  const plugin = { id: 'fixture', version: '0.1.0', displayName: { en: 'Fixture' }, description: { en: '' }, status: 'installed', enabled: true,
    configuredEnabled: true, dependsOn: [], secrets: [], config: { retries: 7, hosts: ['a.example'] },
    configSchema: { type: 'object', properties: {
      retries: { type: 'integer', title: 'Retry limit' }, strict: { type: 'boolean', title: 'Strict mode', default: true }, hosts: { type: 'array', title: 'Hosts' } } } }
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async input => {
    const { pathname } = new URL(String(input), location.origin)
    if (pathname.endsWith('/plugins')) return Response.json({ items: [plugin], nextCursor: null })
    return pathname.endsWith('/plugins/fixture') ? Response.json(plugin, { headers: { ETag: '"1"' } }) : Response.json({ status: 'disconnected' })
  }))
  show(<Plugins />)
  await page.getByRole('button', { name: 'Details · Fixture' }).click()
  const dialog = page.getByRole('dialog')
  await expect.element(dialog.getByText('Retry limit')).toBeVisible()
  await expect.element(dialog.getByText('7', { exact: true })).toBeVisible()
  await expect.element(dialog.getByText('Strict mode')).toBeVisible()
  await expect.element(dialog.getByText('Default', { exact: true })).toBeVisible()
  await expect.element(dialog.getByText(/a\.example/u)).toBeVisible()
  expect(dialog.element().textContent).not.toContain('"retries"')
})

test('keeps the audit filters closed on a phone and names the actor type', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ items: [{ id: 'aud_1', seq: '1', occurredAt: '2026-01-01T00:00:00Z',
    action: 'member.joined', actor: { type: 'system', id: null }, subject: { type: 'member', id: 'mem_1' } }], nextCursor: null })))
  const size = { width: window.innerWidth, height: window.innerHeight }
  await page.viewport(390, 844)
  try {
    show(<Audit />)
    await expect.element(page.getByRole('cell', { name: /System$/u })).toBeVisible()
    await expect.element(page.getByLabelText('Actor ID')).not.toBeVisible()
    await page.getByText('Audit filters').click()
    await expect.element(page.getByRole('group', { name: 'Audit filters' }).getByLabelText('Actor ID')).toBeVisible()
  } finally { await page.viewport(size.width, size.height) }
})

test('names audit records from the lists that the member may open', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async input => {
    const { pathname } = new URL(String(input), location.origin)
    if (pathname.endsWith('/audit')) return Response.json({ items: [{ id: 'aud_1', seq: '1', occurredAt: '2026-01-01T00:00:00Z',
      action: 'member.joined', actor: { type: 'user', id: 'usr_1' }, subject: { type: 'membership', id: 'mem_1' } }], nextCursor: null })
    return pathname.endsWith('/members') ? Response.json({ items: [{ id: 'mem_1', userId: 'usr_1', email: 'ada@example.test', name: 'Ada', roleId: 'rol_1',
      status: 'active', createdAt: '2026-01-01T00:00:00Z' }], nextCursor: null }) : new Response(null, { status: 500 })
  })
  vi.stubGlobal('fetch', fetch)
  show(<Audit />)
  await expect.element(page.getByRole('rowheader', { name: /Member joined.*member\.joined/u })).toBeVisible()
  await expect.element(page.getByRole('cell', { name: /User.*usr_1/u })).toBeVisible()
  expect(fetch.mock.calls.every(([input]) => String(input).includes('/audit'))).toBe(true)
  clean?.()
  show(<Audit />, ['audit:read', 'members:manage', 'roles:manage'])
  await expect.element(page.getByRole('cell', { name: /Ada.*usr_1/u })).toBeVisible()
  await expect.element(page.getByRole('cell', { name: /Member · Ada.*mem_1/u })).toBeVisible()
})
