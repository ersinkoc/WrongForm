import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { v } from '@oxog/vld'
import { chromium, expect as browserExpect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createRateLimiter, createWrongformKernel, emptySchema, newId, runCoreMigrations } from '@wrongform/kernel'
import { createHttpApp, createLocalStorage, createPluginAssets, createRespondentStartRoute, createRespondentSubmitRoute, createRespondentUploadRoutes, createRuntimeLinkRoutes, loadBrowserAssets, loadRuntimeSpa, startServer } from '@wrongform/server'
import axe from 'axe-core'
import { expect, test } from 'vitest'
import { seedRealtimeForm } from './draft-realtime-test-fixture.js'
import { withTestDatabase } from './test-database.js'

const run = promisify(execFile)
const databaseTests = process.env.WRONGFORM_DATABASE_TESTS === '1'
const runtimeDirectory = fileURLToPath(new URL('../../../apps/runtime/dist/', import.meta.url))
const plugin = { id: 'core-fields', package: '@wrongform/plugin-core-fields', version: '0.33.0', trust: 'core' } as const
const fixtureUrl = '/f/realtime-test/realtime-form'
const disableNativeImportMaps = "Object.defineProperty(HTMLScriptElement, 'supports', { value: () => false })"

async function withPublishedForm(mode: 'single' | 'wizard', fieldCount: number, check: (url: string, directory: string) => Promise<void>, media?: 'attachment' | 'signature', validateFirstAnswer = false) {
  await withTestDatabase(async ({ pool }) => {
    await runCoreMigrations(pool)
    const masterKey = Buffer.alloc(32, 174)
    const { database, tenantId, formId } = await seedRealtimeForm(pool, masterKey)
    const versionId = newId('fv')
    const base = emptySchema('en')
    const fields = [...Array.from({ length: fieldCount }, (_, index) => ({
      id: newId('nd'), key: 'answer_' + (index + 1), kind: 'field', type: 'core-fields/text', typeVersion: 1,
      props: {}, layout: { span: 12 }, label: { en: `Answer ${index + 1}` }, logic: { required: true },
    })), ...(media === 'attachment' ? [{
      id: newId('nd'), key: 'receipt', kind: 'field', type: 'core-fields/file', typeVersion: 1,
      props: { maxFiles: 1, maxSizeMb: 3, accept: ['.txt'] }, layout: { span: 12 }, label: { en: 'Receipt' }, logic: { required: false },
    }] : []), ...(media === 'signature' ? [{
      id: newId('nd'), key: 'sign', kind: 'field', type: 'core-fields/signature', typeVersion: 1,
      props: {}, layout: { span: 12 }, label: { en: 'Signature' }, logic: { required: false },
    }] : [])]
    const page = (name: string, nodes: typeof fields) => ({ id: newId('pg'), title: { en: name }, children: nodes.map(node => node.id) })
    const pages = mode === 'wizard' ? [page('Request details', fields.slice(0, 3)), page('Delivery', fields.slice(3))] : [page('Request details', fields)]
    const schema = { ...base, pages, nodes: Object.fromEntries(fields.map(node => [node.id, node])), settings: { ...base.settings, mode,
      ...(mode === 'wizard' && { wizard: { progress: 'steps', allowBack: true, validateOnNext: true, summaryPage: true } }),
    } }
    await pool.query(`INSERT INTO core.form_versions (id, tenant_id, form_id, version, schema, schema_hash, plugin_lock, draft_rev, published_by)
      VALUES ($1,$2,$3,1,$4::jsonb,'fixture',$5::jsonb,0,'test')`, [versionId, tenantId, formId, schema, { [plugin.id]: plugin.version }])
    await pool.query("UPDATE core.forms SET current_version_id = $3, status = 'published' WHERE tenant_id = $1 AND id = $2", [tenantId, formId, versionId])
    const directory = await mkdtemp(join(tmpdir(), 'wrongform-runtime-quality-'))
    try {
      await mkdir(join(directory, 'node_modules', '@wrongform'), { recursive: true })
      await symlink(fileURLToPath(new URL('../../../plugins/core-fields/', import.meta.url)), join(directory, 'node_modules', plugin.package), 'junction')
      await writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
        [plugin.id]: { package: plugin.package, version: plugin.version, trust: plugin.trust, permissions: [] },
      } }))
      const kernel = await createWrongformKernel({ directory, database, installationPool: pool, plugins: [plugin],
        corePackages: new Map([[plugin.id, plugin.package]]), hookLogger: { warn() {}, error() {} } })
      try {
        if (validateFirstAnswer) kernel.hooks.on({ id: plugin.id, trust: 'core' }, 'submission.validate', input =>
          input.values.answer_1 === 'Change this' ? { issues: [{ code: 'fixture.correct_first', path: ['answer_1'], message: 'Enter the revised answer.' }] } : undefined)
        await pool.query('INSERT INTO core.tenant_plugins (tenant_id, plugin_id, enabled) VALUES ($1,$2,true)', [tenantId, plugin.id])
        const shared = await loadBrowserAssets(fileURLToPath(new URL('../../../apps/server/dist/browser-assets/', import.meta.url)))
        const assets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
        const runtime = await loadRuntimeSpa(runtimeDirectory, assets)
        const app = createHttpApp({
          version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
          security: { requests: kernel.requests }, rateLimiter: createRateLimiter(database, { secret: masterKey }),
          routes: [shared.route, assets.route, runtime.route, ...createRuntimeLinkRoutes({ database, requests: kernel.requests, runtime }),
            createRespondentStartRoute({ database, kernel }),
            createRespondentSubmitRoute({ database, kernel, masterKey, publicUrl: new URL('http://127.0.0.1'), guard: () => 'allow' }),
            ...(media ? createRespondentUploadRoutes({
              database, requests: kernel.requests, completion: kernel, storage: { name: 'local', driver: createLocalStorage(join(directory, 'files')) },
            }) : [])],
        })
        const server = await startServer({ kernel, mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {} })
        try {
          const port = server.address?.port ?? expect.unreachable('Missing runtime listener')
          await check(`http://127.0.0.1:${port}${fixtureUrl}`, directory)
        } finally { await server.stop() }
      } finally { await kernel.stop() }
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
}

async function auditAccessibility(page: Page) {
  const failures = await page.evaluate(async () => {
    const browser = globalThis as typeof globalThis & { axe?: { run: typeof axe.run } }
    if (!browser.axe) throw new Error('Missing accessibility auditor')
    const { violations } = await browser.axe.run({ runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })
    return violations.map(violation => ({ id: violation.id, nodes: violation.nodes.map(node => node.target) }))
  })
  expect(failures).toEqual([])
}

test.runIf(databaseTests)('loads the locked form on native and shimmed browsers under the same CSP', async () => {
  await withPublishedForm('single', 1, async url => {
    const browser = await chromium.launch()
    try {
      for (const shimmed of [false, true]) {
        const page = await browser.newPage({ locale: 'en-US' })
        const shimRequests: string[] = []
        page.on('request', request => { if (request.url().includes('/es-module-shims-')) shimRequests.push(request.url()) })
        if (shimmed) await page.addInitScript(disableNativeImportMaps)
        const response = await page.goto(url)
        const policy = response?.headers()['content-security-policy']
        expect(policy).toContain("script-src 'self' 'nonce-")
        expect(policy).not.toContain('blob:')
        expect(policy).not.toContain('unsafe-eval')
        await browserExpect(page.getByRole('textbox', { name: 'Answer 1' })).toBeVisible()
        expect(shimRequests).toHaveLength(shimmed ? 1 : 0)
        await page.getByRole('textbox', { name: 'Answer 1' }).fill('iOS compatibility fixture')
        const submitted = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith('/submit'))
        await page.getByRole('button', { name: 'Send response', exact: true }).click()
        expect((await submitted).status()).toBe(200)
        await page.close()
      }
    } finally { await browser.close() }
  })
}, 60_000)

test.runIf(databaseTests)('requires matching integrity before loading a shimmed runtime entry', async () => {
  await withPublishedForm('single', 1, async url => {
    const browser = await chromium.launch()
    try {
      for (const mode of ['unlisted', 'altered'] as const) {
        const page = await browser.newPage({ locale: 'en-US' })
        await page.addInitScript(disableNativeImportMaps)
        await page.route(url, async route => {
          const response = await route.fetch()
          const markup = await response.text()
          const entry = /data-entry="([^"]+)"/u.exec(markup)?.[1] ?? expect.unreachable('Missing runtime entry')
          if (mode === 'unlisted') {
            const body = markup.replace(/(<script type="importmap" [^>]+>)([^<]*)(<\/script>)/u, (_match, open: string, value: string, close: string) => {
              const map = v.object({ imports: v.record(v.string()), integrity: v.record(v.string()) }).parse(JSON.parse(value))
              const dependency = Object.keys(map.integrity).find(asset => /\/_runtime\/assets\/runtime-[\w-]+\.js$/u.test(asset))
                ?? expect.unreachable('Missing runtime application chunk')
              delete map.integrity[dependency]
              return open + JSON.stringify(map) + close
            })
            await route.fulfill({ response, body })
          } else {
            await page.route(new URL(entry, url).href, async entryRoute => {
              const asset = await entryRoute.fetch()
              await entryRoute.fulfill({ response: asset, body: await asset.text() + '\n/* changed in the fixture */' })
            })
            await route.fulfill({ response })
          }
        })
        const failure = page.waitForEvent('pageerror', { timeout: 10_000 })
        await page.goto(url)
        expect((await failure).message).toMatch(mode === 'unlisted' ? /no integrity/iu : /failed to fetch|access control checks/iu)
        await browserExpect(page.getByRole('textbox', { name: 'Answer 1' })).toHaveCount(0)
        await page.close()
      }
    } finally { await browser.close() }
  })
}, 35_000)

test.runIf(databaseTests)('fills and reviews two production form steps by keyboard without WCAG violations', async () => {
  await withPublishedForm('wizard', 6, async url => {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US', bypassCSP: true })
      const document = await page.goto(url)
      expect(await document?.text()).toContain('<h1>Realtime form</h1>')
      await browserExpect(page.getByRole('heading', { level: 1, name: 'Realtime form' })).toHaveCount(1)
      const answer = (number: number) => page.getByRole('textbox', { name: `Answer ${number}` })
      await browserExpect(answer(1)).toBeVisible()
      await page.addScriptTag({ content: axe.source })
      await auditAccessibility(page)
      async function enterAnswer(number: number) {
        await page.keyboard.press('Tab')
        await browserExpect(answer(number)).toBeFocused()
        await page.keyboard.type(`Value ${number}`)
      }
      for (const number of [1, 2, 3]) await enterAnswer(number)
      await page.keyboard.press('Tab')
      await browserExpect(page.getByRole('button', { name: 'Continue', exact: true })).toBeFocused()
      await page.evaluate(() => {
        const browser = globalThis as typeof globalThis & { requestAnimationFrame(callback: (time: number) => void): number }
        const nativeFrame = browser.requestAnimationFrame.bind(browser)
        browser.requestAnimationFrame = callback => callback.toString().includes('.focus(')
          ? Number(setTimeout(() => nativeFrame(callback), 750)) : nativeFrame(callback)
      })
      await page.keyboard.press('Enter')
      await browserExpect(page.getByRole('heading', { name: 'Delivery', exact: true })).toBeVisible()
      for (const number of [4, 5, 6]) await enterAnswer(number)
      await page.keyboard.press('Tab')
      await browserExpect(page.getByRole('button', { name: 'Back', exact: true })).toBeFocused()
      await page.keyboard.press('Tab')
      await browserExpect(page.getByRole('button', { name: 'Review answers', exact: true })).toBeFocused()
      await page.keyboard.press('Enter')
      await browserExpect(page.getByRole('heading', { name: 'Review your answers', exact: true })).toBeFocused()
      for (const number of [1, 2, 3, 4, 5, 6]) {
        await browserExpect(answer(number)).toHaveValue(`Value ${number}`)
        await browserExpect(answer(number)).not.toBeEditable()
      }
      await auditAccessibility(page)
    } finally { await browser.close() }
  })
}, 35_000)

test.runIf(databaseTests)('resumes a real browser upload after a lost response and frees the only slot when the file is removed', async () => {
  await withPublishedForm('single', 0, async url => {
    const browser = await chromium.launch()
    let release = () => {}
    const progressVisible = new Promise<void>(resolve => { release = resolve })
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US', bypassCSP: true })
      const carried: string[] = []
      let lost = false
      let recoveredAt: string | null = null
      const chunk = 1024 ** 2
      await page.route('**/api/public/v1/uploads/*', async route => {
        const request = route.request()
        if (request.method() === 'HEAD') {
          const response = await route.fetch()
          recoveredAt = response.headers()['upload-offset'] ?? null
          await route.fulfill({ response })
          return
        }
        if (request.method() !== 'PATCH') { await route.continue(); return }
        const offset = request.headers()['upload-offset'] ?? ''
        carried.push(offset)
        if (!lost && offset === '0') {
          lost = true
          const accepted = await route.fetch()
          expect(accepted.status()).toBe(204)
          await route.abort()
          return
        }
        if (offset === String(chunk)) await progressVisible
        await route.continue()
      })
      await page.goto(url)
      await browserExpect(page.getByRole('button', { name: 'Choose file', exact: true })).toBeVisible()
      const input = page.locator('input[type="file"]')
      await input.setInputFiles({ name: 'receipt.txt', mimeType: 'text/plain', buffer: Buffer.alloc(2 * chunk + 13, 0x61) })
      const progress = page.getByRole('progressbar', { name: 'Uploading receipt.txt' })
      await browserExpect(progress).toHaveAttribute('value', String(chunk))
      const progressBox = await progress.boundingBox() ?? expect.unreachable('Progress bar is missing')
      const card = await progress.locator('..').boundingBox() ?? expect.unreachable('Progress card is missing')
      expect(progressBox.width).toBeGreaterThan(card.width * 0.85)
      expect(progressBox.x).toBeGreaterThan(card.x + 8)
      expect(recoveredAt).toBe(String(chunk))
      release()
      await browserExpect(page.getByText('receipt.txt', { exact: true })).toBeVisible()
      expect(carried).toEqual(['0', String(chunk), String(2 * chunk)])
      await page.addScriptTag({ content: axe.source })
      await auditAccessibility(page)
      await page.getByRole('button', { name: 'Remove receipt.txt', exact: true }).click()
      await browserExpect(page.getByText('receipt.txt', { exact: true })).toHaveCount(0)
      await input.setInputFiles({ name: 'replacement.txt', mimeType: 'text/plain', buffer: Buffer.from('second file') })
      await browserExpect(page.getByText('replacement.txt', { exact: true })).toBeVisible()
    } finally { release(); await browser.close() }
  }, 'attachment')
}, 35_000)

test.runIf(databaseTests)('saves, replaces and removes a typed signature through the private runtime upload', async () => {
  await withPublishedForm('single', 0, async url => {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: 'en-US' })
      await page.goto(url)
      async function sign(action: 'Add signature' | 'Replace signature', name: string) {
        await page.getByRole('button', { name: action, exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByRole('tab', { name: 'Type name', exact: true }).click()
        await dialog.getByRole('textbox', { name: 'Full name', exact: true }).fill(name)
        const sealed = page.waitForResponse(response => response.url().includes('/api/public/v1/uploads/')
          && response.request().method() === 'PATCH' && response.status() === 204)
        await dialog.getByRole('button', { name: 'Save signature', exact: true }).click()
        const response = await sealed
        await browserExpect(dialog).not.toBeVisible()
        await browserExpect(page.getByRole('img', { name: 'Saved signature' })).toBeVisible()
        expect(response.headers()['x-wf-file-type']).toBe('image/png')
        return response.headers()['x-wf-file-id']
      }
      const first = await sign('Add signature', 'Sample Person')
      const second = await sign('Replace signature', 'Second Sample')
      expect(first).toMatch(/^fil_/u)
      expect(second).toMatch(/^fil_/u)
      expect(second).not.toBe(first)
      await page.getByRole('button', { name: 'Remove signature', exact: true }).click()
      await browserExpect(page.getByRole('button', { name: 'Add signature', exact: true })).toBeFocused()
    } finally { await browser.close() }
  }, 'signature')
}, 35_000)

test.runIf(databaseTests && process.env.WRONGFORM_LIGHTHOUSE === '1')('keeps the production runtime inside its Lighthouse and gzip budgets', async () => {
  const assets = join(runtimeDirectory, 'assets')
  const bundles = (await readdir(assets)).filter(name => name.endsWith('.js'))
  const transferSizes = await Promise.all(bundles.map(async name => gzipSync(await readFile(join(assets, name))).length))
  const gzipBytes = transferSizes.reduce((sum, size) => sum + size, 0)
  expect(gzipBytes).toBeGreaterThan(0)
  expect(gzipBytes).toBeLessThan(120_000)
  await withPublishedForm('single', 50, async (url, directory) => {
    const samples = []
    for (let index = 0; index < 3; index++) {
      const report = join(directory, `lighthouse-${index}.json`)
      await run('pnpm', ['exec', 'lighthouse', url, '--quiet', '--only-audits=largest-contentful-paint', '--form-factor=mobile',
        '--throttling-method=simulate', '--output=json', `--output-path=${report}`, '--chrome-flags=--headless --no-sandbox'], {
        cwd: fileURLToPath(new URL('../', import.meta.url)), env: { ...process.env, CHROME_PATH: chromium.executablePath() }, timeout: 35_000,
      })
      const result = v.object({ audits: v.object({ 'largest-contentful-paint': v.object({ numericValue: v.number() }) }) })
        .parse(JSON.parse(await readFile(report, 'utf8')))
      samples.push(result.audits['largest-contentful-paint'].numericValue)
    }
    samples.sort((left, right) => left - right)
    const median = samples[1] ?? expect.unreachable('Missing Lighthouse sample')
    process.stdout.write(JSON.stringify({ runtimeGzipBytes: gzipBytes, lighthouseLcpMs: samples, median }) + '\n')
    expect(median, `Slow 4G LCP samples: ${samples.join(', ')} ms`).toBeLessThan(2_000)
  })
}, 120_000)

test.runIf(databaseTests).each(['single', 'wizard'] as const)('submits the %s form, focuses server issues and retries the same saved receipt', async mode => {
  await withPublishedForm(mode, mode === 'single' ? 1 : 4, async url => {
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage({ viewport: mode === 'single' ? { width: 1440, height: 900 } : { width: 390, height: 844 },
        locale: 'en-US', bypassCSP: true })
      const keys: string[] = []
      const requestBodies: string[] = []
      await page.route('**/api/public/v1/sessions/*/submit', async route => {
        const headers = await route.request().allHeaders()
        keys.push(headers['idempotency-key'] ?? '')
        requestBodies.push(route.request().postData() ?? '')
        const response = await route.fetch()
        if (keys.length === 2) {
          expect(response.status()).toBe(200)
          await route.abort()
        } else await route.fulfill({ response })
      })
      await page.goto(url)
      const answer = (index: number) => page.getByRole('textbox', { name: 'Answer ' + index })
      const submit = () => page.getByRole('button', { name: 'Send response', exact: true })
      const review = () => page.getByRole('button', { name: 'Review answers', exact: true })
      const advance = () => page.getByRole('button', { name: 'Continue', exact: true })
      await answer(1).fill('Change this')
      if (mode === 'wizard') {
        await answer(2).fill('Two')
        await answer(3).fill('Three')
        await advance().press('Enter')
        await answer(4).fill('Four')
        await review().press('Enter')
      }
      await browserExpect(submit()).toBeVisible({ timeout: 3_000 })
      await submit().press('Enter')
      await browserExpect(answer(1)).toBeFocused()
      await browserExpect(answer(1)).toHaveAttribute('aria-invalid', 'true')
      await browserExpect(page.getByText('Enter the revised answer.')).toBeVisible()
      await answer(1).fill('Corrected')
      if (mode === 'wizard') {
        await advance().press('Enter')
        await review().press('Enter')
      }
      await submit().press('Enter')
      await browserExpect(page.getByText('The response could not be sent. Your answers are still here.')).toBeVisible()
      await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter')
      const confirmation = page.getByRole('heading', { name: 'Thank you', exact: true })
      await browserExpect(confirmation).toBeFocused()
      await browserExpect(page.getByText('Response number 1')).toBeVisible()
      expect(keys).toHaveLength(3)
      expect(keys[0]).not.toBe(keys[1])
      expect(keys[1]).toBeTruthy()
      expect(keys[2]).toBe(keys[1])
      expect(requestBodies[2]).toBe(requestBodies[1])
      await page.addScriptTag({ content: axe.source })
      await auditAccessibility(page)
    } finally { await browser.close() }
  }, undefined, true)
}, 35_000)
