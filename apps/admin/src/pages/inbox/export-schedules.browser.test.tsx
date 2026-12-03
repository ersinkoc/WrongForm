import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ResponseExports } from './exports.js'

const formId = 'frm_0123456789ABCDEFGHJKMNPQRS'
const scheduleId = 'esc_0123456789ABCDEFGHJKMNPQRS'
const recipient = { id: 'usr_0123456789ABCDEFGHJKMNPQRS', name: 'Ada Review' }
const createdAt = '2026-03-16T12:15:00Z'
const nextAt = '2026-03-20T07:15:00Z'
const filter = { field: 'status', op: 'eq', value: 'new' } as const
const collection = `/api/v1/forms/${formId}/export-schedules`

test('schedules filtered exports with named recipients, edits the time and pauses and resumes', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const requests: { body: unknown; tag: string | null }[] = []
  let record: Record<string, unknown> | undefined
  let revision = 0
  let searched = false
  const revisionHeaders = () => ({ ETag: '"schedule-' + revision + '"' })
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const { pathname, searchParams } = new URL(String(input), location.origin)
    if (pathname.endsWith('/exports')) return Response.json({ items: [], formats: ['xlsx', 'csv'], nextCursor: null })
    if (pathname === collection + '/recipients') {
      searched ||= searchParams.get('q') === 'Ada'
      return Response.json({ items: searched ? [recipient] : [], nextCursor: null })
    }
    if (pathname === collection && init?.method === 'POST') {
      const body: unknown = JSON.parse(String(init.body))
      requests.push({ body, tag: new Headers(init.headers).get('idempotency-key') })
      record = { ...(typeof body === 'object' && body), id: scheduleId, formId, enabled: true, nextAt, lastRunAt: null,
        lastQueuedCount: null, lastFailureCode: null, revision: ++revision, createdAt, updatedAt: createdAt }
      return Response.json(record, { status: 201, headers: revisionHeaders() })
    }
    if (pathname === collection) return Response.json({ items: record ? [record] : [], nextCursor: null })
    if (pathname === `${collection}/${scheduleId}` && init?.method === 'PATCH') {
      const body: { enabled?: boolean } = JSON.parse(String(init.body))
      requests.push({ body, tag: new Headers(init.headers).get('if-match') })
      record = { ...record, ...body, revision: ++revision, nextAt: body.enabled === false ? null : nextAt }
      return Response.json(record, { headers: revisionHeaders() })
    }
    if (pathname === `${collection}/${scheduleId}` && record) return Response.json(record, { headers: revisionHeaders() })
    return new Response(null, { status: 404 })
  }))
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
      <ResponseExports formId={formId} columns={['number', 'status']} filter={filter} />
    </ApiProvider></I18nProvider>))
    const trigger = page.getByRole('button', { name: 'Export' })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'Export responses' })
    await dialog.getByRole('tab', { name: 'Schedules' }).click()
    await dialog.getByRole('button', { name: 'New schedule' }).click()
    await dialog.getByRole('textbox', { name: 'Schedule name' }).fill('Morning report')
    await dialog.getByRole('combobox', { name: 'Repeats' }).click()
    await page.getByRole('option', { name: 'Weekly' }).click()
    await dialog.getByRole('combobox', { name: 'Day of the week' }).click()
    await page.getByRole('option', { name: 'Friday' }).click()
    const time = document.querySelector<HTMLInputElement>('input[type=time]')
    if (!time) throw new Error('Missing recurring time')
    await page.elementLocator(time).fill('09:15')
    await dialog.getByRole('combobox', { name: 'Time zone' }).fill('Europe/Tallinn')
    await dialog.getByRole('checkbox', { name: 'Use only visible columns' }).click()
    await dialog.getByRole('searchbox', { name: 'Search members' }).fill('Ada')
    await dialog.getByRole('checkbox', { name: 'Ada Review' }).click()
    await expect.element(dialog.getByRole('button', { name: 'Remove Ada Review' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Save schedule' }).click()
    await expect.element(dialog.getByRole('heading', { name: 'Morning report' })).toBeVisible()
    await expect.element(dialog.getByText('Next run', { exact: true })).toBeVisible()
    expect(requests[0]).toEqual({ tag: expect.any(String), body: { name: 'Morning report', cron: '15 9 * * 5',
      timeZone: 'Europe/Tallinn', format: 'xlsx', query: { filter, columns: ['number', 'status'] }, recipientIds: [recipient.id] } })
    await dialog.getByRole('button', { name: 'Edit schedule' }).click()
    await dialog.getByRole('textbox', { name: 'Schedule name' }).fill('Friday report')
    await dialog.getByRole('button', { name: 'Save schedule' }).click()
    await expect.element(dialog.getByRole('heading', { name: 'Friday report' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Pause' }).click()
    await expect.element(dialog.getByText('Paused', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Resume' }).click()
    await expect.element(dialog.getByText('Active', { exact: true })).toBeVisible()
    expect(requests.slice(1)).toEqual([
      { body: { name: 'Friday report' }, tag: '"schedule-1"' },
      { body: { enabled: false }, tag: '"schedule-2"' },
      { body: { enabled: true }, tag: '"schedule-3"' },
    ])
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect.element(trigger).toHaveFocus()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
