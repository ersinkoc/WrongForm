import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { TenantScope } from '../../../api.js'
import { createAdminI18n } from '../../../i18n.js'
import Domains from './index.js'

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['domains:manage'], workspaces: {} },
}
const date = '2026-12-03T08:30:00Z'
const id = 'dom_fixture'
const hostname = 'xn--bro-hoa.example'
const prefix = '/api/v1/domains'
const firstProof = 'a'.repeat(43)
const restoredProof = 'b'.repeat(43)

test('copies domain proof and verifies, archives and restores the current revision', async () => {
  const prior = location.pathname + location.search + location.hash
  history.replaceState(null, '', '/admin/settings/domains?new=1')
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined)
  let etag = '"first"'
  let proof = firstProof
  let domain = { id, hostname, createdAt: date, updatedAt: date, tlsStatus: 'pending', archivedAt: null as string | null, verifiedAt: null as string | null }
  const request = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input), location.origin)
    const headers = new Headers(init?.headers)
    expect(headers.get('X-WF-Tenant')).toBe('tenant')
    const method = init?.method
    const reply = (status = 200) => Response.json(domain, { status, headers: { ETag: etag } })
    if (url.pathname === prefix) {
      if (method === 'POST') {
        expect(headers.get('Idempotency-Key')).toBeTruthy()
        expect(JSON.parse(String(init?.body))).toEqual({ hostname: 'BÜRO.example' })
        return reply(201)
      }
      const showArchived = url.searchParams.get('archived') === 'true'
      return Response.json({ items: Boolean(domain.archivedAt) === showArchived ? [domain] : [], nextCursor: null })
    }
    if (method !== 'GET') expect(headers.get('If-Match')).toBe(etag)
    if (url.pathname === prefix + '/' + id + '/verify') {
      expect(method).toBe('POST')
      if (JSON.parse(String(init?.body)).method === 'http') return Response.json({ code: 'validation.domain_proof' }, { status: 422 })
      domain = { ...domain, verifiedAt: date }; etag = '"verified"'
      return reply()
    }
    expect(url.pathname).toBe(prefix + '/' + id)
    if (method === 'DELETE') {
      domain = { ...domain, archivedAt: date }; etag = '"archived"'
      return new Response(null, { status: 204 })
    }
    if (method === 'PATCH') {
      expect(JSON.parse(String(init?.body))).toEqual({ archived: false })
      domain = { ...domain, archivedAt: null, verifiedAt: null }; etag = '"restored"'; proof = restoredProof
      return reply()
    }
    return Response.json({ ...domain, proof: domain.archivedAt ? null : proof }, { headers: { ETag: etag } })
  })
  vi.stubGlobal('fetch', request)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><Domains /></TenantScope></I18nProvider>))
  try {
    await page.getByRole('textbox', { name: 'Hostname' }).fill('BÜRO.example')
    await page.getByRole('button', { name: 'Add domain' }).click()
    await expect.element(page.getByRole('heading', { name: hostname })).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'TXT record name' })).toHaveValue('_wrongform-verify.' + hostname)
    await page.getByRole('button', { name: 'Copy Verification value' }).click()
    expect(clipboard).toHaveBeenCalledWith(firstProof)

    await page.getByRole('tab', { name: 'HTTP file' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Verification address' }))
      .toHaveValue('http://' + hostname + '/.well-known/wrongform-verify/' + firstProof)
    await page.getByRole('button', { name: 'Verify HTTP' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('The current proof was not found. Check the DNS record or HTTP file and try again.')
    await page.getByRole('tab', { name: 'DNS record' }).click()
    await page.getByRole('button', { name: 'Verify DNS' }).click()
    await expect.element(page.getByRole('heading', { name: 'Ownership verified' })).toBeVisible()

    await page.getByRole('button', { name: 'Archive', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Archive', exact: true }).click()
    await page.getByRole('tab', { name: 'Archived' }).click()
    await page.getByText(hostname, { exact: true }).click()
    await page.getByRole('button', { name: 'Restore domain' }).click()
    await expect.element(page.getByRole('textbox', { name: 'Verification value' })).toHaveValue(restoredProof)
  } finally { root.unmount(); host.remove(); clipboard.mockRestore(); vi.unstubAllGlobals(); history.replaceState(null, '', prior) }
})
