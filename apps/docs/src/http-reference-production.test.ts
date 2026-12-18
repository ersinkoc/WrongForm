import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import axe from 'axe-core'
import { build, preview } from 'vite'
import type { PreviewServer } from 'vite'
import { expect, test, vi } from 'vitest'
import { checkDocumentationLinks } from '../scripts/check-site-links.js'
import { parseHttpReference } from './http-reference-data.js'
import { parseSdkReference } from './sdk-reference-data.js'
import { parseWfxReference } from './wfx-reference-data.js'

declare global { interface Window { axe?: typeof axe } }

test('passes the supplied OpenAPI path through the workspace build without caching its output', () => {
  const workspace = fileURLToPath(new URL('../../../', import.meta.url))
  const plan: unknown = JSON.parse(execFileSync('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@wrongform/docs', '--dry=json'], {
    cwd: workspace, encoding: 'utf8',
  }))
  const schema = v.object({ tasks: v.array(v.object({
    taskId: v.string(), resolvedTaskDefinition: v.object({ cache: v.boolean(), passThroughEnv: v.array(v.string()).nullable() }),
  })) })
  const task = schema.parse(plan).tasks.find(entry => entry.taskId === '@wrongform/docs#build')
  expect(task?.resolvedTaskDefinition).toEqual({ cache: false, passThroughEnv: ['WRONGFORM_DOCS_OPENAPI'] })
})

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

async function checkAccessibility(page: Page) {
  await page.addScriptTag({ content: axe.source })
  const violations = await page.evaluate(async () => {
    if (!window.axe) throw new Error('Accessibility checks did not load')
    const { violations } = await window.axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] })
    return violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))
  })
  expect(violations).toEqual([])
}

test('builds HTTP, SDK and WFX references with searchable entries and direct links', async () => {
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
    const sdk = parseSdkReference(JSON.parse(await readFile(join(outDir, 'sdk-reference.json'), 'utf8')))
    const wfx = parseWfxReference(JSON.parse(await readFile(join(outDir, 'wfx-reference.json'), 'utf8')))
    const base = '/handbook/'
    server = await preview({ root, base, build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'silent' })
    const address = server.httpServer.address()
    if (!address || typeof address === 'string') throw new Error('Reference preview did not open a TCP port')
    const url = `http://127.0.0.1:${address.port}${base}`
    browser = await chromium.launch()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors: string[] = []
    page.on('pageerror', error => { errors.push(error.message) })
    await page.goto(`${url}?lang=tr`)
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
    await checkAccessibility(page)

    await page.getByRole('link', { name: 'Eklenti SDK’sı' }).click()
    await browserExpect(page.getByRole('heading', { name: 'Eklenti SDK referansı' })).toBeVisible()
    await page.getByRole('link', { name: 'EN', exact: true }).click()
    const exports = page.getByRole('navigation', { name: 'SDK exports' })
    await browserExpect(exports.getByRole('link')).toHaveCount(sdk.entries.length)
    await page.getByRole('combobox', { name: 'Package entry' }).click()
    await page.getByRole('option', { name: '@wrongform/plugin-sdk/client', exact: true }).click()
    await browserExpect(exports.getByRole('link')).toHaveCount(sdk.entries.filter(entry => entry.imports.includes('@wrongform/plugin-sdk/client')).length)
    await page.getByRole('searchbox', { name: 'Search SDK exports' }).fill('BuilderContext')
    await browserExpect(exports.getByRole('link')).toHaveCount(1)
    await exports.getByRole('link').click()
    await browserExpect(page).toHaveURL(/#BuilderContext$/u)
    await browserExpect(page.getByRole('main').locator('pre')).toContainText('interface BuilderContext')
    await browserExpect(page.getByRole('main').getByText('@wrongform/plugin-sdk/client', { exact: true })).toBeVisible()
    await page.goto(`${url}sdk.html?lang=tr#mcpSubmissionQuerySchema`)
    await browserExpect(page.getByRole('heading', { name: 'mcpSubmissionQuerySchema', exact: true })).toBeVisible()
    await browserExpect(page.getByRole('link', { name: 'SDK kataloğunu indir' })).toHaveAttribute('href', './sdk-reference.json')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await checkAccessibility(page)

    await page.getByRole('link', { name: 'WFX', exact: true }).click()
    await browserExpect(page.getByRole('heading', { name: 'WFX ifade referansı' })).toBeVisible()
    const functions = page.getByRole('navigation', { name: 'Standart işlevler' })
    await browserExpect(functions.getByRole('link')).toHaveCount(wfx.functions.length)
    const functionSearch = page.getByRole('searchbox', { name: 'WFX işlevlerini ara' })
    await functionSearch.fill('sum')
    await browserExpect(functions.getByRole('link')).toHaveCount(1)
    await functionSearch.press('Tab')
    await browserExpect(functions.getByRole('link', { name: 'sum', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await browserExpect(page).toHaveURL(/#function-sum$/u)
    await browserExpect(page.getByRole('main').locator('pre')).toContainText('sum(list, expr?) → number')
    await page.getByRole('link', { name: 'EN', exact: true }).click()
    await browserExpect(page).toHaveURL(/\?lang=en#function-sum$/u)
    await browserExpect(page.getByRole('heading', { name: 'WFX expression reference' })).toBeVisible()
    await page.getByRole('link', { name: 'Operator precedence' }).click()
    await browserExpect(page.getByRole('table')).toHaveAttribute('aria-labelledby', 'wfx-operators-title')
    await browserExpect(page.getByRole('table').getByRole('row')).toHaveCount(wfx.operators.length + 1)
    await browserExpect(page.getByRole('table').getByText('||', { exact: true })).toBeVisible()
    await page.goto(`${url}wfx.html?lang=tr#grammar`)
    await browserExpect(page.getByRole('main').locator('pre')).toContainText('list_literal')
    await checkAccessibility(page)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await checkDocumentationLinks(page, url, {
      api: reference.operations.map(operation => operation.id),
      sdk: sdk.entries.map(entry => entry.id),
      wfx: wfx.functions.map(entry => `function-${entry.name}`),
    })
    expect(errors).toEqual([])
  } finally {
    try { await browser?.close() } finally {
      try { await server?.close() } finally { await rm(directory, { recursive: true, force: true }) }
    }
  }
}, 120_000)
