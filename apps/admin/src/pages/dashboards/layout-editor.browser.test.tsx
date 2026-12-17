import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, Dashboard } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import Dashboards from './index.js'

test('moves and resizes owner cards, rejects overlaps, and saves the grid across reloads', async () => {
  const previous = location.pathname + location.search + location.hash
  const id = 'dsh_00000000000000000000000001'
  const owner = 'usr_00000000000000000000000001'
  const now = '2026-12-03T08:30:00Z'
  const api = '/api/v1/dashboards/' + id
  history.replaceState(null, '', '/admin/dashboards/' + id)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const i18n = createAdminI18n('en')
  const profile: AccountProfile = { user: { id: owner, email: 'owner@example.test', name: 'Owner', locale: 'en', isPlatformAdmin: false },
    activeTenantId: 'tenant', permissions: { tenant: ['analytics:manage'], workspaces: {} }, memberships: [] }
  const render = (generation: number) => flushSync(() =>
    root.render(<I18nProvider i18n={i18n}><TenantScope profile={profile}><Dashboards key={generation} /></TenantScope></I18nProvider>))
  const cells = [{ widgetId: 'views', x: 0, y: 0, w: 4, h: 2 }, { widgetId: 'starts', x: 5, y: 0, w: 4, h: 2 }]
  let saved: Dashboard = { id, createdBy: owner, revision: '1', createdAt: now, updatedAt: now,
    definition: { name: 'Overview', visibility: { kind: 'private' }, layout: cells,
      widgets: cells.map(({ widgetId }) => ({ id: widgetId, type: 'analytics/count', config: { metric: widgetId } })) } }
  let conflict = true
  let writes = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname.startsWith(api + '/widgets/')) {
      return Response.json({ kind: 'metric', metric: url.pathname.endsWith('/views') ? 'views' : 'starts',
        title: 'Help requests', value: 42, from: '2026-11-03', to: '2026-12-02' })
    }
    expect(url.pathname).toBe(api)
    if (init?.method === 'PATCH') {
      writes++
      expect(new Headers(init.headers).get('If-Match')).toBe('"' + saved.revision + '"')
      if (conflict) {
        conflict = false
        saved = { ...saved, revision: '2' }
        return Response.json({ code: 'conflict.stale' }, { status: 409 })
      }
      const body: unknown = JSON.parse(String(init.body))
      const definition = { ...saved.definition, layout: [cells[0], { widgetId: 'starts', x: 5, y: 2, w: 5, h: 2 }] }
      expect(body).toEqual(definition)
      saved = { ...saved, revision: '3', definition }
    }
    return Response.json(saved, { headers: { ETag: '"' + saved.revision + '"' } })
  }))
  render(1)
  try {
    await page.getByRole('button', { name: 'Edit layout' }).click()
    const editor = page.getByRole('dialog', { name: 'Edit layout' })
    const first = editor.getByRole('button', { name: 'Move Views, card 1', exact: true })
    const second = editor.getByRole('button', { name: 'Move Started, card 2', exact: true })
    await first.click()
    await userEvent.keyboard('{ArrowLeft}')
    await expect.element(editor.getByRole('status')).toHaveTextContent('The card would overlap another card or go outside the grid.')
    await expect.element(editor.getByRole('button', { name: 'Save layout' })).toBeDisabled()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(editor.getByRole('status')).toHaveTextContent('Column 2, row 1. Width 4, height 2.')
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(editor.getByRole('status')).toHaveTextContent('The card would overlap another card or go outside the grid.')
    await userEvent.keyboard('{ArrowLeft}')
    const bounds = editor.getByTestId('dashboard-layout-grid').element().getBoundingClientRect()
    const handle = second.element().getBoundingClientRect()
    await second.dropTo(editor.getByTestId('dashboard-layout-grid'), {
      targetPosition: { x: handle.left + handle.width / 2 - bounds.left, y: handle.top + handle.height / 2 - bounds.top + 104 },
    })
    await expect.element(editor.getByRole('status')).toHaveTextContent('Column 6, row 3. Width 4, height 2.')
    await editor.getByRole('button', { name: 'Widen card' }).click()
    await expect.element(editor.getByRole('status')).toHaveTextContent('Column 6, row 3. Width 5, height 2.')
    expect(writes).toBe(0)
    await editor.getByRole('button', { name: 'Save layout' }).click()
    await expect.element(editor.getByRole('button', { name: 'Reload saved dashboard' })).toBeVisible()
    await expect.element(editor.getByRole('status')).toHaveTextContent('Column 6, row 3. Width 5, height 2.')
    await editor.getByRole('button', { name: 'Reload saved dashboard' }).click()
    await expect.element(editor.getByRole('button', { name: 'Save layout' })).toBeDisabled()
    await second.click()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}')
    await editor.getByRole('button', { name: 'Widen card' }).click()
    await editor.getByRole('button', { name: 'Save layout' }).click()
    await expect.element(editor).not.toBeInTheDocument()
    render(2)
    await page.getByRole('button', { name: 'Edit layout' }).click()
    await second.click()
    await userEvent.keyboard('{ArrowRight}')
    await expect.element(editor.getByRole('status')).toHaveTextContent('Column 7, row 3. Width 5, height 2.')
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', previous) }
})
