import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { v } from '@oxog/vld'
import { defineFieldType, definePlugin } from '@wrongform/plugin-sdk'
import { expect, test } from 'vitest'
import { recordPlugin } from './fake-context.js'

const plugin = definePlugin({
  id: 'example-plugin', version: '1.0.0', engine: '>=0.9.0 <2.0.0', trust: 'platform', author: 'Fixture', license: 'MIT',
  displayName: { en: 'Fixture' }, description: { en: 'Fixture plugin' },
  contributes: ['fields', 'httpRoutes'], permissions: ['http:routes'],
  entries: { server: './server.ts', runtime: './runtime.ts', builder: './builder.tsx', print: './print.tsx' },
})
const field = defineFieldType({
  name: 'greeting', version: 1, kind: 'field', category: 'basic', icon: 'input',
  label: { en: 'Greeting' }, propsSchema: v.strictObject({}), defaultProps: {},
  valueSchema: () => v.string(), exprType: 'string', ai: { description: 'Greeting field' },
})

test('records owned contributions across the four declared environments', async () => {
  const contributions = await recordPlugin(plugin, {
    entries: {
      server(ctx) {
        ctx.fields.register(field)
        ctx.http.route('GET', '/hello', () => new Response(), { auth: 'public' })
      },
      runtime(ctx) { ctx.fields.registerRenderer('hello', () => 'world') },
      builder(ctx) { ctx.fields.registerInspector('hello', () => null) },
      print(ctx) { ctx.fields.registerPrinter('hello', () => 'world') },
    },
  })
  expect(contributions.map(({ environment, registry, method }) => [environment, registry, method])).toEqual([
    ['server', 'httpRoutes', 'route'], ['server', 'fields', 'register'],
    ['runtime', 'fields', 'registerRenderer'], ['builder', 'fields', 'registerInspector'], ['print', 'fields', 'registerPrinter'],
  ])
  expect(contributions[1]?.arguments[0]).toMatchObject({ pluginId: plugin.id, fullName: 'example-plugin/greeting' })
})

test('reports unsupported engine or undeclared permissions through kernel errors', async () => {
  await expect(recordPlugin(plugin, { engineVersion: '2.0.0' })).rejects.toMatchObject({ code: 'plugin.engine_incompatible' })
  const server = { ...plugin, entries: { server: './server.ts' } }
  await expect(recordPlugin(server, { entries: { server(ctx) { ctx.kv.get('unknown') } } }))
    .rejects.toMatchObject({ code: 'plugin.permission_denied' })
  await expect(recordPlugin(server, {
    approvedPermissions: new Set(),
    entries: { server(ctx) { ctx.http.route('GET', '/hello', () => new Response(), { auth: 'public' }) } },
  })).rejects.toMatchObject({ code: 'plugin.permission_denied' })
  const runtime = { ...plugin, entries: { runtime: './runtime.ts' } }
  await expect(recordPlugin(runtime, { entries: { runtime(ctx) { ctx.locales.registerMessages('en', {}) } } }))
    .rejects.toMatchObject({ code: 'plugin.permission_denied' })
})

test('loads a source module relative to the plugin directory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wrongform-testing-'))
  try {
    await writeFile(join(directory, 'server.mjs'), `export default (ctx) => ctx.locales.registerMessages('en', { hello: 'World' })`)
    const source = { ...plugin, contributes: ['locales'] as const, entries: { server: './server.mjs' } }
    expect(await recordPlugin(source, { directory })).toMatchObject([
      { environment: 'server', registry: 'locales', method: 'register', arguments: [{ name: 'messages:en' }] },
    ])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
