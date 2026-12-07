import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium } from '@playwright/test'
import { v } from '@oxog/vld'
import { createWrongformKernel, WfError } from '@wrongform/kernel'
import type { ClientPluginEntry } from '@wrongform/kernel'
import { expect, test } from 'vitest'
import { createHttpApp, createPluginAssets, loadBrowserAssets, startServer } from '../src/index.js'
import type { ClientImportMap, HttpRoute } from '../src/index.js'

const run = promisify(execFile)
const pluginCli = fileURLToPath(new URL('../../../tooling/create-wrongform-plugin/dist/cli.js', import.meta.url))
const browserCli = fileURLToPath(import.meta.resolve('@wrongform/browser-assets/cli'))
const pluginSource = new URL('../../../plugins/example-hello/', import.meta.url)
const installation = { id: 'example-hello', package: '@wrongform/plugin-example-hello', version: '0.1.0', trust: 'platform' } as const
const permissions = ['hooks:form.beforePublish', 'events:subscribe:tenant.created', 'http:routes']
const entrySchema = v.enum(['runtime', 'builder', 'print'])
const tenantId = 'example-tenant'
const readiness = { postgres: () => true, migrations: () => true, criticalPlugins: () => true }

async function installPlugin(directory: string) {
  const root = join(directory, 'node_modules', installation.package)
  await mkdir(root, { recursive: true })
  await Promise.all([
    cp(new URL('src/', pluginSource), join(root, 'src'), { recursive: true }),
    cp(new URL('package.json', pluginSource), join(root, 'package.json')),
    cp(new URL('wrongform.plugin.ts', pluginSource), join(root, 'wrongform.plugin.ts')),
    symlink(fileURLToPath(new URL('node_modules/', pluginSource)), join(root, 'node_modules'), 'junction'),
    writeFile(join(directory, 'wrongform.plugins.lock.json'), JSON.stringify({ version: 1, plugins: {
      [installation.id]: { package: installation.package, version: installation.version, trust: installation.trust, permissions },
    } })),
  ])
  await run(process.execPath, [pluginCli, 'build', '--directory', root])
}

function pageHtml(entry: ClientPluginEntry, importMap: ClientImportMap, nonce: string): string {
  return `<!doctype html><label id="name-label" for="name">Hello</label><div id="view"></div><output id="registrations"></output>
    <script type="importmap" nonce="${nonce}">${JSON.stringify(importMap)}</script>
    <script type="module" nonce="${nonce}">
      import { jsx } from 'react/jsx-runtime';
      import { createRoot } from 'react-dom/client';
      const { default: setup } = await import('@wrongform/plugin-example-hello/${entry}');
      const registrations = [];
      const root = createRoot(document.getElementById('view'));
      const contexts = {
        runtime: {
          fields: {
            register(definition) { registrations.push(['field', definition.name]); },
            registerRenderer(name, component) {
              registrations.push(['renderer', name]);
              root.render(jsx(component, {
                props: { placeholder: '' }, value: 'Ada', state: { enabled: true, readonly: false },
                mode: 'fill', ids: { input: 'name', label: 'name-label' }, onChange() {}, onBlur() {},
              }));
            },
          },
          functions: { register(definition) { registrations.push(['function', definition.name, definition.impl(['Ada'])]); } },
        },
        builder: { palette: { add(entry) { registrations.push(['palette', entry.type]); } } },
        print: { fields: { registerPrinter(name, component) {
          registrations.push(['printer', name]);
          root.render(jsx(component, { value: 'Ada' }));
        } } },
      };
      await setup(contexts[${JSON.stringify(entry)}]);
      document.getElementById('registrations').textContent = JSON.stringify(registrations);
    </script>`
}

test('installs the packaged example on the live server and runs all three client entries in Chromium', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-plugin-environments-'))
  try {
    const shared = join(directory, 'shared')
    await Promise.all([installPlugin(directory), run(process.execPath, [browserCli, shared])])
    const browserAssets = await loadBrowserAssets(shared)
    const kernel = await createWrongformKernel({
      directory, plugins: [installation], hookLogger: { warn() {}, error() {} },
      enabledPluginIds: tenant => new Set(tenant === tenantId ? [installation.id] : []),
    })
    const assets = createPluginAssets({ kernel, sharedModules: browserAssets.modules, sharedIntegrity: browserAssets.integrity })
    const pageRoute: HttpRoute = {
      method: 'get', path: '/view/{entry}', operationId: 'pluginEnvironmentFixture', summary: 'Plugin environment fixture',
      parameters: [{ name: 'entry', in: 'path', required: true, schema: entrySchema }], responses: { 200: { description: 'HTML' } },
      async handler({ params, cspNonce }) {
        const entry = entrySchema.safeParse(params.entry)
        if (!entry.success) throw new WfError('http.not_found', 'Unknown environment')
        const map = await assets.importMap(tenantId, { entry: entry.data })
        return new Response(pageHtml(entry.data, map, cspNonce), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      },
    }
    const app = createHttpApp({ version: '1.0.0', readiness, pluginRoutes: kernel, routes: [assets.route, browserAssets.route, pageRoute] })
    const server = await startServer({ mode: 'api', http: { app, hostname: '127.0.0.1', port: 0 }, kernel, async closeInfrastructure() {} })
    try {
      const address = server.address ?? expect.unreachable('Expected a listening address')
      const origin = `http://127.0.0.1:${address.port}`
      expect(kernel.plugins.status(installation.id)).toEqual({ state: 'ready' })
      expect(kernel.registries.fields.get('example-hello/hello')).toBeDefined()
      expect(kernel.registries.functions.get('example-hello/hello.greet')).toBeDefined()
      expect(kernel.registries.aiTools.get('example-hello/greet')).toMatchObject({ features: ['builder.chat'] })
      expect(kernel.events.consumers.get('example-hello.observe-tenant')?.pattern).toBe('tenant.created')
      const greeting = await fetch(`${origin}/api/v1/plugins/example-hello/hello`)
      expect(greeting.status).toBe(200)
      expect(await greeting.json()).toEqual({ message: 'Hello, WrongForm!' })

      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        const errors: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        const registrations = {
          runtime: [['field', 'hello'], ['renderer', 'hello'], ['function', 'hello.greet', 'Hello, Ada!']],
          builder: [['palette', 'example-hello/hello']],
          print: [['printer', 'hello']],
        }
        for (const entry of entrySchema.options) {
          expect((await page.goto(`${origin}/view/${entry}`))?.status()).toBe(200)
          await expect.poll(() => page.locator('#registrations').textContent(), { message: `Expected ${entry} setup` })
            .toBe(JSON.stringify(registrations[entry]))
          if (entry === 'runtime') expect(await page.getByRole('textbox', { name: 'Hello' }).inputValue()).toBe('Ada')
          if (entry === 'print') await expect.poll(() => page.locator('#view').textContent()).toBe('Ada')
        }
        expect(errors).toEqual([])
      } finally { await browser.close() }
    } finally { await server.stop() }
  } finally { await rm(directory, { recursive: true, force: true }) }
}, 20_000)
