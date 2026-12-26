import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/styles.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TenantScope } from '../../api.js'
import styles from '../../app.module.css'
import { createAdminI18n } from '../../i18n.js'
import Members from './members.js'
import { SettingsDialog } from './settings-form.js'

test('lets only the owner close a member’s organization session on a phone', async () => {
  await page.viewport(390, 844)
  const base = '/api/v1'
  const tenantId = 'tnt_' + '0'.repeat(26)
  const otherTenantId = 'tnt_' + '1'.repeat(26)
  const ownerId = 'usr_' + '0'.repeat(26)
  const ownerRole = { id: 'rol_' + '0'.repeat(26), key: 'owner', name: 'Owner', permissions: ['members:manage', 'roles:manage'], isSystem: true }
  const viewerRole = { id: 'rol_' + '1'.repeat(26), key: 'viewer', name: 'Viewer', permissions: [], isSystem: true }
  const member = { id: 'mem_' + '1'.repeat(26), userId: 'usr_' + '1'.repeat(26), name: 'Member',
    email: 'member@example.test', roleId: viewerRole.id, status: 'active', createdAt: '2026-03-10T09:00:00Z' }
  const session = { id: 'ses_' + '1'.repeat(26), method: 'passkey', createdAt: '2026-03-10T09:00:00Z', expiresAt: '2026-03-10T12:00:00Z' }
  let revoked = false
  const memberSessions = base + '/members/' + member.id + '/sessions'
  const bulkRequests: Array<{ url: string; tenantId: string | null }> = []
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url === base + '/roles') return Response.json({ items: [ownerRole, viewerRole], nextCursor: null })
    if (url === base + '/members') return Response.json({ items: [member], nextCursor: null })
    if ((url === memberSessions || url === base + '/tenant/sessions') && init?.method === 'DELETE') {
      bulkRequests.push({ url, tenantId: new Headers(init.headers).get('X-WF-Tenant') })
      revoked = true
      return new Response(null, { status: 204 })
    }
    if (url === memberSessions) return Response.json({ items: revoked ? [] : [session], nextCursor: null })
    if (url === memberSessions + '/' + session.id && init?.method === 'DELETE') {
      revoked = true
      return new Response(null, { status: 204 })
    }
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  host.className = styles.content ?? ''
  document.body.append(host)
  const root = createRoot(host)
  const view = (roleId: string, activeTenantId = tenantId) => <I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={{
    user: { id: ownerId, email: 'owner@example.test', name: 'Owner', locale: 'en', isPlatformAdmin: false },
    memberships: [{ tenantId: activeTenantId, tenantSlug: 'demo', tenantName: 'Demo', roleId }],
    activeTenantId, permissions: { tenant: ['members:manage', 'roles:manage'], workspaces: {} },
  }}><Members /></TenantScope></I18nProvider>
  flushSync(() => root.render(view(ownerRole.id)))
  try {
    await page.getByRole('button', { name: 'Sessions for member@example.test' }).click()
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await expect.element(page.getByText('Passkey', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'End session' }).click()
    const confirmation = page.getByRole('alertdialog')
    await expect.element(confirmation).toBeVisible()
    expect(revoked).toBe(false)
    await confirmation.getByRole('button', { name: 'End session' }).click()
    await expect.element(page.getByText('No active sessions')).toBeVisible()
    await expect.element(page.getByText('Session ended.')).toBeVisible()
    expect(revoked).toBe(true)
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

    revoked = false
    await page.getByRole('button', { name: 'Sessions for member@example.test' }).click()
    await page.getByRole('button', { name: 'End all sessions' }).click()
    await expect.element(confirmation.getByText('End all active sessions for member@example.test in this organization?')).toBeVisible()
    await confirmation.getByRole('button', { name: 'Cancel' }).click()
    expect(bulkRequests).toEqual([])
    await page.getByRole('button', { name: 'End all sessions' }).click()
    await confirmation.getByRole('button', { name: 'End all sessions' }).click()
    await expect.element(page.getByText('Member sessions ended.')).toBeVisible()
    await expect.element(page.getByText('No active sessions')).toBeVisible()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

    const endOrganization = page.getByRole('button', { name: 'End member sessions', exact: true })
    await endOrganization.click()
    await expect.element(confirmation.getByText('End all active sessions of other members in this organization?')).toBeVisible()
    flushSync(() => root.render(view(ownerRole.id, otherTenantId)))
    await expect.element(confirmation).not.toBeInTheDocument()
    expect(bulkRequests).toEqual([{ url: memberSessions, tenantId }])
    await endOrganization.click()
    await confirmation.getByRole('button', { name: 'End member sessions' }).click()
    await expect.element(page.getByText('Organization member sessions ended.')).toBeVisible()
    expect(bulkRequests).toEqual([{ url: memberSessions, tenantId }, { url: base + '/tenant/sessions', tenantId: otherTenantId }])

    flushSync(() => root.render(view(viewerRole.id)))
    await expect.element(page.getByRole('button', { name: 'Sessions for member@example.test' })).not.toBeInTheDocument()
    await expect.element(endOrganization).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test.each([[1280, 512], [390, 358]])('keeps a settings dialog inside its own width at %i px', async (width, expected) => {
  await page.viewport(width, 844)
  const host = document.createElement('main')
  host.className = styles.content ?? ''
  document.body.append(host)
  const root = createRoot(host)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}>
      <SettingsDialog title="Invite member" close={() => {}}><input aria-label="Email address" /></SettingsDialog>
    </I18nProvider>))
    const dialog = page.getByRole('dialog', { name: 'Invite member' })
    await expect.element(dialog).toBeVisible()
    expect(dialog.element().getBoundingClientRect().width).toBe(expected)
    await expect.element(page.getByRole('textbox', { name: 'Email address' })).toHaveFocus()
    const close = page.getByRole('button', { name: 'Close', exact: true }).element().getBoundingClientRect()
    expect(close.top).toBeLessThan(page.getByRole('textbox', { name: 'Email address' }).element().getBoundingClientRect().top)
  } finally {
    root.unmount()
    host.remove()
  }
})
