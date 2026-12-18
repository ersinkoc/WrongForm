import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { GoogleSheetsSettings } from './google-sheets.js'

const base = '/api/v1/tenant/google-sheets'
const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'first', memberships: [], permissions: { tenant: ['tenant:manage'], workspaces: {} },
}
const consent = 'https://accounts.google.com/o/oauth2/v2/auth?state=fixture'
const spreadsheetId = 'expense-sheet'

function mount(request: typeof globalThis.fetch, search = '') {
  const host = document.createElement('main')
  const original = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/settings/plugins' + search)
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  const navigate = vi.fn<(url: string) => void>()
  const i18n = createAdminI18n('en')
  function render(account: AccountProfile) {
    flushSync(() => root.render(<I18nProvider i18n={i18n}><TenantScope profile={account}>
      <GoogleSheetsSettings navigate={navigate} />
    </TenantScope></I18nProvider>))
  }
  render(profile)
  return { navigate, render, close() { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', original) } }
}

test('validates the spreadsheet link and starts Google consent for the active organization', async () => {
  await page.viewport(390, 844)
  const request = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(new Headers(init?.headers).get('x-wf-tenant')).toBe('first')
    if (url === base) return Response.json({ connected: false, spreadsheetId: null })
    expect(url).toBe(base + '/authorize')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({ spreadsheetId })
    return Response.json({ authorizationUrl: consent })
  })
  const fixture = mount(request)
  try {
    await page.getByRole('button', { name: 'Connect Google Sheets' }).click()
    const dialog = page.getByRole('dialog', { name: 'Connect Google Sheets' })
    const file = dialog.getByRole('textbox', { name: 'Spreadsheet link or ID' })
    const submit = dialog.getByRole('button', { name: 'Continue with Google' })
    await file.fill('https://example.test/spreadsheets/d/' + spreadsheetId + '/edit')
    await submit.click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Enter a Google Sheets link or a valid spreadsheet ID.')
    expect(fixture.navigate).not.toHaveBeenCalled()
    await file.fill('https://docs.google.com/spreadsheets/u/0/d/' + spreadsheetId + '/edit#gid=17')
    await submit.click()
    await expect.poll(() => fixture.navigate.mock.calls).toEqual([[consent]])
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { fixture.close() }
})

test('shows available tabs after consent and clears the previous organization’s file on switch', async () => {
  let finishSecond = () => {}
  const second = new Promise<Response>(resolve => { finishSecond = () => resolve(Response.json({ connected: false, spreadsheetId: null })) })
  const request = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (new Headers(init?.headers).get('x-wf-tenant') === 'second') return second
    if (url === base) return Response.json({ connected: true, spreadsheetId })
    expect(url).toBe(base + '/tabs')
    return Response.json({ spreadsheetId, title: 'Expense register', tabs: [{ sheetId: 17, title: 'February', rowCount: 20, columnCount: 5 }] })
  })
  const fixture = mount(request, '?sheets=cancelled')
  try {
    await expect.element(page.getByRole('alert')).toHaveTextContent('Google authorization was cancelled.')
    await expect.element(page.getByRole('link', { name: 'Expense register' })).toHaveAttribute('href', 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit')
    await expect.element(page.getByRole('link', { name: 'February' })).toHaveAttribute('href', 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit#gid=17')
    fixture.render({ ...profile, activeTenantId: 'second' })
    await expect.element(page.getByRole('link', { name: 'Expense register' })).not.toBeInTheDocument()
    finishSecond()
    await expect.element(page.getByRole('button', { name: 'Connect Google Sheets' })).toBeVisible()
  } finally { fixture.close() }
})

test('hides the integration when it is disabled or the member cannot manage the organization', async () => {
  const request = vi.fn<typeof globalThis.fetch>(async () => Response.json({ code: 'http.not_found' }, { status: 404 }))
  const fixture = mount(request)
  try {
    await expect.poll(() => request.mock.calls.length).toBe(1)
    await expect.element(page.getByRole('heading', { name: 'Google Sheets' })).not.toBeInTheDocument()
    fixture.render({ ...profile, permissions: { tenant: ['plugins:read'], workspaces: {} } })
    expect(request).toHaveBeenCalledTimes(1)
  } finally { fixture.close() }
})

test('abandons pending authorization when the manager switches organizations', async () => {
  let finish = () => {}
  let signal: AbortSignal | null | undefined
  const authorization = new Promise<Response>(resolve => { finish = () => resolve(Response.json({ authorizationUrl: consent })) })
  const request = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === base) return Response.json({ connected: false, spreadsheetId: null })
    expect(url).toBe(base + '/authorize')
    signal = init?.signal
    return authorization
  })
  const fixture = mount(request)
  try {
    await page.getByRole('button', { name: 'Connect Google Sheets' }).click()
    await page.getByRole('textbox', { name: 'Spreadsheet link or ID' }).fill(spreadsheetId)
    await page.getByRole('button', { name: 'Continue with Google' }).click()
    await expect.poll(() => signal?.aborted).toBe(false)
    fixture.render({ ...profile, activeTenantId: 'second' })
    await expect.poll(() => signal?.aborted).toBe(true)
    finish()
    await expect.element(page.getByRole('button', { name: 'Connect Google Sheets' })).toBeVisible()
    expect(fixture.navigate).not.toHaveBeenCalled()
  } finally { fixture.close() }
})
