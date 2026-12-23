import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from '@playwright/test'
import type { ClientPluginBundle } from '@wrongform/kernel'
import { build } from 'vite'
import { expect, test, vi } from 'vitest'
import { startServer } from '../main.js'
import { loadAdminSpa } from './admin-spa.js'
import { createHttpApp } from './app.js'
import { loadBrowserAssets } from './browser-assets.js'
import { createPluginAssets } from './plugin-assets.js'
import { loadRuntimeSpa } from './runtime-spa.js'
import type { HttpSecurityOptions } from './security.js'

const origin = 'http://wrongform.test'
const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }
const marker = '<!-- wrongform:import-map -->'
const builderModule = '@wrongform/plugin-demo-admin/builder'
const runtimeModule = '@wrongform/plugin-demo-admin/runtime'
const builderCode = 'export const value = "Tenant A settings"'
const runtimeCode = 'export { useState } from "react"'
const permissions = { tenant: new Set<string>(), workspaces: new Map<string, ReadonlySet<string>>() }
const bundle: ClientPluginBundle = {
  pluginId: 'demo-admin', version: '1.0.0', entry: 'builder', trust: 'core',
  integrity: `sha256-${createHash('sha256').update(builderCode).digest('base64')}`,
}
const runtime: ClientPluginBundle = {
  ...bundle, entry: 'runtime', integrity: `sha256-${createHash('sha256').update(runtimeCode).digest('base64')}`,
}

function fixtureKernel() {
  return {
    listClientBundles: vi.fn(async (tenantId: string) => tenantId === 'tenant-a' ? [bundle, runtime] : []),
    async readClientBundle(id: string, version: string, entry: string) {
      if (id === bundle.pluginId && version === bundle.version && entry === bundle.entry) {
        return { ...bundle, bytes: Buffer.from(builderCode) }
      }
      if (id === runtime.pluginId && version === runtime.version && entry === runtime.entry) {
        return { ...runtime, bytes: Buffer.from(runtimeCode) }
      }
    },
    jobs: { async startWorker() {} },
    async stop() {},
  }
}

test('only serves browser asset formats from the admin and respondent distributions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-browser-file-types-'))
  const allowed = [
    ['main.js', 'text/javascript'],
    ['site.CSS', 'text/css'],
    ['module.wasm', 'application/wasm'],
    ['logo.png', 'image/png'],
    ['face.woff2', 'font/woff2'],
  ] as const
  const ignored = ['main.js.map', 'source.ts', 'debug.json', 'trace.txt', 'private.html']
  try {
    const assets = join(directory, 'assets')
    await mkdir(assets)
    await writeFile(join(directory, 'index.html'), marker)
    await Promise.all([...allowed.map(([file]) => file), ...ignored].map(file =>
      writeFile(join(assets, file), 'synthetic browser fixture')))
    const plugins = createPluginAssets({ kernel: fixtureKernel() })
    const [adminSpa, runtimeSpa] = await Promise.all([loadAdminSpa(directory, plugins), loadRuntimeSpa(directory, plugins)])
    const app = createHttpApp({ version: '1.0.0', readiness, adminSpa, routes: [runtimeSpa.route] })
    for (const prefix of ['/admin/assets/', '/_runtime/assets/']) {
      for (const [file, type] of allowed) {
        const response = await app.fetch(new Request(origin + prefix + file))
        expect(response.status, prefix + file).toBe(200)
        expect(response.headers.get('content-type'), prefix + file).toContain(type)
        expect(await response.text()).toBe('synthetic browser fixture')
      }
      for (const file of ignored) {
        for (const method of ['GET', 'HEAD']) {
          const response = await app.fetch(new Request(origin + prefix + file, { method, headers: { Accept: 'text/html' } }))
          expect(response.status, method + ' ' + prefix + file).toBe(404)
        }
      }
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('preserves bundled SVG bytes and only declares UTF-8 when both the bytes and XML declaration allow it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-browser-svg-'))
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>Café</title></svg>'
  const fixtures = [
    { file: 'utf8.svg', bytes: Buffer.from(svg), type: 'image/svg+xml; charset=utf-8' },
    { file: 'utf8-bom.svg', bytes: Buffer.from('\uFEFF<?xml version="1.0" encoding="UTF-8"?>' + svg), type: 'image/svg+xml; charset=utf-8' },
    { file: 'latin.svg', bytes: Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?>' + svg, 'latin1'), type: 'image/svg+xml' },
    { file: 'ascii.svg', bytes: Buffer.from("<?xml version='1.0' encoding='windows-1252'?>" + svg.replace('Café', 'Cafe')), type: 'image/svg+xml' },
    { file: 'utf16.svg', bytes: Buffer.from('\uFEFF' + svg, 'utf16le'), type: 'image/svg+xml' },
    { file: 'utf16le.svg', bytes: Buffer.from('<?xml version="1.0" encoding="UTF-16LE"?>' + svg, 'utf16le'), type: 'image/svg+xml' },
  ]
  try {
    const assets = join(directory, 'assets')
    await mkdir(assets)
    await writeFile(join(directory, 'index.html'), marker)
    await Promise.all(fixtures.map(({ file, bytes }) => writeFile(join(assets, file), bytes)))
    const plugins = createPluginAssets({ kernel: fixtureKernel() })
    const [adminSpa, runtimeSpa] = await Promise.all([loadAdminSpa(directory, plugins), loadRuntimeSpa(directory, plugins)])
    const app = createHttpApp({ version: '1.0.0', readiness, adminSpa, routes: [runtimeSpa.route] })
    for (const prefix of ['/admin/assets/', '/_runtime/assets/']) {
      for (const { file, bytes, type } of fixtures) {
        const url = origin + prefix + file
        const response = await app.fetch(new Request(url))
        expect(response.status, url).toBe(200)
        expect(response.headers.get('content-type'), url).toBe(type)
        const etag = response.headers.get('etag')
        expect(etag).toBe(`"${createHash('sha256').update(bytes).digest('hex')}"`)
        expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
        const head = await app.fetch(new Request(url, { method: 'HEAD' }))
        expect(head.status, url).toBe(200)
        expect(head.headers.get('content-type'), url).toBe(type)
        expect(head.headers.get('etag')).toBe(etag)
        expect(head.body).toBeNull()
      }
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

const authenticate: NonNullable<HttpSecurityOptions['authenticate']> = ({ request }) => {
  if (request.headers.get('authorization') === 'Bearer verified') {
    return { kind: 'apiKey', id: 'key-a', tenantId: 'tenant-a', permissions }
  }
  if (request.headers.get('cookie') === '__Host-wf_session=verified') {
    return { kind: 'session', id: 'user-a', tenantId: 'tenant-a', permissions, csrfToken: 'expected' }
  }
  if (request.headers.get('cookie') === '__Host-wf_session=verified-other') {
    return { kind: 'session', id: 'user-b', tenantId: 'tenant-b', permissions, csrfToken: 'other' }
  }
  return null
}

test('distinguishes documents from assets and supplies only the authenticated admin tenant map', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-admin-assets-'))
  try {
    const dist = join(directory, 'dist')
    await mkdir(join(dist, 'assets'), { recursive: true })
    await Promise.all([
      writeFile(join(dist, 'index.html'), `<!DOCTYPE html><html><head>${marker}</head><body>Admin shell</body></html>`),
      writeFile(join(dist, 'assets', 'main.js'), 'export {}'),
      writeFile(join(dist, 'assets', 'main.js.map'), '{}'),
      writeFile(join(dist, '.private.json'), '{}'),
      writeFile(join(directory, 'outside.js'), '// outside'),
    ])
    await symlink(join(directory, 'outside.js'), join(dist, 'assets', 'linked.js'))
    const kernel = fixtureKernel()
    const pluginAssets = createPluginAssets({ kernel, sharedModules: {
      'test</script>': { url: '/shared.js', integrity: bundle.integrity },
    } })
    const adminSpa = await loadAdminSpa(dist, pluginAssets)
    const verifyIdentity = vi.fn(authenticate)
    const app = createHttpApp({ version: '1.0.0', readiness, adminSpa, security: { authenticate: verifyIdentity } })
    const fetch = (path: string, init?: RequestInit) => app.fetch(new Request(origin + path, init))

    const redirect = await fetch('/admin?view=setup')
    expect(redirect.status).toBe(308)
    expect(redirect.headers.get('location')).toBe('/admin/?view=setup')
    const staticAsset = await fetch('/admin/assets/main.js')
    expect(staticAsset.status).toBe(200)
    expect(staticAsset.headers.get('content-type')).toContain('javascript')
    expect(await staticAsset.text()).toBe('export {}')
    const etag = staticAsset.headers.get('etag') ?? expect.unreachable('Expected a static ETag')
    expect((await fetch('/admin/assets/main.js', { headers: { 'If-None-Match': `W/${etag}` } })).status).toBe(304)
    const head = await fetch('/admin/assets/main.js', { method: 'HEAD' })
    expect(head.headers.get('content-length')).toBe('9')
    expect(await head.text()).toBe('')
    for (const path of [
      '/admin/assets/missing.js', '/admin/assets/missing', '/admin/assets/main.js.map', '/admin/.private.json',
      '/admin/assets/linked.js', '/admin/assets/main.js%2F',
    ]) {
      expect((await fetch(path, { headers: { Accept: 'text/html' } })).status).toBe(404)
    }
    expect((await fetch('/admin/settings/members')).status).toBe(404)
    expect((await fetch('/admin/settings/members', { headers: { Accept: 'text/html;q=0, */*;q=1' } })).status).toBe(404)
    expect(verifyIdentity).not.toHaveBeenCalled()

    const homepage = await fetch('/', { headers: { Cookie: '__Host-wf_session=verified' } })
    expect(homepage.status).toBe(200)
    expect(homepage.headers.get('content-type')).toContain('text/html')
    expect(homepage.headers.get('cache-control')).toBe('no-store')
    const publicHtml = await homepage.text()
    expect(publicHtml).toContain('Admin shell')
    expect(publicHtml).not.toContain(builderModule)
    expect(verifyIdentity).not.toHaveBeenCalled()
    expect(kernel.listClientBundles).not.toHaveBeenCalled()
    const privateHost = createHttpApp({
      version: '1.0.0', readiness, adminSpa,
      security: { customDomains: async request => ({ request, customDomain: { origin, tenantId: 'tenant-a' } }) },
    })
    expect((await privateHost.fetch(new Request(origin + '/'))).status).toBe(404)

    const anonymous = await fetch('/admin/')
    const anonHtml = await anonymous.text()
    expect(anonHtml).toContain('Admin shell')
    expect(anonHtml).toContain('test\\u003c/script>')
    expect(anonHtml).not.toContain(builderModule)
    const bearer = await fetch('/admin/index.html', { headers: { Authorization: 'Bearer verified' } })
    expect(await bearer.text()).not.toContain(builderModule)
    expect(kernel.listClientBundles).not.toHaveBeenCalled()

    const member = await fetch('/admin/settings/members?tenant=other-tenant', {
      headers: { Accept: 'text/html;q=0.7', Cookie: '__Host-wf_session=verified' },
    })
    expect(member.status).toBe(200)
    expect(member.headers.get('cache-control')).toBe('no-store')
    const nonce = /'nonce-([^']+)'/.exec(member.headers.get('content-security-policy') ?? '')?.[1]
    expect(nonce).toBeTruthy()
    const html = await member.text()
    expect(html).toContain(`type="importmap" nonce="${nonce}"`)
    expect(html).toContain(builderModule)
    expect(html).toContain('/_plugins/demo-admin/1.0.0/builder.js')
    expect(html).not.toContain(runtimeModule)
    expect(html).not.toContain('data-wf-built-in-plugins')
    expect(kernel.listClientBundles).toHaveBeenCalledExactlyOnceWith('tenant-a')

    const formEditor = '/admin/forms/frm_00000000000000000000000001/builder'
    const renderEditor = (cookie: string) => fetch(formEditor, { headers: { Accept: 'text/html', Cookie: cookie } })
    const editorHtml = await (await renderEditor('__Host-wf_session=verified')).text()
    expect(editorHtml).toContain(runtimeModule)
    expect(editorHtml).toContain('data-wf-editor-form="frm_00000000000000000000000001" data-wf-editor-tenant="tenant-a"')
    expect(editorHtml).toContain('data-wf-built-in-plugins="demo-admin"')
    const otherEditor = await (await renderEditor('__Host-wf_session=verified-other')).text()
    expect(otherEditor).not.toContain(runtimeModule)
    expect(otherEditor).not.toContain('data-wf-built-in-plugins')
    expect(otherEditor).toContain('data-wf-editor-tenant="tenant-b"')
    const anonymousEditor = await (await renderEditor('')).text()
    expect(anonymousEditor).not.toContain(runtimeModule)
    expect(anonymousEditor).not.toContain('data-wf-editor-form')
    const renderLibrary = (cookie: string) => fetch('/admin/forms', { headers: { Accept: 'text/html', Cookie: cookie } })
    expect(await (await renderLibrary('__Host-wf_session=verified')).text()).toContain(runtimeModule)
    expect(await (await renderLibrary('__Host-wf_session=verified-other')).text()).not.toContain(runtimeModule)
    await writeFile(join(dist, 'index.html'), `<script type="module" src="/admin/assets/main.js"></script>${marker}`)
    await expect(loadAdminSpa(dist, pluginAssets)).rejects.toMatchObject({ code: 'http.invalid_admin_spa' })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('loads the built admin application and verified modules from a deep Chromium navigation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-admin-browser-'))
  try {
    const dist = join(directory, 'dist')
    const sharedDirectory = join(directory, 'shared')
    await Promise.all([
      writeFile(join(directory, 'index.html'), `<!DOCTYPE html><html><head>${marker}</head>
        <body><main id="content"></main><script type="module" src="/main.js"></script></body></html>`),
      writeFile(join(directory, 'main.js'), `
        import { v } from '@oxog/vld'
        import { useState } from 'react'
        import './style.css'
        const { value } = await import('${builderModule}')
        const runtime = await import('${runtimeModule}')
        document.querySelector('#content').textContent = v.string().parse(value) + (runtime.useState === useState ? ' + shared React' : '')
      `),
      writeFile(join(directory, 'style.css'), 'main { color: rgb(0, 72, 64); }'),
    ])
    await build({
      root: directory, base: '/admin/', configFile: false, logLevel: 'error',
      build: { outDir: dist, rolldownOptions: { external: ['@oxog/vld', 'react', builderModule, runtimeModule] } },
    })
    const bundleTool = fileURLToPath(import.meta.resolve('@wrongform/browser-assets/cli'))
    await promisify(execFile)(process.execPath, [bundleTool, sharedDirectory])
    const shared = await loadBrowserAssets(sharedDirectory)
    const kernel = fixtureKernel()
    const plugins = createPluginAssets({ kernel, sharedModules: shared.modules, sharedIntegrity: shared.integrity })
    const adminSpa = await loadAdminSpa(dist, plugins)
    const app = createHttpApp({
      version: '1.0.0', readiness, routes: [plugins.route, shared.route], adminSpa, security: { authenticate },
    })
    const server = await startServer({
      mode: 'api', kernel, http: { app, hostname: '127.0.0.1', port: 0 }, async closeInfrastructure() {},
    })
    try {
      const address = server.address ?? expect.unreachable('Expected a listening address')
      const base = `http://127.0.0.1:${address.port}`
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        await page.context().addCookies([{ name: '__Host-wf_session', value: 'verified', domain: new URL(base).hostname, path: '/', secure: true }])
        const errors: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        const response = await page.goto(`${base}/admin/forms/frm_00000000000000000000000001/builder?tenant=tenant-b`)
        expect(response?.status()).toBe(200)
        const main = page.locator('main')
        await vi.waitFor(async () => expect(await main.textContent(), errors.join('\n')).toBe('Tenant A settings + shared React'))
        expect(await main.evaluate(element => getComputedStyle(element).color)).toBe('rgb(0, 72, 64)')
        expect(errors).toEqual([])
      } finally {
        await browser.close()
      }
    } finally {
      await server.stop()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}, 20_000)
