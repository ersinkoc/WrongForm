import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from './api.js'
import { AppShell, FullscreenFrame, PublicFrame } from './app-shell.js'
import { createAdminI18n } from './i18n.js'
import type { ReactNode } from 'react'

const profile: AccountProfile = {
  user: { id: 'editor', name: 'Editor', email: 'editor@example.test', locale: 'en', isPlatformAdmin: true },
  activeTenantId: null, memberships: [], permissions: { tenant: [], workspaces: {} },
}

function mount(children: ReactNode) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>{children}</ApiProvider></I18nProvider>)
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals() }
}

test.each([
  ['organization', <AppShell profile={profile} pages={[]} pathname="/admin/forms" platform={false}>Organization</AppShell>],
  ['platform', <AppShell profile={profile} pages={[]} pathname="/admin/platform" platform>Platform</AppShell>],
  ['account', <AppShell profile={profile} pages={[]} pathname="/admin/account/security" platform={false}>Account</AppShell>],
  ['organization chooser', <PublicFrame signedIn>Organization chooser</PublicFrame>],
] as const)('shows a direct sign-out action on the %s screen at mobile width', async (_, frame) => {
  await page.viewport(390, 844)
  const dispose = mount(frame)
  try {
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
    await expect.element(signOut).toBeVisible()
    const bounds = signOut.element().getBoundingClientRect()
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(390)
  }
  finally { dispose() }
})

test('editor sign-out requires confirmation and leaves the editor open when the request fails', async () => {
  await page.viewport(390, 844)
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'server.unavailable' }, { status: 503 }))
  vi.stubGlobal('fetch', fetch)
  const dispose = mount(<FullscreenFrame><main style={{ height: '150dvh' }}>Editor workspace</main></FullscreenFrame>)
  try {
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
    await expect.element(signOut).toBeVisible()
    const viewport = page.getByRole('main').element().parentElement
    const before = signOut.element().getBoundingClientRect().top
    viewport?.scrollTo(0, 600)
    expect(viewport?.scrollTop).toBeGreaterThan(0)
    expect(signOut.element().getBoundingClientRect().top).toBe(before)
    await signOut.click()
    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
    await signOut.click()
    await dialog.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/auth/logout', expect.objectContaining({ method: 'POST' }))
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(page.getByText('Editor workspace')).toBeVisible()
  } finally { dispose() }
})
