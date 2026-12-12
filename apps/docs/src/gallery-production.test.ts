import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as playwrightExpect } from '@playwright/test'
import type { Browser } from '@playwright/test'
import { build, preview } from 'vite'
import type { PreviewServer } from 'vite'
import { expect, test, vi } from 'vitest'

test('serves the production chunk graph with the published UI stylesheet', async () => {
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
    const response = await page.goto(`http://127.0.0.1:${address.port}/`)

    expect(response?.status()).toBe(200)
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
}, 15_000)
