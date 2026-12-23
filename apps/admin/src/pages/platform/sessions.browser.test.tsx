import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import PlatformSessions from './sessions.js'

test('ends sessions of one account or every account after confirmation on a phone', async () => {
  await page.viewport(390, 844)
  const requests: unknown[] = []
  let failure: { status: number; code: string } | null = null
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url !== '/api/platform/v1/sessions/revoke' || init?.method !== 'POST') return Response.json({}, { status: 404 })
    if (failure) return Response.json({ code: failure.code, title: 'Rejected', status: failure.status }, { status: failure.status })
    requests.push(JSON.parse(String(init.body)))
    return Response.json({ count: 3 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><PlatformSessions /></ApiProvider></I18nProvider>))
  try {
    const endUser = page.getByRole('button', { name: 'End account sessions', exact: true })
    const confirmation = page.getByRole('alertdialog')
    await expect.element(endUser).toBeDisabled()
    await page.getByLabelText('Account email').fill('member@example.test')
    await endUser.click()
    await expect.element(confirmation.getByText('End all management sessions of member@example.test in every organization?')).toBeVisible()
    await confirmation.getByRole('button', { name: 'Cancel' }).click()
    expect(requests).toEqual([])

    failure = { status: 404, code: 'account.not_found' }
    await endUser.click()
    await confirmation.getByRole('button', { name: 'End account sessions' }).click()
    await expect.element(confirmation.getByText('No account uses this email address.')).toBeVisible()
    failure = { status: 403, code: 'auth.session_reauthentication_required' }
    await confirmation.getByRole('button', { name: 'End account sessions' }).click()
    await expect.element(confirmation.getByRole('button', { name: 'Sign in again' })).toBeVisible()
    await confirmation.getByRole('button', { name: 'Cancel' }).click()

    failure = null
    await endUser.click()
    await confirmation.getByRole('button', { name: 'End account sessions' }).click()
    await expect.element(page.getByText('Sessions ended: 3')).toBeVisible()
    await page.getByRole('button', { name: 'End all sessions', exact: true }).click()
    await confirmation.getByRole('button', { name: 'End all sessions' }).click()
    await expect.element(confirmation).not.toBeInTheDocument()
    expect(requests).toEqual([{ scope: 'user', email: 'member@example.test' }, { scope: 'all' }])
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})

test('resets the second step only after an identity check is chosen', async () => {
  await page.viewport(390, 844)
  const requests: unknown[] = []
  let administrator = true
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url !== '/api/platform/v1/accounts/reset-factors' || init?.method !== 'POST') return Response.json({}, { status: 404 })
    if (administrator) return Response.json({ code: 'conflict.platform_admin_factors', title: 'Rejected', status: 409 }, { status: 409 })
    requests.push(JSON.parse(String(init.body)))
    return Response.json({ authenticator: true, passkeys: 1, sessions: 2, emailAvailable: false })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><PlatformSessions /></ApiProvider></I18nProvider>))
  try {
    const reset = page.getByRole('button', { name: 'Reset second step', exact: true })
    const confirmation = page.getByRole('alertdialog')
    await page.getByLabelText('Email of the locked-out account').fill('member@example.test')
    await expect.element(reset).toBeDisabled()
    await page.getByRole('combobox', { name: 'How did you check their identity?' }).click()
    await page.getByRole('option', { name: 'Video call' }).click()
    await reset.click()
    await expect.element(confirmation.getByText(/passkeys of member@example\.test/u)).toBeVisible()
    await confirmation.getByRole('button', { name: 'Reset second step' }).click()
    await expect.element(confirmation.getByText('This is a platform administrator. Reset the account with the installation command line.')).toBeVisible()
    administrator = false
    await confirmation.getByRole('button', { name: 'Reset second step' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Second step reset. Email is not set up, so tell the account holder yourself.')
    expect(requests).toEqual([{ email: 'member@example.test', verification: 'video-call' }])
    await expect.element(reset).toBeDisabled()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
  }
})
