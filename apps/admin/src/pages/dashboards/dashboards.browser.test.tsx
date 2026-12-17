import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, Dashboard } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import Dashboards from './index.js'

const userId = 'usr_00000000000000000000000001'
const otherId = 'usr_00000000000000000000000002'
const dashboardId = 'dsh_00000000000000000000000001'
const workspaceId = 'ws_00000000000000000000000001'
const formId = 'frm_00000000000000000000000001'
const base = '/api/v1/dashboards'
const createdAt = '2026-12-03T08:30:00Z'
const profile: AccountProfile = {
  user: { id: userId, email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['analytics:manage', 'forms:read'], workspaces: {} },
}

test('creates a private dashboard, saves role sharing and preserves edits when a write conflicts', async () => {
  const previous = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/dashboards')
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const i18n = createAdminI18n('en')
  const render = (manager: AccountProfile) => flushSync(() =>
    root.render(<I18nProvider i18n={i18n}><TenantScope profile={manager}><Dashboards /></TenantScope></I18nProvider>))
  const initial = { name: 'Support overview', widgets: [], layout: [], visibility: { kind: 'private' } } as const
  let saved: Dashboard | undefined
  let tag = '"initial"'
  let stale = false
  let widgetId = ''
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    if (url.pathname === '/api/v1/forms') {
      expect(url.searchParams.get('status')).toBe('published')
      return Response.json({ items: [{ id: formId, workspaceId, title: 'Help requests', slug: 'help', status: 'published',
        draftRev: 1, currentVersionId: 'version', themeId: null, createdBy: userId, createdAt, updatedAt: createdAt }], nextCursor: null })
    }
    if (url.pathname === base + '/options') {
      return Response.json({ items: url.searchParams.get('kind') === 'roles' ? [{ id: 'admin', name: 'Administrator' }]
        : [{ id: workspaceId, name: 'Support' }], nextCursor: null })
    }
    if (url.pathname === base) {
      if (init?.method !== 'POST') {
        return Response.json({ items: saved ? [{ id: dashboardId, name: saved.definition.name, visibility: saved.definition.visibility,
          createdBy: userId, createdAt, updatedAt: createdAt, revision: saved.revision }] : [], nextCursor: null })
      }
      expect(headers.get('Idempotency-Key')).toBeTruthy()
      expect(JSON.parse(String(init.body))).toEqual(initial)
      saved = { id: dashboardId, definition: { ...initial, layout: [], widgets: [] }, createdBy: userId, revision: '1', createdAt, updatedAt: createdAt }
      return Response.json(saved, { status: 201, headers: { ETag: tag } })
    }
    if (widgetId && url.pathname === base + '/' + dashboardId + '/widgets/' + widgetId) {
      return Response.json({ kind: 'metric', metric: 'submissions', title: 'Help requests', value: 42, from: '2026-11-03', to: '2026-12-02' })
    }
    expect(url.pathname).toBe(base + '/' + dashboardId)
    if (!saved) throw new Error('Expected dashboard creation')
    if (init?.method === 'PATCH') {
      expect(headers.get('If-Match')).toBe(tag)
      if (stale) {
        saved = { ...saved, revision: '4' }
        tag = '"remote"'
        return Response.json({ code: 'conflict.stale' }, { status: 409 })
      }
      const body: unknown = JSON.parse(String(init.body))
      if (tag === '"initial"') {
        expect(body).toMatchObject({ name: initial.name, visibility: initial.visibility,
          widgets: [{ id: expect.any(String), type: 'analytics/count', config: { formId, metric: 'submissions' } }],
          layout: [{ widgetId: expect.any(String), x: 0, y: 0, w: 4, h: 2 }],
        })
        const definition = body as Dashboard['definition']
        widgetId = definition.widgets[0]?.id ?? expect.unreachable('Expected the new metric')
        expect(definition.layout[0]?.widgetId).toBe(widgetId)
        saved = { ...saved, revision: '2', definition }
        tag = '"metric"'
        return Response.json(saved, { headers: { ETag: tag } })
      }
      const definition = { ...saved.definition, name: 'Support metrics', visibility: { kind: 'roles', roleKeys: ['admin'] } as const, workspaceId }
      expect(body).toEqual(definition)
      saved = { ...saved, revision: '3', definition: { ...definition, visibility: { ...definition.visibility, roleKeys: ['admin'] } } }
      tag = '"updated"'
    }
    return Response.json(saved, { headers: { ETag: tag } })
  }))
  render(profile)
  try {
    await page.getByRole('button', { name: 'New dashboard' }).click()
    await page.getByRole('textbox', { name: 'Dashboard name' }).fill('Support overview')
    await page.getByRole('button', { name: 'Create dashboard' }).click()
    await expect.element(page.getByRole('heading', { name: 'Support overview' })).toBeVisible()
    await page.getByRole('button', { name: 'Add metric' }).click()
    const metric = page.getByRole('dialog', { name: 'Add metric' })
    await metric.getByRole('combobox', { name: 'Source form' }).click()
    await page.getByRole('option', { name: 'Help requests' }).click()
    await metric.getByRole('button', { name: 'Add metric' }).click()
    await expect.element(page.getByText('42', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Help requests', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Dashboard settings' }).click()
    await page.getByRole('textbox', { name: 'Dashboard name' }).fill('Support metrics')
    await page.getByRole('combobox', { name: 'Workspace' }).click()
    await page.getByRole('option', { name: 'Support' }).click()
    await page.getByRole('radio', { name: 'Selected roles' }).click()
    await page.getByRole('checkbox', { name: 'Administrator' }).click()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('heading', { name: 'Support metrics' })).toBeVisible()
    stale = true
    await page.getByRole('button', { name: 'Dashboard settings' }).click()
    await page.getByRole('textbox', { name: 'Dashboard name' }).fill('Unsaved updates')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('button', { name: 'Reload saved dashboard' })).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Dashboard name' })).toHaveValue('Unsaved updates')
    await page.getByRole('button', { name: 'Reload saved dashboard' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Dashboard name' })).toHaveValue('Support metrics')
    await page.getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('link', { name: 'Dashboards', exact: true }).click()
    await page.getByRole('link', { name: /Support metrics/ }).click()
    render({ ...profile, user: { ...profile.user, id: otherId } })
    await expect.element(page.getByRole('heading', { name: 'Support metrics' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Dashboard settings' })).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Edit layout' })).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', previous) }
})
