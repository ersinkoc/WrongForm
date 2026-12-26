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
import { FormCrumbs } from './forms/form-tabs.js'
import PlatformJobs from './platform/jobs.js'
import Plugins from './settings/plugins.js'

let clean: (() => void) | undefined
afterEach(() => { clean?.(); vi.unstubAllGlobals() })

function show(content: ReactNode, tenant: string[] = ['plugins:read', 'forms:read']) {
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

test('searches and filters the plugins of every page', async () => {
  const plugin = (id: string, name: string, enabled: boolean) => ({ id, version: '0.1.0', displayName: { en: name }, description: { en: `About ${name}` },
    status: 'installed', enabled, configuredEnabled: enabled, dependsOn: [], config: {}, configSchema: null, secrets: [] })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async input => {
    const url = new URL(String(input), location.origin)
    if (!url.pathname.endsWith('/plugins')) return Response.json({ status: 'disconnected' })
    return Response.json(url.searchParams.has('cursor')
      ? { items: [plugin('ollama', 'Ollama', true)], nextCursor: null }
      : { items: [plugin('anthropic', 'Anthropic', false), plugin('audit', 'Audit', true)], nextCursor: 'next' })
  }))
  show(<Plugins />)
  await expect.element(page.getByText('3 of 3 shown')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search plugins' }).fill('OLLA')
  await expect.element(page.getByText('1 of 3 shown')).toBeVisible()
  await expect.element(page.getByRole('rowheader', { name: /Ollama/u })).toBeVisible()
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Disabled' }).click()
  await expect.element(page.getByText('No matching plugins')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Search plugins' }).fill('')
  await expect.element(page.getByRole('rowheader', { name: /Anthropic/u })).toBeVisible()
  await expect.element(page.getByRole('rowheader', { name: /Audit/u })).not.toBeInTheDocument()
})

test('shows queues with open work first and every queue on request', async () => {
  const queue = (id: string, counts: object = {}) => ({ id, paused: false, queued: 0, deferred: 0, blocked: 0, ready: 0, active: 0, failed: 0, total: 9, ...counts })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async input => {
    const url = new URL(String(input), location.origin)
    if (url.searchParams.get('view') === 'queues') return Response.json({ view: 'queues', items: [queue('mail.send'), queue('pdf.render', { failed: 2 }), queue('sheets.sync', { paused: true })], nextCursor: null })
    return Response.json({}, { status: 503 })
  }))
  show(<PlatformJobs />)
  await expect.element(page.getByRole('rowheader', { name: 'pdf.render' })).toBeVisible()
  await expect.element(page.getByRole('rowheader', { name: 'sheets.sync' })).toBeVisible()
  await expect.element(page.getByRole('rowheader', { name: 'mail.send' })).not.toBeInTheDocument()
  await page.getByRole('combobox', { name: 'Show' }).click()
  await page.getByRole('option', { name: 'All queues' }).click()
  await expect.element(page.getByRole('rowheader', { name: 'mail.send' })).toBeVisible()
})

test('leads back from a form page and hides links the member cannot open', async () => {
  show(<FormCrumbs formId="frm_1" title="Leave request" />)
  const crumbs = page.getByRole('navigation', { name: 'Form location' })
  await expect.element(crumbs.getByRole('link', { name: 'Forms' })).toHaveAttribute('href', '/admin/forms')
  await expect.element(crumbs.getByRole('link', { name: 'Leave request' })).toHaveAttribute('href', '/admin/forms/frm_1')
  clean?.()
  show(<FormCrumbs formId="frm_1" title="Leave request" />, ['submissions:read'])
  await expect.element(crumbs.getByText('Leave request')).toBeVisible()
  await expect.element(crumbs.getByRole('link')).not.toBeInTheDocument()
})
