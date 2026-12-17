import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, Dashboard } from '@wrongform/sdk'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ApiProvider, TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import Dashboards from '../dashboards/index.js'
import { AskPanel } from './ask-panel.js'

const formId = 'frm_0123456789ABCDEFGHJKMNPQRS'
const example = 'How many responses are in each status?'
const report = {
  title: 'Responses by status', chart: 'bar',
  columns: [{ key: 'status', label: 'Status', role: 'dimension' }, { key: 'total', label: 'Total', role: 'metric' }],
  rows: [{ status: 'New', total: 12 }, { status: 'In review', total: 5 }], suppressed: true,
}
const result = { ...report, answer: 'Twelve responses are new.' }
function mount() {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <AskPanel formId={formId} />
  </ApiProvider></I18nProvider>))
  return () => { root.unmount(); host.remove() }
}

test('asks from the inbox, switches from the chart to its accessible table, and restores focus', async () => {
  await page.viewport(390, 844)
  const fetcher = vi.fn<typeof globalThis.fetch>(async () => Response.json(result))
  vi.stubGlobal('fetch', fetcher)
  const dispose = mount()
  try {
    const trigger = page.getByRole('button', { name: 'Ask about responses' })
    trigger.element().focus()
    await userEvent.keyboard('{Enter}')
    const dialog = page.getByRole('dialog', { name: 'Ask about responses' })
    await dialog.getByRole('button', { name: example }).click()
    await expect.element(dialog.getByRole('textbox', { name: 'Question' })).toHaveValue(example)
    await dialog.getByRole('button', { name: 'Ask' }).click()
    await expect.element(dialog.getByText('Twelve responses are new.')).toBeVisible()
    await expect.element(dialog.getByText('Small groups were omitted.')).toBeVisible()
    await expect.element(dialog.getByRole('img', { name: 'Responses by status' })).toBeVisible()
    await dialog.getByRole('tab', { name: 'Table' }).click()
    await expect.element(dialog.getByRole('table', { name: 'Responses by status' })).toBeVisible()
    await expect.element(dialog.getByRole('cell', { name: '12' })).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    expect(dialog.element().getBoundingClientRect().right).toBeLessThanOrEqual(390)
    expect(fetcher.mock.calls).toHaveLength(1)
    const [url, options] = fetcher.mock.calls[0] ?? []
    expect(new URL(String(url), location.origin).pathname).toBe(`/api/v1/forms/${formId}/ai/ask`)
    expect(JSON.parse(String(options?.body))).toEqual({ question: example })
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.element(trigger).toHaveFocus()
  } finally { dispose(); vi.unstubAllGlobals() }
})

test('aborts a question when the panel closes and falls back to a table for an unavailable chart', async () => {
  let signal: AbortSignal | undefined
  let calls = 0
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (_, init) => {
    if (++calls === 1) {
      signal = init?.signal ?? undefined
      return new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(signal?.reason), { once: true }))
    }
    return Response.json({ ...result, chart: 'pie', rows: [{ status: 'New', total: null }] })
  }))
  const dispose = mount()
  try {
    const open = page.getByRole('button', { name: 'Ask about responses' })
    await open.click()
    const dialog = page.getByRole('dialog', { name: 'Ask about responses' })
    await dialog.getByRole('textbox', { name: 'Question' }).fill(example)
    await dialog.getByRole('button', { name: 'Ask' }).click()
    await expect.poll(() => signal?.aborted).toBe(false)
    await userEvent.keyboard('{Escape}')
    expect(signal?.aborted).toBe(true)
    await open.click()
    await dialog.getByRole('textbox', { name: 'Question' }).fill(example)
    await dialog.getByRole('button', { name: 'Ask' }).click()
    await expect.element(dialog.getByRole('table', { name: 'Responses by status' })).toBeVisible()
    await expect.element(dialog.getByRole('img')).not.toBeInTheDocument()
  } finally { dispose(); vi.unstubAllGlobals() }
})

test('pins an answered question to an owned dashboard and opens its current masked chart', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const i18n = createAdminI18n('en')
  const previous = location.pathname + location.search + location.hash
  const userId = 'usr_00000000000000000000000001'
  const dashboardId = 'dsh_00000000000000000000000001'
  const workspaceId = 'ws_00000000000000000000000001'
  const now = '2026-12-10T09:00:00Z'
  const dashboardApi = '/api/v1/dashboards'
  const current = dashboardApi + '/' + dashboardId
  const pin = { keyVersion: 1, ciphertext: 'sealed_plan' }
  const profile: AccountProfile = {
    user: { id: userId, email: 'owner@example.test', name: 'Owner', locale: 'en', isPlatformAdmin: false },
    activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['analytics:manage', 'ai:use'], workspaces: {} },
  }
  let definition: Dashboard['definition'] = { name: 'Support overview', workspaceId, visibility: { kind: 'private' }, widgets: [], layout: [] }
  const render = (screen: React.ReactNode) => flushSync(() =>
    root.render(<I18nProvider i18n={i18n}><TenantScope profile={profile}>{screen}</TenantScope></I18nProvider>))
  const questions = vi.fn()
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === '/api/v1/forms/' + formId + '/ai/ask') {
      questions()
      return Response.json({ ...result, pin })
    }
    if (url.pathname === dashboardApi) {
      const item = { id: dashboardId, name: definition.name, workspaceId, visibility: definition.visibility,
        createdBy: userId, revision: '1', createdAt: now, updatedAt: now }
      return Response.json({ items: [item,
        { ...item, name: 'Someone else’s dashboard', id: 'dsh_00000000000000000000000002', createdBy: 'usr_00000000000000000000000002' },
        { ...item, name: 'Another workspace', id: 'dsh_00000000000000000000000003', workspaceId: 'ws_00000000000000000000000002' },
      ], nextCursor: null })
    }
    if (url.pathname === current) {
      if (init?.method === 'PATCH') {
        expect(new Headers(init.headers).get('If-Match')).toBe('"dashboard"')
        const updated = JSON.parse(String(init.body)) as Dashboard['definition']
        expect(updated.widgets).toEqual([{ id: expect.any(String), type: 'analytics/ask', config: { formId, pin } }])
        expect(updated.layout).toEqual([{ widgetId: updated.widgets[0]?.id, x: 0, y: 0, w: 8, h: 5 }])
        definition = updated
      }
      return Response.json({ id: dashboardId, definition, createdBy: userId, revision: '1', createdAt: now, updatedAt: now },
        { headers: { ETag: '"dashboard"' } })
    }
    if (url.pathname.startsWith(current + '/widgets/')) {
      return Response.json({ ...report, kind: 'ask', question: example, formTitle: 'Support requests', rows: [{ status: 'New', total: 13 }] })
    }
    throw new Error('Unexpected request to ' + url.pathname)
  }))
  try {
    render(<AskPanel formId={formId} workspaceId={workspaceId} />)
    await page.getByRole('button', { name: 'Ask about responses' }).click()
    const dialog = page.getByRole('dialog', { name: 'Ask about responses' })
    await dialog.getByRole('button', { name: example }).click()
    await dialog.getByRole('button', { name: 'Ask' }).click()
    await dialog.getByRole('button', { name: 'Pin to dashboard' }).click()
    const select = dialog.getByRole('combobox', { name: 'Dashboard', exact: true })
    await select.click()
    await expect.element(page.getByRole('option', { name: 'Someone else’s dashboard' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('option', { name: 'Another workspace' })).not.toBeInTheDocument()
    await page.getByRole('option', { name: 'Support overview' }).click()
    await dialog.getByRole('button', { name: 'Pin to dashboard' }).click()
    await dialog.getByRole('link', { name: 'Open dashboard' }).click()
    render(<Dashboards />)
    await expect.element(page.getByRole('heading', { name: example })).toBeVisible()
    await expect.element(page.getByRole('img', { name: result.title })).toBeVisible()
    await page.getByRole('tab', { name: 'Table' }).click()
    await expect.element(page.getByRole('cell', { name: '13' })).toBeVisible()
    await expect.element(page.getByText('Small groups were omitted.')).toBeVisible()
    expect(questions).toHaveBeenCalledOnce()
  } finally {
    root.unmount()
    host.remove()
    vi.unstubAllGlobals()
    history.replaceState(null, '', previous)
  }
})
