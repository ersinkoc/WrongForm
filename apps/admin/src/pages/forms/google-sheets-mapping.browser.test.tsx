import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile, GoogleSheetsMapping, GoogleSheetsMappingUpdate } from '@wrongform/sdk'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { FormGoogleSheetsMapping } from './google-sheets-mapping.js'

test('chooses a tab, reorders mapped columns and saves a verified mapping before pausing it', async () => {
  await page.viewport(390, 844)
  const profile: AccountProfile = {
    user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
    activeTenantId: 'org', memberships: [], permissions: { tenant: ['tenant:manage'],
      workspaces: { workspace: ['submissions:read', 'submissions:export'] } },
  }
  const fields = [{ id: 'name', key: 'name', label: { en: 'Name' } }, { id: 'department', key: 'department', label: { en: 'Department' } }]
  const spreadsheetId = 'expense-sheet'
  const publicationId = 'version'
  let value: GoogleSheetsMapping = { fields, spreadsheetId, publicationId, active: false, mapping: null }
  let etag = '"first"'
  let stalePause = true
  const saved: GoogleSheetsMappingUpdate[] = []
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    expect(new Headers(init?.headers).get('x-wf-tenant')).toBe('org')
    if (url === '/api/v1/tenant/google-sheets/tabs') return Response.json({ spreadsheetId, title: 'Expenses',
      tabs: [{ sheetId: 7, title: 'Requests', rowCount: 30, columnCount: 4 }] })
    expect(url).toBe('/api/v1/forms/expense/google-sheets')
    if (init?.method === 'PUT') {
      expect(new Headers(init.headers).get('if-match')).toBe(etag)
      const update = JSON.parse(String(init.body)) as GoogleSheetsMappingUpdate
      if (!update.enabled && stalePause) {
        stalePause = false
        etag = '"concurrent-update"'
        return Response.json({ code: 'conflict.stale' }, { status: 409 })
      }
      saved.push(update)
      if (update.enabled) value = { ...value, active: true, mapping: { ...update, spreadsheetId, publicationId, fieldIds: [...update.fieldIds] } }
      else if (value.mapping) value = { ...value, active: false, mapping: { ...value.mapping, enabled: false } }
      etag = '"revision-' + saved.length + '"'
    }
    return Response.json(value, { headers: { ETag: etag } })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}>
    <FormGoogleSheetsMapping formId="expense" workspaceId="workspace" />
  </TenantScope></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Google Sheets mapping' }).click()
    const dialog = page.getByRole('dialog', { name: 'Google Sheets mapping' })
    await dialog.getByRole('combobox', { name: 'Spreadsheet tab', exact: true }).click()
    await page.getByRole('option', { name: 'Requests', exact: true }).click()
    const field = dialog.getByRole('combobox', { name: 'Form field', exact: true })
    await field.click()
    await page.getByRole('option', { name: 'Name', exact: true }).click()
    await field.click()
    await page.getByRole('option', { name: 'Department', exact: true }).click()
    await dialog.getByRole('button', { name: 'Move Department up' }).click()
    const firstColumn = dialog.getByRole('list', { name: 'Column order' }).getByRole('listitem').first()
    await expect.element(firstColumn.getByRole('button', { name: 'Move Department up' })).toBeDisabled()
    await expect.element(firstColumn.getByText('B', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Verify and save' }).click()
    await expect.element(dialog.getByText('Mapping enabled', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: 'Pause mapping' }).click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('The form or spreadsheet connection changed. Reload the mapping to continue.')
    await dialog.getByRole('button', { name: 'Reload settings' }).click()
    await dialog.getByRole('button', { name: 'Pause mapping' }).click()
    await expect.element(dialog.getByText('Mapping paused', { exact: true })).toBeVisible()
    await expect.element(dialog.getByRole('button', { name: 'Move Department up' })).toBeDisabled()
    expect(saved).toEqual([{ enabled: true, sheetId: 7, fieldIds: ['department', 'name'] }, { enabled: false }])
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
