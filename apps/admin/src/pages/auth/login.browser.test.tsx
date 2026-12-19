import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { afterLogin, loginPath, setupEntryPath, useRoute } from '../../router.js'
import Setup from '../setup/setup.js'
import Login from './login.js'

function mount(path: string, prefilledEmail?: string) {
  const url = new URL(path, window.location.origin)
  return mountLogin(<Login url={url} prefilledEmail={prefilledEmail} />)
}

function mountLogin(content: ReactNode) {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    {content}
  </ApiProvider></I18nProvider>))
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals() }
}

function RoutedLogin() {
  const url = useRoute()
  return <Login key={url.search} url={url} />
}

test('shows the organization destination and reveals a password without submitting the form', async () => {
  await page.viewport(390, 844)
  const attempts: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: ['password'] })
    attempts.push(JSON.parse(String(init?.body)))
    return Response.json({ code: 'auth.invalid_credentials' }, { status: 401 })
  }))
  const dispose = mount('/admin/login?returnTo=%2Fadmin%2Fforms')
  try {
    await expect.element(page.getByRole('heading', { name: 'Organization sign-in' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Platform administration' })).toHaveAttribute('href', '/admin/login?returnTo=%2Fadmin%2Fplatform')
    await expect.element(page.getByRole('link', { name: 'Sign in with an email link' })).not.toBeInTheDocument()
    const password = page.getByLabelText(/^Password\b/u)
    await page.getByRole('textbox', { name: 'Email address' }).fill('demo@example.test')
    await password.fill('a synthetic test password')
    await expect.element(password).toHaveAttribute('type', 'password')
    const reveal = page.getByRole('button', { name: 'Show password' })
    expect(password.element().getBoundingClientRect().right).toBeLessThan(reveal.element().getBoundingClientRect().left)
    await userEvent.keyboard('{Tab}')
    await expect.element(reveal).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect.element(password).toHaveAttribute('type', 'text')
    await userEvent.keyboard('{Enter}')
    await expect.element(password).toHaveAttribute('type', 'password')
    expect(attempts).toEqual([])
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(attempts).toEqual([{ email: 'demo@example.test', password: 'a synthetic test password' }])
  } finally { dispose() }
})

test('preserves the platform destination when switching to the email method', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ providers: ['password', 'magic-link'] })))
  const destination = '/admin/platform/jobs?state=failed#résumé&logs'
  const setup = new URL(setupEntryPath(destination), window.location.origin)
  expect(setup.pathname).toBe('/admin/setup')
  expect(setup.searchParams.get('returnTo')).toBe('/admin/platform/jobs?state=failed')
  expect(afterLogin(setup)).toBe('/admin/platform/jobs?state=failed#r%C3%A9sum%C3%A9&logs')
  const dispose = mount(loginPath(afterLogin(setup)))
  try {
    await expect.element(page.getByRole('heading', { name: 'Platform administration' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Organization sign-in' })).toHaveAttribute('href', '/admin/login')
    const link = page.getByRole('link', { name: 'Sign in with an email link' })
    await expect.element(link).toBeVisible()
    const emailLogin = new URL(link.element().getAttribute('href') ?? '', window.location.origin)
    expect(emailLogin.searchParams.get('mode')).toBe('magic')
    expect(emailLogin.searchParams.get('returnTo')).toBe('/admin/platform/jobs?state=failed')
    expect(afterLogin(emailLogin)).toBe(afterLogin(setup))
  } finally { dispose() }
})

test.each(['verify', 'renew'])('opens a new MFA document after organization %s', async mode => {
  const challengeId = 'ses_' + '0'.repeat(26)
  const destination = '/admin/forms?view=recent#details'
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async url => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: ['password'] })
    expect(url).toBe('/api/v1/auth/login')
    return Response.json({ mfaRequired: true, challengeId })
  }))
  const testPage = window.location.href
  const navigations: { type: string; sameDocument: boolean; url: URL }[] = []
  function record(event: NavigateEvent) {
    const url = new URL(event.destination.url)
    if (url.searchParams.get('challengeId') !== challengeId) return
    event.preventDefault()
    navigations.push({ type: event.navigationType, sameDocument: event.destination.sameDocument, url })
  }
  window.navigation.addEventListener('navigate', record)
  const dispose = mount('/admin/login?' + new URLSearchParams({ [mode]: '1', tenant: 'example-org', returnTo: destination }), 'owner@example.test')
  try {
    await page.getByLabelText(/^Password\b/u).fill('a synthetic test password')
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect.poll(() => navigations.length).toBe(1)
    const [navigation] = navigations
    expect(navigation).toMatchObject({ type: 'replace', sameDocument: false })
    if (!navigation) throw new Error('Expected the MFA navigation')
    expect(navigation.url.pathname).toBe('/admin/login')
    expect(navigation.url.searchParams.get('returnTo')).toBe('/admin/forms?view=recent&organization=example-org')
    expect(afterLogin(navigation.url)).toBe('/admin/forms?view=recent&organization=example-org#details')
  } finally {
    window.navigation.removeEventListener('navigate', record)
    if (window.location.href !== testPage) window.history.replaceState(null, '', testPage)
    dispose()
  }
})

test.each([
  { method: 'password available', providers: ['password'] },
  { method: 'no local provider', providers: [] },
])('explains an unavailable email link with $method', async ({ providers }) => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async url => {
    expect(url).toBe('/api/v1/auth/providers')
    return Response.json({ providers })
  }))
  const dispose = mount('/admin/login?mode=magic&returnTo=%2Fadmin%2Fplatform%2Fjobs')
  try {
    await expect.element(page.getByRole('heading', { name: 'Platform administration' })).toBeVisible()
    await expect.element(page.getByRole('status')).toHaveTextContent('Email sign-in is unavailable on this installation.')
    await expect.element(page.getByRole('link', { name: 'Organization sign-in' })).toHaveAttribute('href', '/admin/login')
    await expect.element(page.getByRole('button', { name: 'Send link' })).not.toBeInTheDocument()
    const signIn = page.getByRole('button', { name: 'Sign in', exact: true })
    if (providers.includes('password')) await expect.element(signIn).toBeVisible()
    else await expect.element(signIn).not.toBeInTheDocument()
  } finally { dispose() }
})

test('reports discovery failure without assuming email sign-in is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'plugin.unavailable' }, { status: 503 })))
  const dispose = mount('/admin/login?mode=magic&returnTo=%2Fadmin%2Fplatform')
  try {
    await expect.element(page.getByRole('alert')).toBeVisible()
    await expect.element(page.getByText('Email sign-in is unavailable on this installation.')).not.toBeInTheDocument()
    await expect.element(page.getByRole('link', { name: 'Organization sign-in' })).toHaveAttribute('href', '/admin/login')
  } finally { dispose() }
})

test('offers work accounts and the platform link while local provider discovery is pending', async () => {
  let respond: (response: Response) => void = () => expect.unreachable('Expected the local discovery promise')
  const pending = new Promise<Response>(resolve => { respond = resolve })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async url => {
    if (url === '/api/v1/auth/providers') return pending
    if (url === '/api/v1/auth/oidc/providers?tenant=example-org') return Response.json({
      providers: [{ id: 'oid_' + '0'.repeat(26), name: 'Example OIDC' }],
    })
    return Response.json({ providers: [] })
  }))
  const dispose = mount('/admin/login?tenant=example-org')
  try {
    await expect.element(page.getByRole('heading', { name: 'Organization sign-in' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Platform administration' })).toBeVisible()
    const provider = page.getByRole('button', { name: 'Example OIDC' })
    await expect.element(provider).toBeVisible()
    const original = provider.element()
    respond(Response.json({ providers: ['password'] }))
    await expect.element(page.getByLabelText(/^Password\b/u)).toBeVisible()
    expect(provider.element()).toBe(original)
  } finally { dispose() }
})

test('requests an email link for the selected platform sign-in', async () => {
  const requests: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: ['password', 'magic-link'] })
    expect(url).toBe('/api/v1/auth/magic-link')
    requests.push(JSON.parse(String(init?.body)) as unknown)
    return new Response(null, { status: 202 })
  }))
  const dispose = mount('/admin/login?mode=magic&returnTo=%2Fadmin%2Fplatform')
  try {
    await expect.element(page.getByRole('heading', { name: 'Platform administration by email' })).toBeVisible()
    await page.getByRole('textbox', { name: 'Email address' }).fill('admin@example.test')
    await page.getByRole('button', { name: 'Send link' }).click()
    await expect.element(page.getByRole('status')).toBeVisible()
    expect(requests).toEqual([{ email: 'admin@example.test', destination: 'platform' }])
  } finally { dispose() }
})

test('requests and completes a password reset from the login screen', async () => {
  const requests: unknown[] = []
  let respond: (response: Response) => void = () => expect.unreachable('Expected the email request promise')
  const pending = new Promise<Response>(resolve => { respond = resolve })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: ['password', 'magic-link'] })
    requests.push({ url, body: JSON.parse(String(init?.body)) as unknown })
    return pending
  }))
  const start = mount('/admin/login?recovery=start')
  try {
    const email = page.getByRole('textbox', { name: 'Email address' })
    await email.fill('owner@example.test')
    await page.getByRole('button', { name: 'Send reset link' }).click()
    await expect.element(email).toHaveAttribute('readonly')
    respond(new Response(null, { status: 202 }))
    await expect.element(page.getByRole('status')).toHaveTextContent(
      'If your account can be recovered by email, a link will arrive shortly. Open it within five minutes in this browser.')
  } finally { start() }

  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: ['password', 'magic-link'] })
    requests.push({ url, body: JSON.parse(String(init?.body)) as unknown })
    return new Response(null, { status: 204 })
  }))
  const challenge = 'A'.repeat(43)
  const finish = mount('/admin/login?recovery=email#' + challenge)
  try {
    const newPassword = 'Fixture new account password'
    await page.getByLabelText(/^New password\b/u).fill(newPassword)
    await page.getByLabelText(/^Confirm new password\b/u).fill('Different confirmation')
    await page.getByRole('button', { name: 'Reset password', exact: true }).click()
    await expect.element(page.getByText('Enter the same new password in both fields.')).toBeVisible()
    await page.getByLabelText(/^Confirm new password\b/u).fill(newPassword)
    await page.getByRole('button', { name: 'Reset password', exact: true }).click()
    await expect.element(page.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible()
    expect(requests).toEqual([
      { url: '/api/v1/auth/password-recovery/email', body: { email: 'owner@example.test' } },
      { url: '/api/v1/auth/password-recovery/complete', body: { method: 'email', challenge, newPassword } },
    ])
  } finally { finish() }
})

test('allows another recovery discovery attempt after a transient error', async () => {
  let requests = 0
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async url => {
    expect(url).toBe('/api/v1/auth/providers')
    requests++
    if (requests === 1) return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
    return Response.json({ providers: ['password', 'magic-link'] })
  }))
  const dispose = mount('/admin/login?recovery=start')
  try {
    await expect.element(page.getByRole('alert')).toBeVisible()
    await expect.element(page.getByText('Password recovery is unavailable on this installation or browser.')).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Try again', exact: true }).click()
    await expect.element(page.getByRole('button', { name: 'Send reset link' })).toBeVisible()
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument()
    expect(requests).toBe(2)
  } finally { dispose() }
})

test('keeps the submitted password and recovery proof available after a failed save', async () => {
  let respond: (response: Response) => void = () => expect.unreachable('Expected the recovery request promise')
  const pending = new Promise<Response>(resolve => { respond = resolve })
  const submitted: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
    expect(url).toBe('/api/v1/auth/password-recovery/complete')
    submitted.push(JSON.parse(String(init?.body)) as unknown)
    return submitted.length === 1 ? pending : new Response(null, { status: 204 })
  }))
  const challenge = 'A'.repeat(43)
  const dispose = mount('/admin/login?recovery=email#' + challenge)
  try {
    const first = 'First synthetic recovery password'
    const second = 'Corrected synthetic recovery password'
    const password = page.getByLabelText(/^New password\b/u)
    const confirmation = page.getByLabelText(/^Confirm new password\b/u)
    const factor = page.getByLabelText('Authenticator app code (if required)')
    const reset = page.getByRole('button', { name: 'Reset password', exact: true })
    await password.fill(first)
    await confirmation.fill(first)
    await factor.fill('123456')
    await reset.click()
    await expect.element(reset).toBeDisabled()
    for (const control of [password, confirmation, factor]) await expect.element(control).toHaveAttribute('readonly')
    respond(Response.json({ code: 'plugin.unavailable' }, { status: 503 }))
    await expect.element(page.getByRole('alert')).toBeVisible()
    await expect.element(password).toHaveValue(first)
    await expect.element(confirmation).toHaveValue(first)
    await expect.element(factor).toHaveValue('123456')
    await password.fill(second)
    await confirmation.fill(second)
    await reset.click()
    await expect.element(page.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible()
    expect(submitted).toEqual([first, second].map(newPassword => ({ method: 'email', challenge, newPassword, totp: '123456' })))
  } finally { dispose() }
})

test('switches email recovery proofs and discards the previous password and factor input', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async url => url === '/api/v1/auth/providers'
    ? Response.json({ providers: ['password', 'magic-link'] }) : new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  const original = window.location.href
  const originalState = window.history.state
  const first = 'A'.repeat(43)
  const second = 'B'.repeat(42) + 'A'
  window.history.replaceState(null, '', '/admin/login?recovery=email#' + first)
  const dispose = mountLogin(<RoutedLogin />)
  try {
    const password = page.getByLabelText(/^New password\b/u)
    const confirmation = page.getByLabelText(/^Confirm new password\b/u)
    const factor = page.getByLabelText('Authenticator app code (if required)')
    await expect.poll(() => window.location.hash).toBe('')
    await password.fill('Previous synthetic password')
    await confirmation.fill('Previous synthetic password')
    await factor.fill('123456')
    window.location.hash = second
    await expect.element(password).toHaveValue('')
    await expect.element(confirmation).toHaveValue('')
    await expect.element(factor).toHaveValue('')
    await expect.poll(() => window.location.hash).toBe('')
    expect(fetch.mock.calls.filter(([url]) => url === '/api/v1/auth/password-recovery/complete')).toEqual([])

    const newPassword = 'Current synthetic password'
    await password.fill(newPassword)
    await confirmation.fill(newPassword)
    await page.getByRole('button', { name: 'Reset password', exact: true }).click()
    await expect.element(page.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible()
    const resets = fetch.mock.calls.filter(([url]) => url === '/api/v1/auth/password-recovery/complete')
    expect(resets).toHaveLength(1)
    expect(JSON.parse(String(resets[0]?.[1]?.body))).toEqual({ method: 'email', challenge: second, newPassword })

    window.history.back()
    await expect.element(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible()
    await expect.element(password).not.toBeInTheDocument()
  } finally { dispose(); window.history.replaceState(originalState, '', original) }
})

test('validates recovery password length in Unicode code points and sends the full accepted value', async () => {
  const challenge = 'A'.repeat(43)
  const submitted: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: ['password', 'magic-link'] })
    if (url === '/api/v1/auth/password-recovery/complete') submitted.push(JSON.parse(String(init?.body)))
    return new Response(null, { status: 204 })
  }))
  const dispose = mount('/admin/login?recovery=email#' + challenge)
  try {
    const password = page.getByLabelText(/^New password\b/u)
    const confirmation = page.getByLabelText(/^Confirm new password\b/u)
    const reset = page.getByRole('button', { name: 'Reset password', exact: true })
    for (const [value, message] of [
      ['😀'.repeat(4), 'Use at least 8 characters.'],
      ['😀'.repeat(1_025), 'Use at most 1024 characters.'],
    ] as const) {
      await password.fill(value)
      await confirmation.fill(value)
      await reset.click()
      await expect.element(page.getByText(message, { exact: true })).toBeVisible()
      expect(submitted).toEqual([])
    }
    const newPassword = '😀'.repeat(1_024)
    await password.fill(newPassword)
    await confirmation.fill(newPassword)
    await reset.click()
    await expect.element(page.getByRole('heading', { name: 'Password reset', exact: true })).toBeVisible()
    expect(submitted).toEqual([{ method: 'email', challenge, newPassword }])
  } finally { dispose() }
})

test('preserves a full Unicode password on first administrator setup', async () => {
  const submitted: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (_url, init) => {
    submitted.push(JSON.parse(String(init?.body)))
    return Response.json({ code: 'validation.password_context' }, { status: 422 })
  }))
  const dispose = mountLogin(<Setup destination="/admin/platform" publicUrl={window.location.origin} smtpSetupAvailable={false} />)
  try {
    await page.getByLabelText(/^Installation key\b/u).fill('A'.repeat(43))
    await page.getByLabelText(/^Name\b/u).fill('Setup fixture')
    await page.getByLabelText(/^Email address\b/u).fill('setup@example.test')
    const password = page.getByLabelText(/^Password\b/u)
    const confirmation = page.getByLabelText(/^Confirm password\b/u)
    const create = page.getByRole('button', { name: 'Create administrator' })
    for (const [value, message] of [
      ['😀'.repeat(4), 'Enter a password with at least eight characters.'],
      ['😀'.repeat(1_025), 'Use at most 1024 characters.'],
    ] as const) {
      await password.fill(value)
      await confirmation.fill(value)
      await create.click()
      await expect.element(page.getByText(message, { exact: true })).toBeVisible()
      expect(submitted).toEqual([])
    }

    const accepted = '😀'.repeat(1_024)
    await password.fill(accepted)
    await confirmation.fill(accepted)
    await create.click()
    await expect.poll(() => submitted).toEqual([expect.objectContaining({ password: accepted })])
  } finally { dispose() }
})

test.each([['oidc', 'oid'], ['saml', 'sam']] as const)('starts %s sign-in only when the user selects the provider', async (method, prefix) => {
  await page.viewport(390, 844)
  const id = `${prefix}_` + '0'.repeat(26)
  const starts: unknown[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: [] })
    if (url === `/api/v1/auth/${method}/providers?tenant=example-org`) return Response.json({ providers: [{ id, name: 'Example Work Account' }] })
    if (url === `/api/v1/auth/${method}/${id}/start`) {
      starts.push({ method: init?.method, body: JSON.parse(String(init?.body)) as unknown })
      return Response.json({ authorizationUrl: 'http://identity.example.test/' })
    }
    return Response.json({ providers: [] })
  }))
  const dispose = mount('/admin/login?tenant=example-org&returnTo=%2Fadmin%2Fforms')
  try {
    await expect.element(page.getByRole('textbox', { name: /Organization code/u })).toHaveValue('example-org')
    const provider = page.getByRole('button', { name: 'Example Work Account' })
    await expect.element(provider).toBeVisible()
    expect(starts).toEqual([])
    await provider.click()
    await expect.element(page.getByRole('alert')).toBeVisible()
    expect(starts).toEqual([{ method: 'POST', body: { tenant: 'example-org', returnTo: '/admin/forms' } }])
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { dispose() }
})

test('continues directly to work account providers without requesting a password', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async url => {
    if (url === '/api/v1/auth/oidc/providers?tenant=target') return Response.json({
      providers: [{ id: 'oid_' + '0'.repeat(26), name: 'Example work account' }],
    })
    if (url === '/api/v1/auth/saml/providers?tenant=target') return Response.json({ providers: [] })
    return Response.json({ code: 'unexpected.request' }, { status: 400 })
  }))
  const dispose = mount('/admin/login?mode=work&tenant=target&returnTo=%2Fadmin%2Ftasks')
  try {
    await expect.element(page.getByRole('heading', { name: 'Sign in with work account' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Example work account' })).toBeVisible()
    await expect.element(page.getByLabelText(/^Password\b/u)).not.toBeInTheDocument()
    await expect.element(page.getByRole('link', { name: 'Back to overview' })).toHaveAttribute('href', '/admin/')
  } finally { dispose() }
})

test.each([
  { method: 'oidc', prefix: 'oid', action: 'change organization', nextTenant: 'second-org' },
  { method: 'saml', prefix: 'sam', action: 'change organization', nextTenant: 'second-org' },
  { method: 'oidc', prefix: 'oid', action: 'close the picker', nextTenant: 'first-org' },
])('abandons pending $method navigation when users $action', async ({ method, prefix, action, nextTenant }) => {
  const providerId = `${prefix}_` + '0'.repeat(26)
  const starts: { tenant: string; returnTo: string; signal?: AbortSignal | null | undefined }[] = []
  let respond: (response: Response) => void = () => expect.unreachable('Expected the provider start promise')
  const pending = new Promise<Response>(resolve => { respond = resolve })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === `/api/v1/auth/${method}/${providerId}/start`) {
      const { tenant, returnTo } = JSON.parse(String(init?.body))
      starts.push({ tenant, returnTo, signal: init?.signal })
      return starts.length === 1 ? pending : Response.json({ authorizationUrl: 'https://identity.example.test/current' })
    }
    if (String(url).startsWith(`/api/v1/auth/${method}/providers?`)) {
      return Response.json({ providers: [{ id: providerId, name: 'Example work account' }] })
    }
    return Response.json({ providers: [] })
  }))
  const navigations: string[] = []
  function record(event: NavigateEvent) {
    const url = new URL(event.destination.url)
    if (url.hostname !== 'identity.example.test') return
    event.preventDefault()
    navigations.push(url.pathname)
  }
  window.navigation.addEventListener('navigate', record)
  const dispose = mount('/admin/login?tenant=first-org&returnTo=%2Fadmin%2Ftasks')
  try {
    const provider = page.getByRole('button', { name: 'Example work account' })
    await provider.click()
    await expect.poll(() => starts.length).toBe(1)
    const picker = page.getByRole('button', { name: 'Sign in with a work account' })
    if (action === 'close the picker') await picker.click()
    else await page.getByRole('textbox', { name: /Organization code/u }).fill(nextTenant)
    await expect.element(provider).not.toBeInTheDocument()
    respond(Response.json({ authorizationUrl: 'https://identity.example.test/abandoned' }))
    if (action === 'close the picker') await picker.click()
    else await page.getByRole('button', { name: 'Find sign-in options' }).click()
    await provider.click()
    await expect.poll(() => navigations.includes('/current')).toBe(true)
    expect(navigations).toEqual(['/current'])
    expect(starts).toMatchObject([
      { tenant: 'first-org', returnTo: '/admin/tasks', signal: { aborted: true } },
      { tenant: nextTenant, returnTo: '/admin/tasks', signal: { aborted: false } },
    ])
  } finally {
    window.navigation.removeEventListener('navigate', record)
    dispose()
  }
})

test.each([
  { ready: 'oidc', readyPrefix: 'oid', delayed: 'saml', delayedPrefix: 'sam' },
  { ready: 'saml', readyPrefix: 'sam', delayed: 'oidc', delayedPrefix: 'oid' },
])('keeps $ready available when $delayed discovery has not succeeded', async ({ ready, readyPrefix, delayed, delayedPrefix }) => {
  let respond: (response: Response) => void = () => expect.unreachable('Expected the work discovery promise')
  const pending = new Promise<Response>(resolve => { respond = resolve })
  const activeId = `${readyPrefix}_` + '0'.repeat(26)
  const readyPath = `/api/v1/auth/${ready}/providers?tenant=target`
  const delayedPath = `/api/v1/auth/${delayed}/providers?tenant=target`
  const startPath = `/api/v1/auth/${ready}/${activeId}/start`
  let delayedAttempts = 0
  const fetch = vi.fn<typeof globalThis.fetch>(async url => {
    if (url === readyPath) return Response.json({ providers: [{ id: activeId, name: 'Available work account' }] })
    if (url === delayedPath) {
      delayedAttempts++
      if (delayedAttempts === 1) return pending
      return Response.json({ providers: [{ id: `${delayedPrefix}_` + '0'.repeat(26), name: 'Recovered work account' }] })
    }
    return Response.json({ code: 'plugin.unavailable' }, { status: 503 })
  })
  vi.stubGlobal('fetch', fetch)
  const dispose = mount('/admin/login?mode=work&tenant=target&returnTo=%2Fadmin%2Ftasks')
  try {
    const available = page.getByRole('button', { name: 'Available work account' })
    await expect.element(available).toBeEnabled()
    respond(Response.json({ code: 'plugin.unavailable' }, { status: 503 }))
    const retry = page.getByRole('button', { name: 'Retry work account options' })
    await expect.element(retry).toBeVisible()
    await expect.element(available).toBeEnabled()
    await expect.element(page.getByText('Work account sign-in is unavailable for this organization.')).not.toBeInTheDocument()
    await retry.click()
    await expect.element(page.getByRole('button', { name: 'Recovered work account' })).toBeVisible()
    await expect.element(retry).not.toBeInTheDocument()
    expect(fetch.mock.calls.filter(([url]) => url === readyPath)).toHaveLength(1)
    await available.click()
    await expect.poll(() => fetch.mock.calls.filter(([url]) => url === startPath).map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { tenant: 'target', returnTo: '/admin/tasks' },
    ])
  } finally { dispose() }
})

test('offers another sign-in method and the security page from the verification view', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async input => {
    if (input === '/api/v1/auth/providers') return Response.json({ providers: ['password', 'magic-link'] })
    return Response.json({ providers: [] })
  }))
  const dispose = mount('/admin/login?verify=1&tenant=example-org&returnTo=%2Fadmin%2Ftasks')
  try {
    await expect.element(page.getByRole('heading', { name: 'Verify and sign in' })).toBeVisible()
    await expect.element(page.getByLabelText(/^Password\b/u)).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Account security' })).toHaveAttribute('href', '/admin/account/security')
    await expect.element(page.getByRole('link', { name: 'Sign in with an email link' }))
      .toHaveAttribute('href', '/admin/login?tenant=example-org&verify=1&mode=magic&returnTo=%2Fadmin%2Ftasks')
  } finally { dispose() }
})

test('preserves session renewal when switching to and from email sign-in', async () => {
  const requests: unknown[] = []
  const fetchSignIn = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/v1/auth/providers') return Response.json({ providers: ['password', 'magic-link'] })
    if (url === '/api/v1/auth/magic-link') {
      requests.push(JSON.parse(String(init?.body)) as unknown)
      return new Response(null, { status: 202 })
    }
    return Response.json({ providers: [] })
  })
  const legacyDestination = '&returnTo=%2Fadmin%2Ftasks%3Forganization%3Dexample-org%23open'
  const destination = '&returnTo=%2Fadmin%2Ftasks%3Forganization%3Dexample-org#returnTo=open'
  const signIn = '/admin/login?tenant=example-org&renew=1'
  const emailLink = signIn + '&mode=magic' + destination
  const recovery = signIn + '&recovery=start' + destination
  const account = 'owner@example.test'
  vi.stubGlobal('fetch', fetchSignIn)
  const dispose = mount(signIn + legacyDestination, account)
  try {
    await expect.element(page.getByRole('heading', { name: 'Sign in again' })).toBeVisible()
    const email = page.getByRole('textbox', { name: 'Email address' })
    await expect.element(email).toHaveValue(account)
    await email.fill('another@example.test')
    await expect.element(email).toHaveValue('another@example.test')
    await expect.element(page.getByRole('link', { name: 'Sign in with an email link' })).toHaveAttribute('href', emailLink)
    await expect.element(page.getByRole('link', { name: 'Forgot your password?' })).toHaveAttribute('href', recovery)
  } finally { dispose() }

  vi.stubGlobal('fetch', fetchSignIn)
  const closeEmail = mount(emailLink, account)
  try {
    await expect.element(page.getByRole('heading', { name: 'Sign in again' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Send link' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', signIn + destination)
    await page.getByRole('button', { name: 'Send link' }).click()
    await expect.poll(() => requests).toEqual([{ email: account, returnTo: '/admin/tasks?organization=example-org#open' }])
  } finally { closeEmail() }

  vi.stubGlobal('fetch', fetchSignIn)
  const closeRecovery = mount(recovery)
  try {
    await expect.element(page.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', signIn + destination)
  } finally { closeRecovery() }
})

test('keeps platform sign-in independent of an organization renewal marker', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async () => Response.json({ providers: ['password', 'magic-link'] })))
  const dispose = mount('/admin/login?renew=1&tenant=example-org&returnTo=%2Fadmin%2Fplatform', 'owner@example.test')
  try {
    await expect.element(page.getByRole('heading', { name: 'Platform administration' })).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Email address' })).toHaveValue('')
  } finally { dispose() }
})
