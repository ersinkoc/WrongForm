import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { NetworkSettings } from './network-settings.js'

test('edits network ranges on a phone, retains rejected input, and resets on tenant change', async () => {
  await page.viewport(390, 844)
  const path = '/api/v1/tenant/network-policy'
  let value: string[] = []
  let etag = '"network-1"'
  let calls = 0
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url !== path) return Response.json({}, { status: 404 })
    if (init?.method === 'PUT') {
      calls++
      expect(new Headers(init.headers).get('if-match')).toBe(etag)
      expect(JSON.parse(String(init.body))).toEqual({ ipAllowlist: ['192.0.2.0/24', '2001:db8::/32'] })
      if (calls === 1) return Response.json({ code: 'validation.tenant_network_self_lockout' }, { status: 422 })
      value = ['192.0.2.0/24', '2001:db8::/32']
      etag = '"network-2"'
    }
    return Response.json({ ipAllowlist: value }, { headers: { ETag: etag } })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  const organization = (id: string) => <I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <NetworkSettings key={id} />
  </ApiProvider></I18nProvider>
  flushSync(() => root.render(organization('first')))
  try {
    await page.getByRole('button', { name: 'Management networks' }).click()
    await expect.element(page.getByText('Access from any network')).toBeVisible()
    const ranges = page.getByRole('textbox', { name: 'Approved network ranges' })
    const draft = '192.0.2.0/24\n2001:db8::/32'
    await ranges.fill(draft)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Include your current network to keep access to this organization.')
    await expect.element(ranges).toHaveValue(draft)
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByText('Restricted to approved networks')).toBeVisible()
    await expect.element(page.getByText('Network settings saved.')).toBeVisible()
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
    await ranges.fill('198.51.100.0/24')
    value = []
    etag = '"second-1"'
    flushSync(() => root.render(organization('second')))
    await page.getByRole('button', { name: 'Management networks' }).click()
    await expect.element(ranges).toHaveValue('')
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
