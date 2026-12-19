import { I18nProvider } from '@oxog/i18n-react'
import type { AccountProfile } from '@wrongform/sdk'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { TenantScope } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import Plugins from './plugins.js'

const profile: AccountProfile = {
  user: { id: 'manager', email: 'manager@example.test', name: 'Manager', locale: 'en', isPlatformAdmin: false },
  activeTenantId: 'tenant', memberships: [], permissions: { tenant: ['plugins:read', 'plugins:manage'], workspaces: {} },
}
const plugin = {
  id: 'signing-pades', version: '0.1.0', status: 'installed', configuredEnabled: false, enabled: false,
  displayName: { en: 'Local PDF Signing' }, description: { en: 'Sign generated PDFs.' }, dependsOn: [],
  configSchema: { type: 'object', properties: {} }, config: {},
  secrets: [{ name: 'identity', label: { en: 'PKCS#12 identity' }, configured: false }],
}

function chooseCertificate(filename: string, bytes: number[]) {
  const certificate = page.getByLabelText(/^PKCS#12 certificate/u).element()
  if (!(certificate instanceof HTMLInputElement)) expect.unreachable('Expected the certificate file field')
  const files = new DataTransfer()
  files.items.add(new File([new Uint8Array(bytes)], filename))
  certificate.files = files.files
  certificate.dispatchEvent(new Event('change', { bubbles: true }))
  return certificate
}

test('uploads a signing identity and reopens cleanly after a concurrent change', async () => {
  const secretWrites: unknown[] = []
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    const current = { ...plugin, secrets: plugin.secrets.map(secret => ({ ...secret, configured: secretWrites.length >= 2 })) }
    if (path === '/api/v1/plugins') return Response.json({ items: [current], nextCursor: null })
    if (path === '/api/v1/plugins/signing-pades') return Response.json(current, { headers: { ETag: '"plugin"' } })
    expect(path).toBe('/api/v1/plugins/signing-pades/secrets/identity')
    expect(init?.method).toBe('PUT')
    secretWrites.push(JSON.parse(String(init?.body)))
    if (secretWrites.length === 1) return Response.json({ code: 'validation.plugin_secret' }, { status: 422 })
    if (secretWrites.length === 2) return Response.json({ code: 'conflict.stale' }, { status: 409 })
    return new Response(null, { status: 204 })
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><Plugins /></TenantScope></I18nProvider>))
    await page.getByRole('button', { name: 'Details · Local PDF Signing' }).click()
    await expect.element(page.getByRole('button', { name: 'Manage activation' })).toBeVisible()
    await page.getByRole('button', { name: 'Upload certificate' }).click()
    chooseCertificate('test.p12', [0x30, 0x82, 0x12, 0x34])
    await page.getByLabelText(/^Certificate password/u).fill('Test credential')
    await page.getByRole('button', { name: 'Save signing certificate' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Check the certificate file, its validity dates, and the password.')
    await page.getByLabelText(/^Certificate password/u).fill('Correct credential')
    await page.getByRole('button', { name: 'Save signing certificate' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('This record changed. Close the editor and reopen it or reload settings.')
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    expect(secretWrites).toEqual(['Test credential', 'Correct credential'].map(password =>
      ({ value: JSON.stringify({ pkcs12: 'MIISNA==', password }) })))
    await expect.element(page.getByLabelText(/^Certificate password/u)).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Details · Local PDF Signing' }).click()
    await page.getByRole('button', { name: 'Replace certificate' }).click()
    await expect.element(page.getByLabelText(/^Certificate password/u)).toHaveValue('')
    chooseCertificate('test.p12', [0x30, 0x82, 0x12, 0x34])
    await page.getByLabelText(/^Certificate password/u).fill('Confirmed credential')
    await page.getByRole('button', { name: 'Save signing certificate' }).click()
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    expect(secretWrites.at(-1)).toEqual({ value: JSON.stringify({ pkcs12: 'MIISNA==', password: 'Confirmed credential' }) })
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})

test('preserves a reopened signing editor when an earlier upload completes', async () => {
  let release = () => {}
  const pending = new Promise<void>(resolve => { release = resolve })
  const secretWrites: unknown[] = []
  let listReads = 0
  const request = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input), location.origin).pathname
    if (path === '/api/v1/plugins') { listReads++; return Response.json({ items: [plugin], nextCursor: null }) }
    if (path === '/api/v1/plugins/signing-pades') return Response.json(plugin, { headers: { ETag: '"plugin"' } })
    expect(path).toBe('/api/v1/plugins/signing-pades/secrets/identity')
    expect(init?.method).toBe('PUT')
    secretWrites.push(JSON.parse(String(init?.body)))
    if (secretWrites.length === 1) await pending
    return new Response(null, { status: 204 })
  })
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  vi.stubGlobal('fetch', request)
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><TenantScope profile={profile}><Plugins /></TenantScope></I18nProvider>))
    const details = page.getByRole('button', { name: 'Details · Local PDF Signing' })
    const upload = page.getByRole('button', { name: 'Upload certificate' })
    const save = page.getByRole('button', { name: 'Save signing certificate' })
    const password = page.getByLabelText(/^Certificate password/u)
    await details.click()
    await upload.click()
    chooseCertificate('first.p12', [0x30, 0x01])
    await password.fill('First credential')
    await save.click()
    await expect.poll(() => secretWrites.length).toBe(1)
    await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
    await details.click()
    await upload.click()
    const secondFile = chooseCertificate('second.p12', [0x30, 0x02])
    await password.fill('Second credential')

    const readsBeforeCompletion = listReads
    release()
    await expect.poll(() => listReads).toBeGreaterThan(readsBeforeCompletion)
    await expect.element(password).toHaveValue('Second credential')
    expect(secondFile.files?.[0]?.name).toBe('second.p12')
    await save.click()
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    expect(secretWrites).toEqual([
      { value: JSON.stringify({ pkcs12: 'MAE=', password: 'First credential' }) },
      { value: JSON.stringify({ pkcs12: 'MAI=', password: 'Second credential' }) },
    ])
  } finally { release(); root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
