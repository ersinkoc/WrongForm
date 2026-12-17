import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Browser } from '@playwright/test'
import axe from 'axe-core'
import { build, preview } from 'vite'
import type { PreviewServer } from 'vite'
import { expect, test, vi } from 'vitest'
import { parseHttpReference } from './http-reference-data.js'

declare global { interface Window { axe?: typeof axe } }

const fixture = {
  openapi: '3.1.2', info: { version: '1.0.0' }, paths: {
    '/api/v1/forms': {
      get: { operationId: 'listForms', summary: 'List forms', responses: { '200': { description: 'Forms' } } },
      post: {
        operationId: 'createForm', summary: 'Create a form', 'x-wrongform-authentication': 'required',
        requestBody: { content: { 'application/json': { schema: { type: 'object' } } } }, responses: { '201': { description: 'Created' } },
      },
    },
  },
}

test('builds a searchable, keyboard usable reference with deep links and the original OpenAPI document', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-http-reference-'))
  const outDir = join(directory, 'site')
  let server: PreviewServer | undefined
  let browser: Browser | undefined
  try {
    const source = process.env.WRONGFORM_DOCS_OPENAPI ?? join(directory, 'contract.json')
    if (!process.env.WRONGFORM_DOCS_OPENAPI) await writeFile(source, JSON.stringify(fixture))
    const original = await readFile(source, 'utf8')
    const reference = parseHttpReference(JSON.parse(original))
    const create = reference.operations.find(operation => operation.id === 'createForm')
    if (!create) throw new Error('Expected a createForm operation to exercise the API reference')
    vi.stubEnv('WRONGFORM_DOCS_OPENAPI', source)
    vi.stubEnv('NODE_ENV', 'production')
    try { await build({ root, build: { outDir, emptyOutDir: false }, logLevel: 'silent' }) } finally { vi.unstubAllEnvs() }
    expect(await readFile(join(outDir, 'openapi.json'), 'utf8')).toBe(original)
    server = await preview({ root, build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
    const address = server.httpServer.address()
    if (!address || typeof address === 'string') throw new Error('Reference preview did not open a TCP port')
    const url = `http://127.0.0.1:${address.port}/`
    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(url)
    await page.getByRole('link', { name: 'HTTP API' }).click()
    await browserExpect(page.getByRole('heading', { name: 'HTTP API referansı' })).toBeVisible()
    await page.getByRole('link', { name: 'EN', exact: true }).click()
    const navigation = page.getByRole('navigation', { name: 'Endpoints' })
    await browserExpect(navigation.getByRole('link')).toHaveCount(reference.operations.length)
    const search = page.getByRole('searchbox', { name: 'Search endpoints' })
    await search.fill('createForm')
    await browserExpect(navigation.getByRole('link')).toHaveCount(1)
    await search.press('Tab')
    await browserExpect(navigation.getByRole('link')).toBeFocused()
    await page.keyboard.press('Enter')
    await browserExpect(page).toHaveURL(/#createForm$/u)
    await browserExpect(page.getByRole('heading', { name: create.summary, exact: true })).toBeVisible()
    await browserExpect(page.getByText('Management identity required')).toBeVisible()
    await browserExpect(page.getByRole('heading', { name: 'Request body' })).toBeVisible()
    await browserExpect(page.getByRole('heading', { name: 'Responses' })).toBeVisible()
    await browserExpect(page.getByRole('link', { name: 'Download OpenAPI' })).toHaveAttribute('href', './openapi.json')
    await page.goto(`${url}api.html?lang=tr#createForm`)
    await browserExpect(page.getByRole('heading', { name: create.summary, exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await page.addScriptTag({ content: axe.source })
    const violations = await page.evaluate(async () => {
      if (!window.axe) throw new Error('Accessibility checks did not load')
      const { violations } = await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })
      return violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))
    })
    expect(violations).toEqual([])
    expect(errors).toEqual([])
  } finally {
    try { await browser?.close() } finally {
      try { await server?.close() } finally { await rm(directory, { recursive: true, force: true }) }
    }
  }
}, 30_000)
