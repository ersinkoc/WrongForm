import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, Dashboard } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import FormInbox from '../inbox/list.js'
import Dashboards from './index.js'

const userId = 'usr_00000000000000000000000001'
const otherId = 'usr_00000000000000000000000002'
const dashboardId = 'dsh_00000000000000000000000001'
const workspaceId = 'ws_00000000000000000000000001'
const formId = 'frm_00000000000000000000000001'
const fieldId = 'nd_01'
const workflowId = 'wfl_00000000000000000000000001'
const viewId = 'svw_00000000000000000000000001'
const responseId = 'sub_00000000000000000000000031'
const choiceCounts = [{ label: 'Normal', count: 29 }, { label: 'High', count: 8 }, { label: 'Critical', count: null }, { label: 'Other', count: null }]
const base = '/api/v1/dashboards'
const createdAt = '2026-12-03T08:30:00Z'
const profile: AccountProfile = {
  user: { id: userId, email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['analytics:manage', 'forms:read'], workspaces: {} },
}
const sourceForm = { id: formId, workspaceId, title: 'Help requests', slug: 'help', status: 'published',
  draftRev: 1, currentVersionId: 'version', themeId: null, createdBy: userId, createdAt, updatedAt: createdAt }

test('creates dashboard widgets, saves role sharing and preserves edits when a write conflicts', async () => {
  const previous = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/dashboards')
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const i18n = createAdminI18n('en')
  const render = (manager: AccountProfile, Page = Dashboards) => flushSync(() =>
    root.render(<I18nProvider i18n={i18n}><TenantScope profile={manager}><Page /></TenantScope></I18nProvider>))
  const initial = { name: 'Support overview', widgets: [], layout: [], visibility: { kind: 'private' } } as const
  let saved: Dashboard | undefined
  let tag = '"initial"'
  let stale = false
  let conflictOnWidget = false
  let occupied: Dashboard['definition']['layout'][number] | undefined
  const widgetApi = base + '/' + dashboardId + '/widgets/'
  const formApi = '/api/v1/forms/' + formId
  const view = { id: viewId, formId, name: 'Pending reviews', visibility: 'shared',
    query: { columns: ['status'], filter: { field: 'status', op: 'eq', value: 'new' } }, revision: 1, createdAt, updatedAt: createdAt }
  const inboxRequests: URL[] = []
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    if (url.pathname === '/api/v1/forms') {
      expect(url.searchParams.get('status')).toBe('published')
      return Response.json({ items: [sourceForm], nextCursor: null })
    }
    if (url.pathname === '/api/v1/forms/' + formId + '/analytics/responses') {
      return Response.json({ version: 3, fields: [{ id: 'nd_02', label: 'Team' }, { id: fieldId, label: 'Urgency' }],
        distribution: { fieldId: 'nd_02', multiple: false, choices: choiceCounts } })
    }
    if (url.pathname === '/api/v1/forms/' + formId + '/analytics/workflows') {
      return Response.json({ items: [{ id: 'wfl_00000000000000000000000002', name: 'Triage', version: 1 },
        { id: workflowId, name: 'Escalation review', version: 2 }] })
    }
    if (url.pathname === formApi + '/views') return Response.json({ items: [view], nextCursor: null })
    if (url.pathname === formApi + '/views/' + viewId) return Response.json(view, { headers: { ETag: '"view"' } })
    if (url.pathname === formApi + '/inbox-actions') return Response.json({ items: [] })
    if (url.pathname === formApi + '/submissions') {
      inboxRequests.push(url)
      return Response.json({ form: { id: formId, title: 'Help requests', workspaceId, statuses: [] }, latestNumber: 31,
        nextCursor: null, fields: [{ field: 'number', kind: 'number' }, { field: 'status', kind: 'text' }],
        items: [{ id: responseId, formId, number: 31, status: 'new', version: 1, versionId: 'fv_00000000000000000000000001',
          createdAt, updatedAt: createdAt, assigneeId: null, tags: [], respondentEmail: null, cells: {}, truncatedColumns: [],
          meta: { locale: null, country: null, device: null, source: null } }] })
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
    if (url.pathname.startsWith(widgetApi)) {
      const widgets: readonly { readonly id: string; readonly type: string; readonly config?: unknown }[] = saved?.definition.widgets ?? []
      const widget = widgets.find(item => url.pathname === widgetApi + item.id)
      const period = { title: 'Help requests', from: '2026-11-03', to: '2026-12-02' }
      if (widget?.type === 'analytics/count') return Response.json({ kind: 'metric', metric: 'submissions', value: 42, ...period })
      if (widget?.type === 'analytics/trend') {
        const points = Array.from({ length: 30 }, (_, index) => ({
          day: new Date(Date.parse(period.from) + index * 86_400_000).toISOString().slice(0, 10), value: index === 29 ? 42 : 0,
        }))
        return Response.json({ kind: 'series', metric: 'submissions', points, ...period })
      }
      if (widget?.type === 'analytics/funnel') return Response.json({ kind: 'funnel', totals: { views: 160, starts: 80, submissions: 42 }, ...period })
      if (widget?.type === 'analytics/distribution') {
        return Response.json({ kind: 'distribution', title: 'Help requests', fieldLabel: 'Urgency', fieldId, version: 3, chart: 'pie',
          multiple: false, choices: choiceCounts })
      }
      if (widget?.type === 'analytics/workflow') {
        return Response.json({ kind: 'workflow', title: 'Help requests', name: 'Escalation review', version: 2,
          from: '2026-11-26T08:30:00Z', asOf: createdAt, steps: [
            { id: 'st_review', name: 'Review escalation', completed: 8, measured: 8, averageMs: 180_000, medianMs: 120_000,
              approved: 5, rejected: 3, deadlines: 9, breaches: 2, waiting: 1, waitingUnderHour: 1, waitingUnderDay: 0, waitingDayOrMore: 0 },
          ] })
      }
      if (widget?.type === 'analytics/saved-view') {
        return Response.json({ kind: 'saved-view', title: 'Help requests', name: 'Pending reviews', formId, viewId, statuses: [], hasMore: false,
          columns: [{ field: 'number', kind: 'number' }, { field: 'status', kind: 'text' }],
          rows: [{ id: responseId, number: 31, cells: { number: 31, status: 'new' }, truncatedColumns: [] }] })
      }
      return Response.json({ code: 'dashboard.widget.not_found' }, { status: 404 })
    }
    expect(url.pathname).toBe(base + '/' + dashboardId)
    if (!saved) throw new Error('Expected dashboard creation')
    if (init?.method === 'PATCH') {
      expect(headers.get('If-Match')).toBe(tag)
      if (stale) {
        saved = { ...saved, revision: String(Number(saved.revision) + 1) }
        tag = '"remote"'
        return Response.json({ code: 'conflict.stale' }, { status: 409 })
      }
      const body: unknown = JSON.parse(String(init.body))
      const updated = body as Dashboard['definition']
      if (updated.widgets.length > saved.definition.widgets.length) {
        if (conflictOnWidget) {
          conflictOnWidget = false
          const first = saved.definition.layout[0] ?? expect.unreachable('Expected an existing widget')
          const target = updated.layout.at(-1) ?? expect.unreachable('Expected a new widget placement')
          occupied = { ...first, x: target.x, y: target.y }
          saved = { ...saved, revision: String(Number(saved.revision) + 1),
            definition: { ...saved.definition, layout: [occupied, ...saved.definition.layout.slice(1)] } }
          tag = '"remote-widget"'
          return Response.json({ code: 'conflict.stale' }, { status: 409 })
        }
        const added = saved.definition.widgets.length
        const type = ['count', 'trend', 'funnel', 'distribution', 'workflow', 'saved-view'][added] ?? expect.unreachable('Unexpected widget')
        const widget = updated.widgets.at(-1) ?? expect.unreachable('Expected the new widget')
        const config = type === 'distribution' ? { formId, fieldId, version: 3, chart: 'pie' }
          : type === 'workflow' ? { formId, workflowId, version: 2, days: 7 }
          : type === 'saved-view' ? { formId, viewId }
          : type === 'funnel' ? { formId } : { formId, metric: 'submissions' }
        expect(widget).toEqual({ id: expect.any(String), type: 'analytics/' + type, config })
        const size = type === 'count' ? { w: 4, h: 2 } : type === 'workflow' || type === 'saved-view' ? { w: 8, h: 5 } : { w: 6, h: 4 }
        expect(updated.layout.at(-1)).toMatchObject({ widgetId: widget.id, ...size })
        expect(updated.layout.slice(0, -1)).toEqual(saved.definition.layout)
        expect(updated.widgets.slice(0, -1)).toEqual(saved.definition.widgets)
        if (type === 'distribution' && occupied) {
          expect(updated.layout.at(-1)).not.toMatchObject({ x: occupied.x, y: occupied.y })
        }
        const revision = String(Number(saved.revision) + 1)
        saved = { ...saved, revision, definition: updated }
        tag = '"' + revision + '"'
        return Response.json(saved, { headers: { ETag: tag } })
      }
      const definition = { ...saved.definition, name: 'Support metrics', visibility: { kind: 'roles', roleKeys: ['admin'] } as const, workspaceId }
      expect(body).toEqual(definition)
      saved = { ...saved, revision: String(Number(saved.revision) + 1), definition: { ...definition, visibility: { ...definition.visibility, roleKeys: ['admin'] } } }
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
    async function addWidget(type?: string, distribution?: { readonly field: string; readonly chart: string }) {
      await page.getByRole('button', { name: 'Add widget' }).click()
      const widget = page.getByRole('dialog', { name: 'Add widget' })
      await widget.getByRole('combobox', { name: 'Source form' }).click()
      await page.getByRole('option', { name: 'Help requests' }).click()
      if (type) {
        await widget.getByRole('combobox', { name: 'Widget type' }).click()
        await page.getByRole('option', { name: type }).click()
      }
      if (distribution) {
        await widget.getByRole('combobox', { name: 'Field', exact: true }).click()
        await page.getByRole('option', { name: distribution.field }).click()
        await widget.getByRole('combobox', { name: 'Chart style' }).click()
        await page.getByRole('option', { name: distribution.chart }).click()
      }
      if (type === 'Workflow metrics') {
        await widget.getByRole('combobox', { name: 'Workflow', exact: true }).click()
        await page.getByRole('option', { name: 'Escalation review · Version 2' }).click()
        await widget.getByRole('combobox', { name: 'Period' }).click()
        await page.getByRole('option', { name: 'Last 7 days' }).click()
      }
      if (type === 'Saved response view') {
        await widget.getByRole('combobox', { name: 'Saved response view' }).click()
        await page.getByRole('option', { name: 'Pending reviews · Shared' }).click()
      }
      await widget.getByRole('button', { name: 'Add widget' }).click()
      if (distribution) {
        const reload = widget.getByRole('button', { name: 'Reload saved dashboard' })
        const submit = widget.getByRole('button', { name: 'Add widget' })
        await expect.element(reload).toBeVisible()
        await expect.element(submit).toBeDisabled()
        await reload.click()
        await expect.element(widget.getByRole('combobox', { name: 'Source form' })).toHaveTextContent('Help requests')
        await expect.element(widget.getByRole('combobox', { name: 'Field', exact: true })).toHaveTextContent(distribution.field)
        await expect.element(widget.getByRole('combobox', { name: 'Chart style' })).toHaveTextContent(distribution.chart)
        await submit.click()
      }
      await expect.element(widget).not.toBeInTheDocument()
    }
    await addWidget()
    await expect.element(page.getByText('42', { exact: true })).toBeVisible()
    await expect.element(page.getByText('Help requests', { exact: true })).toBeVisible()
    await addWidget('Daily trend')
    await expect.element(page.getByRole('img', { name: 'Daily trend · Completed' })).toBeVisible()
    await page.getByText('Show daily totals', { exact: true }).click()
    await expect.element(page.getByRole('table', { name: 'Daily trend · Completed' })).toBeVisible()
    await addWidget('Conversion funnel')
    const funnel = page.getByRole('list', { name: 'Conversion funnel' })
    await expect.element(funnel.getByText('50% of previous stage')).toBeVisible()
    await expect.element(funnel.getByText('52.5% of previous stage')).toBeVisible()
    conflictOnWidget = true
    await addWidget('Choice distribution', { field: 'Urgency', chart: 'Pie chart' })
    const distribution = page.getByRole('region', { name: 'Urgency' })
    const pie = distribution.getByRole('img', { name: 'Visible choices only' })
    await expect.element(pie).toBeVisible()
    expect(pie.element().textContent).not.toContain('Critical')
    await expect.element(distribution.getByRole('listitem').filter({ hasText: 'Critical' }).getByText('Masked', { exact: true })).toBeVisible()
    await addWidget('Workflow metrics')
    await expect.element(page.getByRole('heading', { name: 'Escalation review' })).toBeVisible()
    await expect.element(page.getByRole('table', { name: 'Workflow steps' }).getByRole('rowheader', { name: 'Review escalation' })).toBeVisible()
    await addWidget('Saved response view')
    const savedView = page.getByRole('table', { name: 'Pending reviews' })
    await expect.element(savedView.getByRole('link', { name: 'Response 31' })).toHaveAttribute('href', `/admin/forms/${formId}/submissions?view=${viewId}&response=${responseId}`)
    await expect.element(savedView.getByRole('cell', { name: 'New' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'Open inbox view' })).toHaveAttribute('href', `/admin/forms/${formId}/submissions?view=${viewId}`)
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
    await page.getByRole('link', { name: 'Open inbox view' }).click()
    render(profile, FormInbox)
    await expect.element(page.getByRole('button', { name: 'Response 31' }).first()).toBeVisible()
    expect(inboxRequests.map(url => [url.searchParams.get('view'), JSON.parse(url.searchParams.get('filter') ?? 'null')]))
      .toEqual([[viewId, view.query.filter]])
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', previous) }
}, 30_000)

test.each([
  { reason: 'source moved outside the workspace', fillGrid: false, message: 'No published forms are available in this scope.' },
  { reason: 'the grid filled up', fillGrid: true, message: 'Make room in the layout to add this widget.' },
])('keeps the addition open but requires a valid configuration when $reason', async ({ fillGrid, message }) => {
  const previous = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/dashboards/' + dashboardId)
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const i18n = createAdminI18n('en')
  const newWorkspace = 'ws_00000000000000000000000002'
  let saved: Dashboard = { id: dashboardId, createdBy: userId, revision: '1', createdAt, updatedAt: createdAt,
    definition: { name: 'Support overview', widgets: [], layout: [], visibility: { kind: 'private' } } }
  let writes = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === '/api/v1/forms') {
      return Response.json({ items: url.searchParams.get('workspaceId') === newWorkspace ? [] : [sourceForm], nextCursor: null })
    }
    if (url.pathname === base + '/widget-types') return Response.json({ items: [] })
    if (url.pathname === base + '/' + dashboardId + '/widgets/remote') {
      return Response.json({ kind: 'metric', metric: 'submissions', value: 42, title: 'Help requests', from: '2026-11-03', to: '2026-12-02' })
    }
    expect(url.pathname).toBe(base + '/' + dashboardId)
    if (init?.method === 'PATCH') {
      writes++
      expect(writes).toBe(1)
      saved = { ...saved, revision: '2', definition: fillGrid ? { ...saved.definition,
        widgets: [{ id: 'remote', type: 'analytics/count', config: { formId, metric: 'submissions' } }],
        layout: [{ widgetId: 'remote', x: 0, y: 0, w: 12, h: 256 }],
      } : { ...saved.definition, workspaceId: newWorkspace } }
      return Response.json({ code: 'conflict.stale' }, { status: 409 })
    }
    return Response.json(saved, { headers: { ETag: '"' + saved.revision + '"' } })
  }))
  flushSync(() => root.render(<I18nProvider i18n={i18n}><TenantScope profile={profile}><Dashboards /></TenantScope></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Add widget' }).click()
    const widget = page.getByRole('dialog', { name: 'Add widget' })
    const submit = widget.getByRole('button', { name: 'Add widget' })
    await widget.getByRole('combobox', { name: 'Source form' }).click()
    await page.getByRole('option', { name: 'Help requests' }).click()
    await submit.click()
    await widget.getByRole('button', { name: 'Reload saved dashboard' }).click()
    await expect.element(widget.getByText(message)).toBeVisible()
    await expect.element(submit).toBeDisabled()
    await widget.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(widget).not.toBeInTheDocument()
    if (fillGrid) await expect.element(page.getByRole('button', { name: 'Add widget' })).not.toBeInTheDocument()
    expect(writes).toBe(1)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', previous) }
})
