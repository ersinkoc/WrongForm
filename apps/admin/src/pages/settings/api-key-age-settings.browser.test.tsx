import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { ApiKeyAgeSettings } from './api-key-age-settings.js'

test('sets and clears the API key age limit while refreshing the key list', async () => {
  await page.viewport(390, 844)
  const path = '/api/v1/tenant/api-key-policy'
  const saved = vi.fn()
  const revisions: (string | null)[] = []
  const limits: unknown[] = []
  let current: unknown = 45
  let version = 1
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    if (url !== path) return Response.json({}, { status: 404 })
    if (init?.method === 'PUT') {
      if (new Headers(init.headers).get('if-match') !== '"limit-' + version + '"') return Response.json({ code: 'conflict.stale' }, { status: 409 })
      revisions.push(new Headers(init.headers).get('if-match'))
      const body: unknown = JSON.parse(String(init.body))
      if (typeof body !== 'object' || body === null || !('maxDays' in body)) throw new Error('Expected the key limit')
      current = body.maxDays
      limits.push(current)
      version++
    }
    return Response.json({ maxDays: current }, { headers: { ETag: '"limit-' + version + '"' } })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider>
    <ApiKeyAgeSettings onSaved={saved} />
  </ApiProvider></I18nProvider>))
  try {
    const days = page.getByRole('spinbutton', { name: 'Maximum age in days' })
    await expect.element(days).toHaveValue(45)
    await days.fill('30')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByRole('status')).toHaveTextContent('API key lifetime saved.')
    await expect.element(days).toHaveValue(30)
    await days.fill('')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.poll(() => saved.mock.calls.length).toBe(2)
    expect(limits).toEqual([30, null])
    expect(revisions).toEqual(['"limit-1"', '"limit-2"'])

    const reload = page.getByRole('button', { name: 'Reload settings' })
    await expect.element(reload).not.toBeInTheDocument()
    current = 60
    version++
    await days.fill('10')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect.element(page.getByText(/^This record changed\./u)).toBeVisible()
    await reload.click()
    await expect.element(days).toHaveValue(60)
    await expect.element(reload).not.toBeInTheDocument()
    expect(limits).toEqual([30, null])
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
