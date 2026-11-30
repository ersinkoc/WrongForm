import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from '@playwright/test'
import { expect, test, vi } from 'vitest'
import { startServer } from '../main.js'
import { createHttpApp } from './app.js'
import { loadBrowserAssets } from './browser-assets.js'
import { createPluginAssets } from './plugin-assets.js'

const bundle = fileURLToPath(import.meta.resolve('@wrongform/browser-assets/cli'))
const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }
const kernel = {
  async listClientBundles() { return [] },
  async readClientBundle() { return undefined },
  jobs: { async startWorker() {} },
  async stop() {},
}

test('production browser assets resolve through one import map and share React with the UI', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-shared-browser-'))
  try {
    await promisify(execFile)(process.execPath, [bundle, directory])
    expect(await readFile(join(directory, 'licenses.md'), 'utf8')).toMatch(/\breact\b/i)
    const shared = await loadBrowserAssets(directory)
    const pluginAssets = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
    const map = await pluginAssets.importMap('tenant', { entry: 'runtime' })
    expect(Object.keys(map.imports)).toEqual(expect.arrayContaining([
      'react', 'react-dom', 'react-dom/client', 'react/jsx-runtime',
      '@wrongform/plugin-sdk', '@wrongform/plugin-sdk/client', '@wrongform/ui', '@oxog/vld',
    ]))
    expect(Object.keys(map.integrity).length).toBeGreaterThan(Object.keys(map.imports).length)

    const app = createHttpApp({ version: '1.0.0', readiness, routes: [shared.route, {
      method: 'get', path: '/test-page', operationId: 'getBrowserTestPage', summary: 'Browser test page',
      responses: { 200: { description: 'HTML' } },
      handler: ({ cspNonce }) => new Response(`
        <div id="root"></div>
        <script>document.title = 'Nonced script was bypassed'</script>
        <script type="importmap" nonce="${cspNonce}">${JSON.stringify(map)}</script>
        <script type="module" nonce="${cspNonce}">
          import React, { useState } from 'react';
          import { createPortal } from 'react-dom';
          import { createRoot } from 'react-dom/client';
          import { jsx } from 'react/jsx-runtime';
          import { defineServer } from '@wrongform/plugin-sdk';
          import { defineRuntime } from '@wrongform/plugin-sdk/client';
          import { Button, DirectionProvider } from '@wrongform/ui';
          import { v } from '@oxog/vld';
          if (React.useState !== useState || ![createPortal, defineServer, defineRuntime].every(fn => typeof fn === 'function')) {
            throw new Error('Invalid shared module exports');
          }
          function Counter() {
            const [count, setCount] = useState(0);
            return jsx(DirectionProvider, { dir: 'ltr', children: jsx(Button, {
              onClick: () => setCount(count + 1), children: v.number().parse(count)
            }) });
          }
          createRoot(document.getElementById('root')).render(jsx(Counter, {}));
        </script>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }),
    }] })
    const reactUrl = map.imports.react ?? expect.unreachable('Expected React URL')
    const request = (path: string, method = 'GET') => app.fetch(new Request(`http://wrongform.test${path}`, { method }))
    const response = await request(reactUrl)
    expect(response.headers.get('cache-control')).toContain('immutable')
    const bytes = await response.arrayBuffer()
    expect(map.integrity[reactUrl]).toBe(`sha256-${createHash('sha256').update(Buffer.from(bytes)).digest('base64')}`)
    const head = await request(reactUrl, 'HEAD')
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(bytes.byteLength))
    expect(await head.text()).toBe('')
    expect((await request(reactUrl.replace(/[^/]+$/, 'missing.js'))).status).toBe(404)

    const server = await startServer({
      mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 },
      kernel, async closeInfrastructure() {},
    })
    try {
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        const address = server.address ?? expect.unreachable('Expected a listening address')
        const errors: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        const pageResponse = await page.goto(`http://127.0.0.1:${address.port}/test-page`)
        expect(pageResponse?.headers()['cache-control']).toBe('no-store')
        const counter = page.getByRole('button', { name: '0', exact: true })
        await vi.waitFor(async () => expect(await counter.count(), errors.join('\n')).toBe(1))
        await counter.click({ timeout: 5_000 })
        await vi.waitFor(async () => expect(await page.getByRole('button', { name: '1', exact: true }).count()).toBe(1))
        expect(await page.title()).toBe('')
      } finally {
        await browser.close()
      }
    } finally {
      await server.stop()
    }

    const file = join(directory, basename(reactUrl))
    const original = await readFile(file)
    await writeFile(file, 'export {}')
    await expect(loadBrowserAssets(directory)).rejects.toMatchObject({ code: 'http.invalid_browser_assets' })
    await writeFile(file, original)
    await rename(file, `${file}.removed`)
    await expect(loadBrowserAssets(directory)).rejects.toMatchObject({ code: 'http.invalid_browser_assets' })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 20_000)
