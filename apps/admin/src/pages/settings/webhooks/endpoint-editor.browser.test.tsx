import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, WebhookSettings } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import Webhooks from './index.js'

const profile: AccountProfile = {
  user: { id: 'editor', email: 'editor@example.test', name: 'Editor', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['webhooks:manage', 'forms:read'], workspaces: {} },
}
const path = '/api/v1/webhooks'
const timestamp = '2026-12-03T08:30:00Z'
const paused: WebhookSettings = {
  id: 'whk_fixture', name: 'New responses', url: 'https://receiver.example.test/events', events: ['submission.created'],
  formIds: ['frm_fixture'], status: 'paused', createdAt: timestamp, updatedAt: timestamp,
}

function mount(search: string, fetch: typeof globalThis.fetch) {
  const previous = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/settings/webhooks' + search)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', fetch)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <Webhooks />
  </TenantScope></I18nProvider>))
  return () => { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', previous) }
}

test('creates a scoped webhook, shows the signing key and activates the endpoint by keyboard', async () => {
  let endpoint = paused
  const secret = 'fixture_signing_key_value'
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === '/api/v1/forms') return Response.json({ items: [{
      id: 'frm_fixture', title: 'Workspace request', workspaceId: 'ws_fixture', slug: 'fixture', status: 'published',
      draftRev: 0, currentVersionId: 'fv_fixture', themeId: null, createdBy: 'usr_fixture', createdAt: timestamp, updatedAt: timestamp,
    }], nextCursor: null })
    expect(new Headers(init?.headers).get('x-wf-tenant')).toBe('tenant')
    if (init?.method === 'POST' && url.pathname === path) {
      expect(JSON.parse(String(init.body))).toEqual({ name: paused.name, url: paused.url, events: paused.events, formIds: paused.formIds })
      expect(new Headers(init.headers).get('idempotency-key')).toBeTruthy()
      return Response.json({ webhook: endpoint, secret }, { status: 201, headers: { ETag: '"paused"' } })
    }
    expect(url.pathname).toBe(path + '/whk_fixture')
    if (init?.method === 'PATCH') {
      expect(new Headers(init.headers).get('if-match')).toBe('"paused"')
      expect(JSON.parse(String(init.body))).toEqual({ status: 'active' })
      endpoint = { ...endpoint, status: 'active' }
    }
    return Response.json(endpoint, { headers: { ETag: '"active"' } })
  })
  const unmount = mount('?new=1', request)
  try {
    await page.getByRole('textbox', { name: 'Endpoint name' }).fill(paused.name)
    const url = page.getByRole('textbox', { name: 'HTTPS endpoint URL' })
    await url.fill('http://receiver.example.test/events')
    await expect.element(page.getByText('Enter an HTTPS URL without credentials or a fragment.', { exact: true })).toBeVisible()
    await url.fill(paused.url)
    const responseEvent = page.getByRole('checkbox', { name: 'Response received' }).element()
    if (responseEvent instanceof HTMLElement) responseEvent.focus()
    await userEvent.keyboard(' ')
    await page.getByRole('radio', { name: 'Selected forms' }).click()
    await page.getByRole('button', { name: 'Forms', exact: true }).click()
    await page.getByRole('menuitemcheckbox', { name: 'Workspace request' }).click()
    await userEvent.keyboard('{Escape}')
    await page.getByRole('button', { name: 'New endpoint' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Webhook ID' })).toHaveValue(paused.id)
    await expect.element(page.getByRole('textbox', { name: 'Webhook secret' })).toHaveValue(secret)
    const activate = page.getByRole('button', { name: 'Activate endpoint' }).element()
    if (activate instanceof HTMLElement) activate.focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByText('Active', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Done' }).click()
    await expect.element(page.getByRole('button', { name: 'Pause endpoint' })).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Webhook secret' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('textbox', { name: 'Webhook ID' })).toHaveValue(paused.id)
  } finally { unmount() }
})

test('reloads endpoint settings after a revision conflict', async () => {
  let record = paused
  const request = vi.fn<typeof globalThis.fetch>(async (_input, init) => {
    if (init?.method === 'GET') return Response.json(record, { headers: { ETag: '"current"' } })
    record = { ...paused, name: 'Changed elsewhere', status: 'active' }
    return Response.json({ code: 'conflict.stale' }, { status: 409 })
  })
  const unmount = mount('?endpoint=whk_fixture', request)
  try {
    await page.getByRole('button', { name: 'Activate endpoint' }).click()
    await page.getByRole('button', { name: 'Reload settings' }).click()
    await expect.element(page.getByRole('heading', { name: 'Changed elsewhere' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Pause endpoint' })).toBeVisible()
  } finally { unmount() }
})

test('opens a failed delivery and confirms a separate redelivery', async () => {
  const endpoint = path + '/whk_fixture'
  const history = endpoint + '/deliveries'
  const latest = {
    id: 'dlv_original', eventId: 'evt_fixture', eventType: 'submission.created', formId: 'frm_fixture',
    status: 'dead', attemptCount: 2, createdAt: timestamp, nextAttemptAt: null, replayOf: null,
  }
  const replay = { ...latest, id: 'dlv_replay', status: 'pending', attemptCount: 0, replayOf: latest.id }
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === endpoint) return Response.json({ ...paused, status: 'active' }, { headers: { ETag: '"active"' } })
    if (url.pathname === history) return Response.json({ items: [latest], nextCursor: null })
    if (url.pathname.endsWith('/redeliver')) {
      expect(init?.method).toBe('POST')
      expect(url.pathname).toBe(history + '/dlv_original/redeliver')
      expect(new Headers(init?.headers).get('idempotency-key')).toBeTruthy()
      return Response.json(replay, { status: 202 })
    }
    if (url.pathname === history + '/dlv_replay') return Response.json({ delivery: replay, attempts: [] })
    expect(url.pathname).toBe(history + '/dlv_original')
    return Response.json({ delivery: latest, attempts: [
      { attempt: 1, outcome: 'http_error', statusCode: 503, elapsedMs: 14, startedAt: timestamp },
      { attempt: 2, outcome: 'network_error', statusCode: null, elapsedMs: 33, startedAt: timestamp },
    ] })
  })
  const unmount = mount('?endpoint=whk_fixture&view=deliveries', request)
  try {
    await page.getByText('Response received', { exact: true }).click()
    await expect.element(page.getByText('HTTP 503', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Network error', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Send again', exact: true }).click()
    const confirm = page.getByRole('alertdialog').getByRole('button', { name: 'Queue delivery', exact: true }).element()
    if (confirm instanceof HTMLElement) confirm.focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByText('Queued', { exact: true })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'View original delivery' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Send again', exact: true })).not.toBeInTheDocument()
  } finally { unmount() }
})
