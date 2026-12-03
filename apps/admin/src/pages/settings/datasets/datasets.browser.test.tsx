import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, DatasetCreate, DatasetRecord } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import Datasets from './index.js'

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['datasets:manage'], workspaces: {} },
}
const time = '2026-12-03T08:30:00Z'
const base = '/api/v1/datasets'
const id = 'ds_fixture'

test('creates typed columns, changes the title, and restores an archived dataset', async () => {
  const current = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/settings/datasets?new=1')
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  let dataset: DatasetRecord | undefined
  let etag = '"first"'
  const send = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    const reply = (status = 200) => Response.json(dataset, { status, headers: { ETag: etag } })
    if (url.pathname === base) {
      if (init?.method === 'POST') {
        expect(headers.get('Idempotency-Key')).toBeTruthy()
        const body = JSON.parse(String(init.body)) as DatasetCreate
        expect(body).toEqual({ name: 'Büro Directory', key: 'buro_directory', rowKeyColumn: 'code', columns: [
          { key: 'id', label: 'Identifier', type: 'string' }, { key: 'code', label: 'Code', type: 'number' },
        ] })
        dataset = { ...body, id, createdAt: time, updatedAt: time, activeVersion: 0, rowCount: 0, archivedAt: null }
        return reply(201)
      }
      const archived = url.searchParams.get('archived') === 'true'
      return Response.json({ items: dataset && Boolean(dataset.archivedAt) === archived ? [dataset] : [], nextCursor: null })
    }
    if (url.pathname === base + '/' + id + '/rows') return Response.json({ version: 0, items: [], nextCursor: null })
    expect(url.pathname).toBe(base + '/' + id)
    if (!dataset) throw new Error('Expected a dataset')
    if (init?.method !== 'GET') expect(headers.get('If-Match')).toBe(etag)
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body)) as { readonly name?: string; readonly archived?: false }
      dataset = { ...dataset, ...(body.name && { name: body.name }), ...(body.archived === false && { archivedAt: null }) }
      etag = body.archived === false ? '"restored"' : '"renamed"'
    }
    if (init?.method === 'DELETE') {
      dataset = { ...dataset, archivedAt: time }
      etag = '"archived"'
      return new Response(null, { status: 204 })
    }
    return reply()
  })
  vi.stubGlobal('fetch', send)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><Datasets /></TenantScope></I18nProvider>))
  try {
    await page.getByRole('textbox', { name: 'Dataset name' }).fill('Büro Directory')
    await expect.element(page.getByRole('textbox', { name: 'Dataset key' })).toHaveValue('buro_directory')
    await page.getByRole('button', { name: 'Add column' }).click()
    await page.getByRole('textbox', { name: 'Column name' }).nth(1).fill('Code')
    await page.getByRole('combobox', { name: 'Data type' }).nth(1).click()
    await page.getByRole('option', { name: 'Number' }).click()
    await page.getByRole('combobox', { name: 'Unique row identifier' }).click()
    await page.getByRole('option', { name: 'Code' }).click()
    await page.getByRole('button', { name: 'New dataset' }).click()
    await expect.element(page.getByRole('heading', { name: 'Büro Directory' })).toBeVisible()
    await page.getByRole('tab', { name: 'Settings' }).click()
    await page.getByRole('textbox', { name: 'Dataset name' }).fill('Office Directory')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('heading', { name: 'Office Directory' })).toBeVisible()
    await page.getByRole('button', { name: 'Archive', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Archive', exact: true }).click()
    await page.getByRole('tab', { name: 'Archived' }).click()
    await page.getByText('Office Directory', { exact: true }).click()
    await page.getByRole('button', { name: 'Restore dataset' }).click()
    await page.getByRole('tab', { name: 'Settings' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Dataset name' })).toHaveValue('Office Directory')
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals(); history.replaceState(null, '', current) }
})
