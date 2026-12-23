import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as playwrightExpect } from '@playwright/test'
import type { Browser } from '@playwright/test'
import axe from 'axe-core'
import { build, preview } from 'vite'
import type { PreviewServer } from 'vite'
import { expect, test, vi } from 'vitest'

test('serves the bilingual handbook, direct guide links and the existing component gallery', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const outDir = await mkdtemp(join(tmpdir(), 'wrongform-gallery-'))
  let server: PreviewServer | undefined
  let browser: Browser | undefined

  try {
    vi.stubEnv('NODE_ENV', 'production')
    try {
      await build({ root, build: { outDir, emptyOutDir: false }, logLevel: 'silent' })
    } finally {
      vi.unstubAllEnvs()
    }
    server = await preview({ root, build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
    const address = server.httpServer.address()
    if (!address || typeof address === 'string') throw new Error('Gallery preview did not open a TCP port')

    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    const url = `http://127.0.0.1:${address.port}/`
    const response = await page.goto(url)

    expect(response?.status()).toBe(200)
    await playwrightExpect(page.getByRole('heading', { name: 'Documentation', exact: true })).toBeVisible()
    const guides = page.getByRole('navigation', { name: 'Product guides' })
    await playwrightExpect(guides.getByRole('link')).toHaveCount(13)
    const search = page.getByRole('searchbox', { name: 'Search guides' })
    await search.fill('PostgreSQL ingress')
    await playwrightExpect(guides.getByRole('link')).toHaveCount(1)
    await search.press('Tab')
    await playwrightExpect(guides.getByRole('link', { name: 'Deployment and operations' })).toBeFocused()
    await page.keyboard.press('Enter')
    await playwrightExpect(page).toHaveURL(/#guide\/deployment$/u)
    await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Verify a backup before relying on it' }).click()
    await playwrightExpect(page).toHaveURL(/#guide\/deployment\/backup$/u)
    await page.getByRole('link', { name: 'TR', exact: true }).click()
    await playwrightExpect(page).toHaveURL(/\?lang=tr#guide\/deployment\/backup$/u)
    await playwrightExpect(page.getByRole('heading', { name: 'Yedeğe güvenmeden önce doğrulayın' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await page.addScriptTag({ content: axe.source })
    const violations = await page.evaluate(async () => {
      if (!window.axe) throw new Error('Accessibility checks did not load')
      const { violations } = await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })
      return violations.map(violation => violation.id)
    })
    expect(violations).toEqual([])
    await page.goto(`${url}#forms`)
    await playwrightExpect(page).toHaveURL(/components\.html#forms$/u)
    expect(await page.title()).toBe('WrongForm · Bileşen galerisi')
    await playwrightExpect(page.getByRole('heading', { name: 'Bileşen galerisi' })).toHaveCount(1)
    expect(await page.getByRole('combobox', { name: 'Varsayılan ekip' }).evaluate(control => getComputedStyle(control).alignItems)).toBe('center')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    expect(errors).toEqual([])
  } finally {
    try {
      await browser?.close()
    } finally {
      try { await server?.close() } finally { await rm(outDir, { recursive: true, force: true }) }
    }
  }
}, 25_000)
