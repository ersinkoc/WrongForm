import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, DatasetRecord, Revision } from '@wrongform/sdk'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import { DatasetRows } from './dataset-rows.js'

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['datasets:manage'], workspaces: {} },
}
const time = '2026-12-03T08:30:00Z'
const base = '/api/v1/datasets/ds_fixture/rows'
const first: DatasetRecord = {
  id: 'ds_fixture', key: 'offices', name: 'Offices', rowKeyColumn: 'code', activeVersion: 0, rowCount: 0,
  columns: [{ key: 'code', label: 'Code', type: 'number' }, { key: 'city', label: 'City', type: 'string' }],
  createdAt: time, updatedAt: time, archivedAt: null,
}

function TestRows() {
  const [record, setRecord] = useState<Revision<DatasetRecord>>({ value: first, etag: '"0"' })
  return <I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <DatasetRows record={record} onChange={setRecord} />
  </TenantScope></I18nProvider>
}

test('loads CSV and JSON versions, reports a row issue, and reads the new active page', async () => {
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let version = 0
  let keys: string[] = []
  const requests = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    expect(url.pathname).toBe(base)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    if (init?.method === 'PUT') {
      const body = init.body
      if (!(body instanceof Blob)) throw new Error('Expected file body')
      const text = await body.text()
      expect(headers.get('If-Match')).toBe('"' + version + '"')
      const key = headers.get('Idempotency-Key')
      if (!key) throw new Error('Expected an idempotency key')
      keys = [...keys, key]
      if (text === 'bad csv') return Response.json({ code: 'validation.dataset_row', issues: [
        { code: 'validation.dataset_row', path: ['rows', 2, 'code'], message: 'Enter a finite number.' },
      ] }, { status: 422 })
      expect(headers.get('Content-Type')).toBe(version ? 'application/json' : 'text/csv')
      expect(url.searchParams.get('mode')).toBe(version ? 'upsert' : 'replace')
      expect(text).toBe(version ? '[{"code":6,"city":"Ankara"}]' : 'code,city\n34,İstanbul')
      version++
      return Response.json({ ...first, activeVersion: version, rowCount: version }, { headers: { ETag: '"' + version + '"' } })
    }
    const items = version === 0 ? [] : url.searchParams.has('cursor')
      ? [{ rowKey: '6', data: { code: 6, city: 'Ankara' } }] : [{ rowKey: '34', data: { code: 34, city: 'İstanbul' } }]
    return Response.json({ version, items, nextCursor: version === 2 && !url.searchParams.has('cursor') ? 'more' : null })
  })
  vi.stubGlobal('fetch', requests)
  flushSync(() => root.render(<TestRows />))
  function select(name: string, text: string) {
    const input = host.querySelector('input[type="file"]')
    if (!(input instanceof HTMLInputElement)) throw new Error('Expected file control')
    const transfer = new DataTransfer()
    transfer.items.add(new File([text], name))
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  try {
    await expect.element(page.getByText('No rows in this version')).toBeVisible()
    select('data.csv', 'bad csv')
    await page.getByRole('button', { name: 'Import file' }).click()
    await expect.element(page.getByText('Row 2, column code. Enter a finite number.', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Import file' }).click()
    await expect.poll(() => keys.length).toBe(2)
    expect(keys[0]).toBe(keys[1])
    select('data.csv', 'code,city\n34,İstanbul')
    await page.getByRole('button', { name: 'Import file' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Version 1 is active.')
    await expect.element(page.getByRole('cell', { name: 'İstanbul' })).toBeVisible()
    select('update.json', '[{"code":6,"city":"Ankara"}]')
    await page.getByRole('button', { name: 'Import file' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('Version 2 is active.')
    await page.getByRole('button', { name: 'Load more' }).click()
    await expect.element(page.getByRole('cell', { name: 'Ankara' })).toBeVisible()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
