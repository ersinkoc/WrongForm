import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Browser } from '@playwright/test'
import axe from 'axe-core'
import type { AxeResults } from 'axe-core'
import { build, preview } from 'vite'
import type { PreviewServer } from 'vite'
import { expect, test } from 'vitest'

declare global {
  interface Window { axe: { run(options: { runOnly: string[] }): Promise<AxeResults> } }
}

test('serves the plugin directory and filters real outcomes on a narrow screen', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const outDir = await mkdtemp(join(tmpdir(), 'wrongform-directory-browser-'))
  let server: PreviewServer | undefined
  let browser: Browser | undefined
  try {
    await build({ root, build: { outDir, emptyOutDir: false }, logLevel: 'silent' })
    const shared = { version: '0.1.0', engine: '>=0.9.0 <2.0.0', permissions: [] }
    await writeFile(join(outDir, 'plugin-catalog.json'), JSON.stringify({
      registry: { state: 'checked', items: [
        { name: '@example/team-note', version: '1.0.0', description: 'Published notes', provenance: 'verified',
          manifest: { title: { en: 'Published team note' }, description: { en: 'Published notes' }, engine: '>=0.9.0 <2.0.0',
            contributions: ['dashboardWidgets'], permissions: [] } },
        { name: 'another-plugin', version: '2.0.0', description: 'Other package', provenance: 'unverified' },
      ] },
      kernel: '0.0.0', checkedAt: '2026-03-16T08:30:12Z', items: [
        { ...shared, id: 'auth-totp', name: '@wrongform/plugin-auth-totp', title: { en: 'Authenticator app' }, description: { en: 'TOTP management.' },
          contributions: ['authProviders'], permissions: ['identity:totp'], source: 'plugins/auth-totp', compatible: true },
        { ...shared, id: 'note', name: '@wrongform/plugin-note', title: { en: 'Team note' }, description: { en: 'Dashboard notes.' },
          contributions: ['dashboardWidgets'], source: 'plugins/examples/note', compatible: false },
      ],
    }))
    server = await preview({ root, build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
    const address = server.httpServer.address()
    if (!address || typeof address === 'string') throw new Error('Directory preview did not open a TCP port')

    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    const response = await page.goto(`http://127.0.0.1:${address.port}/`)
    expect(response?.status()).toBe(200)
    await browserExpect(page.getByRole('heading', { name: 'Plugin directory', exact: true })).toBeVisible()
    await browserExpect(page.getByText('1 of 2 passed', { exact: true })).toBeVisible()
    const auth = page.getByRole('article').filter({ hasText: 'Authenticator app' })
    await browserExpect(auth.getByText('Conformance passed', { exact: true })).toBeVisible()
    await auth.getByText('Manifest permissions').press('Enter')
    await browserExpect(auth.getByText('identity:totp', { exact: true })).toBeVisible()

    await page.getByRole('searchbox', { name: 'Search plugins' }).fill('dashboard note')
    await browserExpect(page.getByRole('article')).toHaveCount(1)
    await browserExpect(page.getByText('Conformance failed', { exact: true })).toBeVisible()
    await page.getByRole('combobox', { name: 'Conformance' }).press('Enter')
    await page.getByRole('option', { name: 'Passed', exact: true }).click()
    await browserExpect(page.getByText('No plugins match your filters.')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await browserExpect(page.getByRole('article')).toHaveCount(2)
    await page.getByRole('tab', { name: 'Workspace' }).focus()
    await page.keyboard.press('ArrowRight')
    const verified = page.getByRole('article').filter({ hasText: 'Published team note' })
    await browserExpect(verified.getByText('Provenance verified', { exact: true })).toBeVisible()
    await browserExpect(verified.getByRole('link', { name: 'npm release for @example/team-note' }))
      .toHaveAttribute('href', 'https://www.npmjs.com/package/@example/team-note/v/1.0.0')
    await page.getByRole('combobox', { name: 'Provenance' }).press('Enter')
    await page.getByRole('option', { name: 'Provenance verified', exact: true }).click()
    await browserExpect(page.getByRole('article')).toHaveCount(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)

    await page.addScriptTag({ content: axe.source })
    const results = await page.evaluate(() => window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }))
    expect(results.violations).toEqual([])
    expect(errors).toEqual([])
  } finally {
    try { await browser?.close() }
    finally {
      try { await server?.close() }
      finally { await rm(outDir, { recursive: true, force: true }) }
    }
  }
}, 20_000)
