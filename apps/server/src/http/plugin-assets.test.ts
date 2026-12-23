import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { createWrongformKernel, WfError } from '@wrongform/kernel'
import type { ClientPluginBundle, WrongformKernel } from '@wrongform/kernel'
import { expect, test, vi } from 'vitest'
import { startServer } from '../main.js'
import { createHttpApp } from './app.js'
import { createPluginAssets } from './plugin-assets.js'
import type { PluginAssetsOptions } from './plugin-assets.js'

function sri(source: string): string {
  return `sha256-${createHash('sha256').update(source).digest('base64')}`
}

const source = 'import { greeting } from "shared-fixture"; export default greeting + " World"'
const runtime: ClientPluginBundle = { pluginId: 'demo-client', version: '1.2.0+test', entry: 'runtime', integrity: sri(source) }
const shared = 'export const greeting = "Hello"'
const sharedUrl = '/shared-fixture.js'
const legacyUrl = '/_plugins/demo-client/1.2.0+test/runtime.js'
const revision = createHash('sha256').update(source).digest('base64url')
const runtimeUrl = legacyUrl + '?v=' + revision
const entrySpecifier = '@wrongform/plugin-demo-client/runtime'
const js = { 'Content-Type': 'text/javascript; charset=utf-8' }

function fixture(development = false, kernel?: PluginAssetsOptions['kernel'], legacyBytes?: () => string | undefined) {
  const listClientBundles = vi.fn<WrongformKernel['listClientBundles']>(async tenantId => tenantId === 'active'
    ? [runtime, { ...runtime, entry: 'builder' }, { ...runtime, pluginId: 'other-plugin' }] : [])
  const readClientBundle = vi.fn<WrongformKernel['readClientBundle']>(async (id, version, entry) =>
    id === runtime.pluginId && version === runtime.version && entry === runtime.entry ? { ...runtime, bytes: Buffer.from(source) } : undefined)
  const assets = createPluginAssets({
    kernel: kernel ?? { listClientBundles, readClientBundle }, development,
    sharedModules: { 'shared-fixture': { url: sharedUrl, integrity: sri(shared) } },
  })
  const app = createHttpApp({
    version: '1.0.0', readiness: { postgres: () => true, migrations: () => true, criticalPlugins: () => true },
    routes: [
      {
        ...assets.route,
        handler(event) {
          const url = new URL(event.request.url)
          const cached = legacyBytes?.()
          if (cached !== undefined && url.pathname === legacyUrl && !url.search) {
            return new Response(cached, { headers: { ...js, 'Cache-Control': 'public, max-age=31536000, immutable' } })
          }
          return assets.route.handler(event)
        },
      },
      {
        method: 'get', path: sharedUrl, operationId: 'sharedTestModule', summary: 'Shared test module',
        responses: { 200: { description: 'JavaScript' } },
        handler: () => new Response(shared, { headers: js }),
      },
      {
        method: 'get', path: '/test-page', operationId: 'testPage', summary: 'Client module test page',
        responses: { 200: { description: 'HTML' } },
        async handler({ request, cspNonce }) {
          if (new URL(request.url).searchParams.has('warm-cache')) {
            return new Response('<title>Previous release</title>', { headers: { 'Content-Type': 'text/html' } })
          }
          const map = await assets.importMap('active', { entry: 'runtime', pluginIds: new Set(['demo-client']) })
          const integrity = new URL(request.url).searchParams.has('bad-integrity')
            ? { ...map.integrity, [sharedUrl]: runtime.integrity }
            : map.integrity
          return new Response(`<script type="importmap" nonce="${cspNonce}">${JSON.stringify({ ...map, integrity })}</script>
            <script type="module" nonce="${cspNonce}">
              try {
                const { default: greeting } = await import("${entrySpecifier}");
                document.title = greeting;
              } catch {
                document.title = "Import rejected";
              }
            </script>`,
          { headers: { 'Content-Type': 'text/html' } })
        },
      },
    ],
  })
  return { assets, app, listClientBundles, readClientBundle }
}

function request(path: string, method = 'GET') {
  return new Request(`http://wrongform.test${path}`, { method })
}

test('serves versioned JavaScript and its HEAD metadata with immutable caching', async () => {
  const { app, readClientBundle } = fixture()
  const get = await app.fetch(request(runtimeUrl))
  expect(get.status).toBe(200)
  expect(get.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
  expect(get.headers.get('cache-control')).toContain('immutable')
  expect(get.headers.get('x-content-type-options')).toBe('nosniff')
  expect(await get.text()).toBe(source)
  const head = await app.fetch(request(runtimeUrl, 'HEAD'))
  expect(head.status).toBe(200)
  expect(head.headers.get('content-length')).toBe(String(Buffer.byteLength(source)))
  expect(await head.text()).toBe('')
  expect(readClientBundle).toHaveBeenCalledWith('demo-client', '1.2.0+test', 'runtime')
  const legacy = await app.fetch(request(legacyUrl))
  expect(legacy.status).toBe(200)
  expect(legacy.headers.get('cache-control')).toBe('no-cache')
  expect((await app.fetch(request(legacyUrl + '?v=' + 'A'.repeat(43)))).status).toBe(404)
})

test('rejects unknown files, noncanonical paths and failed integrity verification', async () => {
  const { app, readClientBundle } = fixture()
  for (const path of [
    '/_plugins/demo-client/1.2.0+test/server.js',
    '/_plugins/demo-client/1.1.0/runtime.js',
    '/_plugins/other-plugin/1.2.0+test/runtime.js',
    '/_plugins/demo-client/1.2.0+test/%72untime.js',
  ]) {
    const result = await app.fetch(request(path))
    expect(result.status, path).toBe(404)
    expect(result.headers.get('cache-control')).toBe('no-store')
  }
  expect(readClientBundle.mock.calls.map(call => call[2])).toEqual(['runtime', 'runtime'])
  readClientBundle.mockRejectedValueOnce(new WfError('plugin.integrity_mismatch', 'A private diagnostics path'))
  const failure = await app.fetch(request(runtimeUrl))
  expect(failure.status).toBe(500)
  expect(await failure.json()).toMatchObject({ detail: 'Internal Server Error', code: 'plugin.integrity_mismatch' })
  expect(failure.headers.get('cache-control')).toBe('no-store')
})

test('builds the tenant and environment-specific import map with URL integrity records', async () => {
  const { assets } = fixture()
  expect(await assets.importMap('active', { entry: 'runtime', pluginIds: new Set(['demo-client']) })).toEqual({
    imports: { 'shared-fixture': sharedUrl, [entrySpecifier]: runtimeUrl },
    integrity: { [sharedUrl]: sri(shared), [runtimeUrl]: runtime.integrity },
  })
  expect((await assets.importMap('active', { entry: 'builder' })).imports).toEqual({
    'shared-fixture': sharedUrl,
    '@wrongform/plugin-demo-client/builder': '/_plugins/demo-client/1.2.0+test/builder.js?v=' + revision,
  })
  expect((await assets.importMap('disabled', { entry: 'runtime' })).imports).toEqual({ 'shared-fixture': sharedUrl })
})

test('serves earlier publications from newer built-in bundles only', async () => {
  const { assets, listClientBundles } = fixture()
  const release = { ...runtime, version: '1.2.0' }
  const map = async (trust: 'core' | 'platform', published: string) => {
    listClientBundles.mockResolvedValueOnce([{ ...release, trust }])
    return Object.keys((await assets.importMap('active', { entry: 'runtime', pluginVersions: { 'demo-client': published } })).imports).includes(entrySpecifier)
  }
  expect(await map('core', '1.1.0')).toBe(true)
  expect(await map('core', '1.3.0')).toBe(false)
  expect(await map('platform', '1.1.0')).toBe(false)
  expect(await map('platform', '1.2.0')).toBe(true)
  listClientBundles.mockResolvedValueOnce([{ ...release, trust: 'core' }, { ...release, pluginId: 'other', trust: 'platform' }])
  expect(await assets.builtInPlugins('active')).toEqual(['demo-client'])
})

test('development maps use the active digest and their responses are never cached', async () => {
  const { assets, app, listClientBundles, readClientBundle } = fixture(true)
  const { imports, integrity } = await assets.importMap('active', { entry: 'runtime' })
  const url = imports[entrySpecifier] ?? expect.unreachable('Expected a runtime URL')
  expect(url).toMatch(/^\/_plugins\/demo-client\/1\.2\.0\+test\/runtime\.js\?v=[a-zA-Z0-9_-]{43}$/)
  expect(integrity[url]).toBe(runtime.integrity)
  const served = await app.fetch(request(url))
  expect(served.status).toBe(200)
  expect(served.headers.get('cache-control')).toBe('no-store')
  const changed = { ...runtime, integrity: sri('export {}') }
  listClientBundles.mockResolvedValueOnce([changed])
  const next = await assets.importMap('active', { entry: 'runtime' })
  expect(next.imports[entrySpecifier]).not.toBe(url)
  expect(next.integrity[next.imports[entrySpecifier] ?? '']).toBe(changed.integrity)
  readClientBundle.mockResolvedValueOnce({ ...changed, bytes: Buffer.from('export {}') })
  expect((await app.fetch(request(url))).status).toBe(404)
})

test('Chromium loads the verified plugin and its shared dependency with old bytes cached under the same package version', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-plugin-assets-'))
  try {
    const installation = { id: runtime.pluginId, version: runtime.version, package: '@fixture/demo-client', trust: 'platform' } as const
    const root = join(directory, 'node_modules', installation.package)
    const dist = join(root, 'dist')
    await mkdir(dist, { recursive: true })
    await Promise.all([
      writeFile(join(root, 'package.json'), JSON.stringify({ name: installation.package, version: installation.version, type: 'module' })),
      writeFile(join(dist, 'plugin.json'), JSON.stringify({
        id: installation.id, version: installation.version, trust: installation.trust, engine: '*',
        displayName: { en: 'Demo' }, description: { en: 'Demo' }, author: 'WrongForm', license: 'MIT',
        entries: { runtime: './runtime.js' }, integrity: { runtime: runtime.integrity },
      })),
      writeFile(join(dist, 'runtime.js'), source),
      writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({
        version: 1, plugins: { [installation.id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions: [] } },
      })),
    ])
    const kernel = await createWrongformKernel({
      directory, plugins: [installation], enabledPluginIds: tenant => new Set(tenant === 'active' ? [installation.id] : []),
      hookLogger: { warn() {}, error() {} },
    })
    const previous = '/* previous build */' + source
    let warming = true
    const { app } = fixture(false, kernel, () => warming ? previous : undefined)
    const server = await startServer({
      mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 },
      kernel, async closeInfrastructure() {},
    })
    try {
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        const address = server.address ?? expect.unreachable('Expected an HTTP address')
        const url = `http://127.0.0.1:${address.port}/test-page`
        await page.goto(url + '?warm-cache')
        expect(await page.evaluate(async path => (await fetch(path)).text(), legacyUrl)).toBe(previous)
        warming = false
        const reply = await page.goto(url)
        expect(reply?.status()).toBe(200)
        await vi.waitFor(async () => expect(await page.title()).toBe('Hello World'))
        await page.goto(`${url}?bad-integrity`)
        await vi.waitFor(async () => expect(await page.title()).toBe('Import rejected'))
      } finally {
        await browser.close()
      }
    } finally {
      await server.stop()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 15_000)
