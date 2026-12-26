import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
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
  ['organization', '/admin/forms'],
  ['platform', '/admin/platform'],
  ['account', '/admin/account/security'],
  ['organization chooser', null],
] as const)('conceals the %s screen during direct sign-out at mobile width', async (screen, pathname) => {
  await page.viewport(390, 844)
  const unavailable = () => Response.json({ code: 'server.unavailable' }, { status: 503 })
  let respond!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { respond = resolve })
  const fetch = vi.fn<typeof globalThis.fetch>(async () => unavailable()).mockReturnValueOnce(pending)
  vi.stubGlobal('fetch', fetch)
  const content = <><label>Private note<input /></label>
    {createPortal(<div>Private overlay</div>, document.body)}
  </>
  const dispose = mount(pathname === null ? <PublicFrame signedIn>{content}</PublicFrame>
    : <AppShell profile={profile} pages={[]} pathname={pathname} platform={screen === 'platform'}>{content}</AppShell>)
  try {
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
    const account = page.getByRole('button', { name: 'Editor editor@example.test' })
    // The management pages keep sign-out in the account menu.
    const opener = pathname === null ? signOut : account
    await expect.element(opener).toBeVisible()
    const trigger = opener.element()
    const bounds = trigger.getBoundingClientRect()
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(390)
    const note = page.getByRole('textbox', { name: 'Private note' })
    await note.fill('Unsubmitted note')
    const field = note.element()
    const overlay = page.getByText('Private overlay').element()
    if (pathname !== null) await account.click()
    await signOut.click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Signing out…')
    expect(field.getClientRects()).toHaveLength(0)
    expect(overlay.getClientRects()).toHaveLength(0)
    respond(unavailable())
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(field.getClientRects()).toHaveLength(0)
    expect(overlay.getClientRects()).toHaveLength(0)
    const retry = page.getByRole('button', { name: 'Try again' })
    await userEvent.keyboard('{Tab}')
    await expect.element(retry).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(field.getClientRects()).toHaveLength(0)
    const back = page.getByRole('button', { name: 'Return to page' })
    await userEvent.keyboard('{Tab}{Tab}')
    await expect.element(back).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(note).toHaveValue('Unsubmitted note')
    expect(note.element()).toBe(field)
    expect(overlay.getClientRects().length).toBeGreaterThan(0)
    expect(document.activeElement).toBe(trigger)
  }
  finally { respond(unavailable()); dispose() }
})

test('editor sign-out conceals an open draft until the user returns after a failure', async () => {
  await page.viewport(390, 844)
  const unavailable = () => Response.json({ code: 'server.unavailable' }, { status: 503 })
  let respond!: (response: Response) => void
  const pending = new Promise<Response>(resolve => { respond = resolve })
  const fetch = vi.fn<typeof globalThis.fetch>(async () => unavailable()).mockReturnValueOnce(pending)
  vi.stubGlobal('fetch', fetch)
  const dispose = mount(<FullscreenFrame><main style={{ height: '150dvh' }}>
    <label>Draft title<input /></label>
  </main></FullscreenFrame>)
  try {
    const signOut = page.getByRole('button', { name: 'Sign out', exact: true })
    await expect.element(signOut).toBeVisible()
    const workspace = page.getByRole('main').element()
    const viewport = workspace.parentElement
    const title = page.getByRole('textbox', { name: 'Draft title' })
    await title.fill('Unsaved draft title')
    const before = signOut.element().getBoundingClientRect().top
    viewport?.scrollTo(0, 600)
    expect(viewport?.scrollTop).toBeGreaterThan(0)
    expect(signOut.element().getBoundingClientRect().top).toBe(before)
    await signOut.click()
    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog).toBeVisible()
    expect(workspace.getClientRects().length).toBeGreaterThan(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
    await signOut.click()
    await dialog.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect.element(dialog.getByRole('status')).toHaveTextContent('Signing out…')
    expect(workspace.getClientRects()).toHaveLength(0)
    await expect.element(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    respond(unavailable())
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    expect(workspace.getClientRects()).toHaveLength(0)
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/auth/logout', expect.objectContaining({ method: 'POST' }))
    await dialog.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect.element(dialog.getByRole('alert')).toBeVisible()
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(workspace.getClientRects()).toHaveLength(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(title).toHaveValue('Unsaved draft title')
    expect(page.getByRole('main').element()).toBe(workspace)
  } finally { respond(unavailable()); dispose() }
})
