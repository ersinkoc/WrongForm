import { v } from '@oxog/vld'
import { expect, expectTypeOf, test } from 'vitest'
import * as browser from './client.js'
import { defineBuilder, definePlugin, definePrint, defineRuntime, defineServer } from './index.js'
import type { PluginManifest, ServerContext } from './index.js'

test('retains source bundle paths, runtime config schema and manifest literals', () => {
  const config = v.strictObject({ greeting: v.string().default('Hello') })
  const plugin = definePlugin({
    id: 'demo-plugin', version: '1.2.3', engine: '^1.0.0', trust: 'platform', author: 'Demo', license: 'MIT',
    displayName: { en: 'Demo' }, description: { en: 'SDK fixture' },
    contributes: ['fields', 'jobs'], permissions: ['jobs'], config, configScope: 'tenant',
    entries: { server: './src/server.ts', runtime: './src/runtime.tsx' },
  })
  expectTypeOf(plugin.id).toEqualTypeOf<'demo-plugin'>()
  expectTypeOf(plugin.entries.runtime).toEqualTypeOf<'./src/runtime.tsx'>()
  expectTypeOf(plugin).toExtend<PluginManifest>()
  expect(plugin.config).toBe(config)
})

test('returns the setup function with the declared context for each environment', () => {
  const setup = (context: ServerContext) => context.lifecycle.onStart(() => {})
  expect(defineServer(setup)).toBe(setup)
  const runtime = defineRuntime(context => context.locales.registerMessages('en', { sample: 'Field' }))
  const builder = defineBuilder(context => context.palette.add({ type: 'demo-plugin/field', group: 'basic' }))
  const print = definePrint(context => context.fields.registerPrinter('field', () => 'preview'))
  expect(browser.defineRuntime(runtime)).toBe(runtime)
  expect(browser.defineBuilder(builder)).toBe(builder)
  expect(browser.definePrint(print)).toBe(print)
  expect(browser).not.toHaveProperty('defineServer')
  expect(browser).not.toHaveProperty('definePlugin')
})
