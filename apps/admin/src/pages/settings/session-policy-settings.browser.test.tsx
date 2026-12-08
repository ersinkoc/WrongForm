import { I18nProvider } from '@oxog/i18n-react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import '@wrongform/ui/tokens.css'
import { ApiProvider } from '../../api.js'
import { createAdminI18n } from '../../i18n.js'
import '../../tailwind.css'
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

test('sets and clears the inactivity limit independently of the session duration', async () => {
  await page.viewport(390, 844)
  let minutes: unknown = null
  let revision = 1
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (url, init) => {
    expect(url).toBe('/api/v1/tenant/session-policy/idle')
    if (init?.method === 'PUT') {
      expect(new Headers(init.headers).get('if-match')).toBe('"' + revision + '"')
      minutes = (JSON.parse(String(init.body)) as { minutes: unknown }).minutes
      revision += 1
    }
    return Response.json({ minutes }, { headers: { ETag: '"' + revision + '"' } })
  }))
  const host = document.createElement('main')
  document.body.append(host)
  const root = createRoot(host)
  flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><ApiProvider><SessionPolicySettings /></ApiProvider></I18nProvider>))
  try {
    await page.getByRole('button', { name: 'Session inactivity' }).click()
    const enabled = page.getByRole('switch', { name: 'Sign out inactive members' })
    await expect.element(enabled).not.toBeChecked()
    const description = page.getByText('Members sign in again after this period without activity in this organization.')
    await expect.element(description).toBeVisible()
    const labelBounds = page.getByText('Sign out inactive members').element().getBoundingClientRect()
    const switchBounds = enabled.element().getBoundingClientRect()
    expect(switchBounds.left).toBeGreaterThanOrEqual(labelBounds.right)
    expect(description.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(switchBounds.bottom)
    await enabled.click()
    const input = page.getByRole('spinbutton', { name: 'Inactivity limit (minutes)' })
    const save = page.getByRole('button', { name: 'Save changes' })
    await expect.element(input).toHaveValue(30)
    await input.fill('0')
    await expect.element(save).toBeDisabled()
    await input.fill('45')
    await save.click()
    await expect.element(page.getByText('Inactivity setting saved.')).toBeVisible()
    expect(minutes).toBe(45)
    await enabled.click()
    await save.click()
    await expect.poll(() => minutes).toBeNull()
    await expect.element(input).not.toBeInTheDocument()
  } finally { root.unmount(); host.remove(); vi.unstubAllGlobals() }
})
