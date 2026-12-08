import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ScimSettings } from './scim-settings.js'

test('issues, copies and revokes a directory credential without exposing the full key in its list', async () => {
  await page.viewport(390, 844)
  const collection = '/api/v1/tenant/scim-credentials'
  const token = 'directory_token_fixture'
  const record = {
    id: 'sct_' + '0'.repeat(26), name: 'Company directory', prefix: 'wf_scim_fixture',
    createdBy: 'usr_' + '1'.repeat(26), createdAt: '2026-03-10T09:00:00Z',
    expiresAt: null, lastUsedAt: null, revokedAt: null,
  }
  let created = false
  let revoked = false
  let submitted: unknown
  let replay: string | null = null
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
  vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === collection && init?.method === 'POST') {
      submitted = JSON.parse(String(init.body))
      replay = new Headers(init.headers).get('idempotency-key')
      created = true
      return Response.json({ credential: record, token }, { status: 201 })
    }
    if (url === collection) return Response.json({
      items: created ? [{ ...record, revokedAt: revoked ? '2026-03-10T10:00:00Z' : null }] : [], nextCursor: null,
    })
    if (url === `${collection}/${record.id}` && init?.method === 'DELETE') {
      revoked = true
      return new Response(null, { status: 204 })
    }
    return Response.json({}, { status: 404 })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const account = (tenant: string) => <I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <ScimSettings key={tenant} />
  </ApiProvider></I18nProvider>
  flushSync(() => root.render(account('first')))
  try {
    await page.getByRole('button', { name: 'Directory keys' }).click()
    await expect.element(page.getByText('No directory keys')).toBeVisible()
    await page.getByRole('button', { name: 'Create directory key' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabelText(/Name/u).fill(record.name)
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect.element(dialog.getByRole('textbox', { name: 'Directory key' })).toHaveValue(token)
    expect(submitted).toEqual({ name: record.name })
    expect(replay).toBeTruthy()
    await dialog.getByRole('button', { name: 'Copy directory key' }).click()
    await expect.element(dialog.getByRole('status')).toHaveTextContent('Directory key copied.')
    expect(clipboard).toHaveBeenCalledWith(token)
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect.element(page.getByText(record.prefix)).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Directory key' })).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Revoke', exact: true }).click()
    await expect.element(dialog.getByText(/Company directory/u)).toBeVisible()
    expect(revoked).toBe(false)
    await dialog.getByRole('button', { name: 'Revoke', exact: true }).click()
    await expect.element(page.getByText('Directory key revoked.')).toBeVisible()
    await expect.element(page.getByText('Revoked', { exact: true })).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    await page.getByRole('button', { name: 'Create directory key' }).click()
    await dialog.getByLabelText(/Name/u).fill(record.name)
    await dialog.getByRole('button', { name: 'Create', exact: true }).click()
    await expect.element(dialog.getByRole('textbox', { name: 'Directory key' })).toHaveValue(token)
    flushSync(() => root.render(account('second')))
    await expect.element(page.getByRole('textbox', { name: 'Directory key' })).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove(); clipboard.mockRestore(); vi.unstubAllGlobals() }
})
