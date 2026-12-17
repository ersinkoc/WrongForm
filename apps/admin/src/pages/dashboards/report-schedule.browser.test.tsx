import { I18nProvider } from '@oxog/i18n-react'
import type { DashboardReportScheduleState } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { DashboardReportScheduleControl } from './report-schedule.js'

const dashboardId = 'dsh_00000000000000000000000001'
const recipientId = 'usr_00000000000000000000000001'
const path = `/api/v1/dashboards/${dashboardId}/schedule`

test('chooses a schedule and both recipient types, saves and pauses it from the dashboard', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const payloads: unknown[] = []
  let state: DashboardReportScheduleState = { schedule: null, available: true, nextAt: null }
  let tag = '"initial"'
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    if (url.pathname === path + '/recipients') {
      expect(url.searchParams.get('kind')).toMatch(/^(user|role)$/u)
      const items = url.searchParams.get('kind') === 'role' ? [{ id: 'admin', name: 'Administrators' }]
        : [{ id: recipientId, name: 'Ada Reports' }]
      return Response.json({ items, nextCursor: null })
    }
    expect(url.pathname).toBe(path)
    if (init?.method === 'PUT') {
      expect(new Headers(init.headers).get('If-Match')).toBe(tag)
      const schedule = JSON.parse(String(init.body)) as NonNullable<DashboardReportScheduleState['schedule']>
      payloads.push(schedule)
      state = { available: true, schedule, nextAt: schedule.enabled ? '2026-12-21T09:00:00Z' : null }
      tag = schedule.enabled ? '"active"' : '"paused"'
    }
    return Response.json(state, { headers: { ETag: tag } })
  }))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
      <DashboardReportScheduleControl dashboardId={dashboardId} />
    </ApiProvider></I18nProvider>))
    await page.getByRole('button', { name: 'Schedule report' }).click()
    const dialog = page.getByRole('dialog', { name: 'Schedule report' })
    await dialog.getByRole('combobox', { name: 'Repeats' }).click()
    await page.getByRole('option', { name: 'Weekly' }).click()
    await dialog.getByRole('combobox', { name: 'Time zone' }).fill('UTC')
    await dialog.getByRole('checkbox', { name: 'Ada Reports' }).click()
    await dialog.getByRole('tab', { name: 'Roles (0)' }).click()
    await dialog.getByRole('checkbox', { name: 'Administrators' }).click()
    await dialog.getByRole('checkbox', { name: 'Send reports on this schedule' }).click()
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(dialog.getByText('Report schedule saved.')).toBeVisible()
    await expect.element(dialog.getByText('Dec 21, 2026, 9:00 AM · UTC')).toBeVisible()
    const schedule = { cron: '0 9 * * 1', timeZone: 'UTC', format: 'pdf', enabled: true,
      recipients: [{ kind: 'user', userId: recipientId }, { kind: 'role', roleKey: 'admin', mode: 'each' }] }
    expect(payloads).toEqual([schedule])
    await dialog.getByRole('checkbox', { name: 'Send reports on this schedule' }).click()
    await dialog.getByRole('button', { name: 'Save changes' }).click()
    await expect.poll(() => payloads).toEqual([schedule, { ...schedule, enabled: false }])
    await expect.element(dialog.getByText('Dec 21, 2026, 9:00 AM · UTC')).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
