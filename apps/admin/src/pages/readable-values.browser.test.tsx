import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import type { ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/styles.css'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../api.js'
import { createAdminI18n } from '../i18n.js'
import PlatformPlugins from './platform/plugins.js'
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

test('edits plugin settings without a separate override switch', async () => {
  const plugin = { id: 'fixture', version: '0.1.0', displayName: { en: 'Fixture' }, description: { en: '' }, status: 'installed', enabled: true,
    configuredEnabled: true, dependsOn: [], secrets: [], config: { retries: 7, sender: '', mode: 'fast' },
    configSchema: { type: 'object', properties: {
      retries: { type: 'integer', title: 'Retry limit', default: 3 }, limit: { type: 'number', title: 'Limit', default: 10 }, sender: { type: 'string', title: 'Sender' },
      strict: { type: 'boolean', title: 'Strict mode', default: true }, mode: { type: 'string', title: 'Mode', enum: ['fast', 'safe'] }, host: { type: 'string', title: 'Host' } } } }
  const bodies: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname } = new URL(String(input), location.origin)
    if (init?.method === 'PATCH') bodies.push(JSON.parse(String(init.body)))
    if (pathname.endsWith('/plugins')) return Response.json({ items: [plugin], nextCursor: null })
    return pathname.endsWith('/plugins/fixture') ? Response.json(plugin, { headers: { ETag: '"1"' } }) : Response.json({ status: 'disconnected' })
  }))
  show(<Plugins />, ['plugins:read', 'plugins:manage'])
  const dialog = page.getByRole('dialog')
  const open = async () => {
    await page.getByRole('button', { name: 'Details · Fixture' }).click()
    await dialog.getByRole('button', { name: 'Configure plugin' }).click()
  }
  const save = () => dialog.getByRole('button', { name: 'Save changes' }).click()
  await open()
  await expect.element(dialog.getByText('Default: 10')).toBeVisible()
  await expect.element(dialog.getByRole('combobox', { name: 'Strict mode' })).toHaveTextContent('Default')
  await save()
  await vi.waitFor(() => expect(bodies).toEqual([{ config: { retries: 7, sender: '', mode: 'fast' } }]))

  await expect.element(dialog).not.toBeInTheDocument()
  await open()
  await dialog.getByLabelText('Retry limit').clear()
  await dialog.getByLabelText('Host').fill('mail.example')
  await dialog.getByRole('combobox', { name: 'Strict mode' }).click()
  await page.getByRole('option', { name: 'Off' }).click()
  await dialog.getByRole('combobox', { name: 'Mode', exact: true }).click()
  await page.getByRole('option', { name: 'Default' }).click()
  await save()
  await vi.waitFor(() => expect(bodies[1]).toEqual({ config: { sender: '', strict: false, host: 'mail.example' } }))

  await expect.element(dialog).not.toBeInTheDocument()
  await open()
  await dialog.getByLabelText('Limit', { exact: true }).click()
  await userEvent.keyboard('1e')
  await save()
  await expect.element(dialog.getByLabelText('Limit', { exact: true })).toBeVisible()
  expect(bodies).toHaveLength(2)
})

test('names the plugins of the installation', async () => {
  const plugin = (id: string, displayName?: Record<string, string>) => ({ id, packageName: `@fixture/${id}`, version: '1.0.0', trust: 'core', status: 'installed',
    error: null, candidate: null, requestedPermissions: [], approvedPermissions: [], ...(displayName && { displayName, description: { en: 'Sends a letter.' } }) })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ items: [plugin('post', { en: 'Postal mail' }), plugin('unnamed')], nextCursor: null })))
  show(<PlatformPlugins />)
  await expect.element(page.getByRole('rowheader', { name: /Postal mail.*post/u })).toBeVisible()
  await expect.element(page.getByRole('button', { name: 'Details · unnamed' })).toBeVisible()
  await page.getByRole('searchbox').fill('LETTER')
  await expect.element(page.getByRole('button', { name: 'Details · unnamed' })).not.toBeInTheDocument()
  await page.getByRole('button', { name: 'Details · Postal mail' }).click()
  await expect.element(page.getByRole('dialog').getByText('@fixture/post')).toBeVisible()
})
