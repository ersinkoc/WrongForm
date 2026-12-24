import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import SecuritySettings from './totp.js'

const path = '/api/v1/me/password'

function renderSecurity(account: typeof fetch, onSessionRead?: () => void, readTotp?: () => Promise<Response>) {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url === path) return account(url, init)
    if (url === '/api/v1/me/totp?includeRemoval=1') return readTotp?.() ?? Response.json({ enrolled: false, available: false })
    if (url === '/api/v1/me/passkeys') return Response.json({ keys: [], origin: window.location.origin })
    if (url === '/api/v1/me/sessions') {
      onSessionRead?.()
      return Response.json({ items: [], nextCursor: null })
    }
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><SecuritySettings /></ApiProvider></I18nProvider>))
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals() }
}

test('changes a local password from account security with keyboard access and clear feedback', async () => {
  await page.viewport(390, 844)
  const token = 'k'.repeat(43)
  document.cookie = `__Host-wf_csrf=${token}; path=/; Secure`
  const previous = 'Fixture current password'
  const contextual = 'fixture-user@example.test'
  const common = 'qwertyuiopasdfghjkl'
  const next = '🗝'.repeat(1_024)
  const requests: unknown[] = []
  const sessionRead = vi.fn()
  const cleanup = renderSecurity(async (_url, init) => {
    if (init?.method === 'GET') return Response.json({ available: true, minLength: 18 })
    expect(init?.method).toBe('POST')
    expect(new Headers(init?.headers).get('x-wf-csrf')).toBe(token)
    requests.push(JSON.parse(String(init?.body)) as unknown)
    if (requests.length === 1) return Response.json({ code: 'validation.current_password' }, { status: 422 })
    if (requests.length === 2) return Response.json({ code: 'validation.password_context' }, { status: 422 })
    if (requests.length === 3) return Response.json({ code: 'validation.password_common' }, { status: 422 })
    return new Response(null, { status: 204 })
  }, sessionRead)
  try {
    const control = page.getByRole('button', { name: 'Change password' })
    await expect.element(control).toBeVisible()
    control.element().focus()
    await userEvent.keyboard('{Enter}')
    const dialog = page.getByRole('dialog', { name: 'Change password' })
    const current = dialog.getByLabelText(/^Current password\b/u)
    const replacement = dialog.getByLabelText(/^New password\b/u)
    const confirmation = dialog.getByLabelText(/^Confirm new password\b/u)
    await expect.element(current).toHaveFocus()
    await expect.element(current).toHaveAttribute('autocomplete', 'current-password')
    await expect.element(replacement).toHaveAttribute('autocomplete', 'new-password')
    await expect.element(dialog.getByText('Use at least 18 characters.')).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    await current.fill(previous)
    await replacement.fill('🗝'.repeat(1_025))
    await confirmation.fill('🗝'.repeat(1_025))
    const save = dialog.getByRole('button', { name: 'Save password' })
    await save.click()
    await expect.element(dialog.getByText(/^Use at most 1024 characters\./u)).toBeVisible()
    expect(requests).toEqual([])
    await replacement.fill(next)
    await confirmation.fill('Different replacement password')
    await save.click()
    await expect.element(dialog.getByText('Enter the same new password in both fields.')).toBeVisible()
    expect(requests).toEqual([])
    await confirmation.fill(next)
    const revokeOtherSessions = dialog.getByRole('checkbox', { name: 'Sign out other devices' })
    await expect.element(revokeOtherSessions).not.toBeChecked()
    await save.click()
    await expect.element(dialog.getByText('The current password is incorrect.')).toBeVisible()
    await replacement.fill(contextual)
    await confirmation.fill(contextual)
    await save.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Choose a password different from the app name and your email or the part before @.')
    await replacement.fill(common)
    await confirmation.fill(common)
    await save.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('This password is widely used and easy to guess. Choose a different one.')
    expect(sessionRead).toHaveBeenCalledTimes(1)
    await replacement.fill(next)
    await confirmation.fill(next)
    await revokeOtherSessions.click()
    await save.click()
    await expect.element(page.getByText('Password updated. Other devices were signed out.')).toBeVisible()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.poll(() => sessionRead.mock.calls.length).toBe(2)
    await expect.element(control).toHaveFocus()
    expect(requests).toEqual([
      { currentPassword: previous, newPassword: next },
      { currentPassword: previous, newPassword: contextual },
      { currentPassword: previous, newPassword: common },
      { currentPassword: previous, newPassword: next, revokeOtherSessions: true },
    ])
    await control.click()
    await expect.element(current).toHaveValue('')
    await expect.element(replacement).toHaveValue('')
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
  } finally { cleanup(); document.cookie = '__Host-wf_csrf=; Max-Age=0; path=/; Secure' }
})

test('keeps entered passwords and focus when authenticator enrollment becomes available', async () => {
  let respond: (response: Response) => void = () => expect.unreachable('Expected the authenticator status promise')
  const pending = new Promise<Response>(resolve => { respond = resolve })
  const sessionRead = vi.fn()
  const cleanup = renderSecurity(async () => Response.json({ available: true, minLength: 8 }), sessionRead, () => pending)
  try {
    await page.getByRole('button', { name: 'Change password' }).click()
    const dialog = page.getByRole('dialog', { name: 'Change password' })
    const current = dialog.getByLabelText(/^Current password\b/u)
    const replacement = dialog.getByLabelText(/^New password\b/u)
    const confirmation = dialog.getByLabelText(/^Confirm new password\b/u)
    await current.fill('Synthetic current password')
    await replacement.fill('Synthetic replacement password')
    await confirmation.fill('Synthetic replacement password')
    await expect.element(confirmation).toHaveFocus()
    await expect.poll(() => sessionRead.mock.calls.length).toBe(1)

    respond(Response.json({ enrolled: false, available: true }))
    await expect.element(page.getByRole('button', { name: 'Set up an authenticator', includeHidden: true })).toBeInTheDocument()
    await expect.element(current).toHaveValue('Synthetic current password')
    await expect.element(replacement).toHaveValue('Synthetic replacement password')
    await expect.element(confirmation).toHaveValue('Synthetic replacement password')
    await expect.element(confirmation).toHaveFocus()
    expect(sessionRead).toHaveBeenCalledTimes(1)
  } finally { cleanup() }
})

test('creates the first password and asks for a new sign-in when the current one is old', async () => {
  const requests: unknown[] = []
  const cleanup = renderSecurity(async (_url, init) => {
    if (init?.method === 'GET') return Response.json({ available: false, canCreate: true, minLength: 12 })
    expect(init?.method).toBe('PUT')
    requests.push(JSON.parse(String(init?.body)) as unknown)
    return requests.length === 1 ? Response.json({ code: 'auth.session_reauthentication_required' }, { status: 403 })
      : new Response(null, { status: 204 })
  })
  try {
    const control = page.getByRole('button', { name: 'Create password' })
    await control.click()
    const dialog = page.getByRole('dialog', { name: 'Create password' })
    await expect.element(dialog.getByLabelText(/^Current password\b/u)).not.toBeInTheDocument()
    const save = dialog.getByRole('button', { name: 'Save password' })
    async function fill() {
      await dialog.getByLabelText(/^New password\b/u).fill('Synthetic first password')
      await dialog.getByLabelText(/^Confirm new password\b/u).fill('Synthetic first password')
      await save.click()
    }
    await fill()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Sign in again to confirm this change.')
    await expect.element(dialog.getByRole('button', { name: 'Sign in again' })).toBeVisible()
    await expect.element(save).not.toBeInTheDocument()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await control.click()
    await fill()
    await expect.element(page.getByText('Password updated.', { exact: true })).toBeVisible()
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Change password' })).toHaveFocus()
    expect(requests).toEqual([{ newPassword: 'Synthetic first password' }, { newPassword: 'Synthetic first password' }])
  } finally { cleanup() }
})

test('hides password actions when local password changes are unavailable', async () => {
  const read = vi.fn<typeof fetch>(async () => Response.json({ available: false, minLength: 8 }))
  const cleanup = renderSecurity(read)
  try {
    await expect.poll(() => read.mock.calls.length).toBe(1)
    await expect.element(page.getByRole('button', { name: 'Change password' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('region', { name: 'Signed-in devices' })).toBeVisible()
  } finally { cleanup() }
})
