import { I18nProvider } from '@oxog/i18n-react'
import '@wrongform/ui/tokens.css'
import '../../tailwind.css'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { createAdminI18n, storedLanguage } from '../../i18n.js'
import InstallationHome from './installation-home.js'

test('opens the appropriate entry points and switches languages at mobile width', async () => {
  await page.viewport(390, 844)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const savedLanguage = storedLanguage()
  try {
    flushSync(() => root.render(<I18nProvider i18n={createAdminI18n('en')}><InstallationHome /></I18nProvider>))
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Build forms and manage responses')
    const workspace = page.getByRole('link', { name: 'Organization sign-in' })
    const platform = page.getByRole('link', { name: 'Platform administration' })
    await expect.element(workspace).toHaveAttribute('href', '/admin/login')
    await expect.element(platform).toHaveAttribute('href', '/admin/login?returnTo=%2Fadmin%2Fplatform')
    await page.getByRole('combobox', { name: 'Language' }).click()
    await page.getByRole('option', { name: 'Türkçe' }).click()
    await expect.element(page.getByRole('link', { name: 'Kuruluş girişi' })).toBeVisible()
    expect(document.documentElement.lang).toBe('tr')
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  } finally {
    root.unmount()
    host.remove()
    document.documentElement.lang = 'en'
    if (savedLanguage) localStorage.setItem('wrongform.language', savedLanguage)
    else localStorage.removeItem('wrongform.language')
  }
})
