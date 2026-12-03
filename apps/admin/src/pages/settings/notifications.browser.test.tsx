import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import Notifications from './notifications.js'

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['plugins:manage'], workspaces: {} },
}
const platform = { mode: 'platform', relay: null, from: null, username: null, hasPassword: false }
const own = { mode: 'tenant', relay: 'smtps://relay.example.test', from: 'forms@example.test', username: 'test-user', hasPassword: true }
const settingsPath = '/api/v1/tenant/notifications/smtp'

function mount(fetch: typeof globalThis.fetch) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', fetch)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <Notifications />
  </TenantScope></I18nProvider>))
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals() }
}

test('switches to organization SMTP by keyboard and clears the password after saving', async () => {
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    expect(new URL(String(input), location.origin).pathname).toBe(settingsPath)
    if (init?.method === 'GET') return Response.json(platform, { headers: { ETag: '"initial"' } })
    expect(init?.method).toBe('PATCH')
    expect(new Headers(init?.headers).get('if-match')).toBe('"initial"')
    expect(JSON.parse(String(init?.body))).toEqual({
      mode: 'tenant', relay: own.relay, from: own.from, username: own.username, password: 'fixture password',
    })
    return Response.json(own, { headers: { ETag: '"saved"' } })
  })
  const dispose = mount(request)
  try {
    const defaultRoute = page.getByRole('radio', { name: 'Platform default' })
    await expect.element(defaultRoute).toBeChecked()
    const control = defaultRoute.element()
    if (control instanceof HTMLElement) control.focus()
    await userEvent.keyboard('{ArrowRight>}')
    try { await expect.element(page.getByRole('radio', { name: 'Organization SMTP' })).toBeChecked() }
    finally { await userEvent.keyboard('{/ArrowRight}') }
    await page.getByRole('textbox', { name: 'SMTP server URL' }).fill(own.relay)
    await page.getByRole('textbox', { name: 'Sender address' }).fill(own.from)
    await page.getByRole('textbox', { name: 'SMTP username' }).fill(own.username)
    const password = page.getByLabelText(/^SMTP password/)
    await expect.element(password).toHaveAttribute('type', 'password')
    await password.fill('fixture password')
    await page.getByRole('button', { name: 'Save changes', exact: true }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Notification settings saved.')
    await expect.element(password).toHaveValue('')
    await expect.element(password).toHaveAccessibleDescription('A password is saved. Leave this blank to keep it.')
    expect(request).toHaveBeenCalledTimes(2)
  } finally { dispose() }
})

test('offers a clean reload when another session saves the settings first', async () => {
  let current = own
  const request = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
    if (init?.method === 'GET') return Response.json(current, { headers: { ETag: '"current"' } })
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({ mode: 'platform' })
    current = { ...own, from: 'updated@example.test' }
    return Response.json({ code: 'conflict.stale' }, { status: 409 })
  })
  const dispose = mount(request)
  try {
    await page.getByRole('radio', { name: 'Platform default' }).click()
    const save = page.getByRole('button', { name: 'Save changes', exact: true })
    await save.click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('The delivery settings changed in another session.')
    await expect.element(save).toBeDisabled()
    await page.getByRole('button', { name: 'Reload settings', exact: true }).click()
    await expect.element(page.getByRole('textbox', { name: 'Sender address' })).toHaveValue('updated@example.test')
    await expect.element(page.getByLabelText('SMTP password')).toHaveValue('')
    await expect.element(save).toBeDisabled()
  } finally { dispose() }
})
