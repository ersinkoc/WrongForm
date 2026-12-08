import { I18nProvider } from '@oxog/i18n-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import { SessionPolicySettings } from './session-policy-settings.js'

test('sets a shorter organization session duration and restores the installation default', async () => {
  let hours: unknown = null
  let revision = 1
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    expect(url).toBe('/api/v1/tenant/session-policy')
    if (init?.method === 'PUT') {
      expect(new Headers(init.headers).get('if-match')).toBe('"' + revision + '"')
      const change = JSON.parse(String(init.body)) as { hours: unknown }
      hours = change.hours
      revision += 1
    }
    return Response.json({ hours, installationHours: 12 }, { headers: { ETag: '"' + revision + '"' } })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><SessionPolicySettings /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Session duration' }).click()
    await expect.element(page.getByText('Installation default is 12 hours.')).toBeVisible()
    const shorter = page.getByRole('switch', { name: 'Use a shorter duration' })
    const save = page.getByRole('button', { name: 'Save changes' })
    await shorter.click()
    const input = page.getByRole('spinbutton', { name: 'Duration in hours' })
    await input.fill('14')
    await expect.element(save).toBeDisabled()
    await input.fill('4')
    await save.click()
    await expect.element(page.getByText('Session duration saved.')).toBeVisible()
    expect(hours).toBe(4)
    await shorter.click()
    await save.click()
    await expect.poll(() => hours).toBeNull()
    await expect.element(input).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
